# 系统架构与前后端通信

musicOS 将音频播放、网络服务、界面监管与画面渲染拆分为独立进程：前端崩溃、重启或热切换时，底层音频播放不受任何影响。

## 1. 运行时进程架构

```text
                           ┌──────────────────────────┐
                           │     musicos-launcher     │  监管活跃 UI，
                           │  /etc/musicos/           │  通过 SIGUSR1 / frontend.target
                           │  frontends.json          │  热切换前端（2 秒 SIGTERM 宽限）
                           └────────────┬─────────────┘
                                        │ fork / exec（同时仅运行一个前端）
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  当前主前端（Primary Frontend）                                              │
│  musicos-shell (LVGL) | musicos-ui-classic | musicos-ui-ref | 自制 UI       │
│  独占 /dev/graphics/fb0（Mali EGL/GLES2）与 evdev 触控/按键输入               │
└──────────┬───────────────────────────────────────────────────▲─────────────┘
           │ 控制面：/run/musicos/core.sock                     │ 数据面：
           │ AF_UNIX SOCK_STREAM（NDJSON RPC v2，role=primary） │ • MusicosTapShm（只读 PCM 环）
           │                                                   │ • .argb 封面缓存文件
           ▼                                                   │
┌──────────────────────────────────────────────────────────────┴─────────────┐
│  musicosd（无头核心守护进程）                                                │
│  音频引擎（ALSA hw:0,0 / BT / AirPlay / 混音）· SQLite 曲库 ·               │
│  电源状态机 · 硬件 5 段 EQ · 存储/UMS · Wi-Fi 与蓝牙控制面                    │
└─────┬───────────────────────────────┬──────────────────────────┬───────────┘
      │ SOCK_SEQPACKET PCM            │ AF_UNIX（role=webd，      │ AF_UNIX
      │ + 私有控制通道                 │ SO_PEERCRED 校验 UID）   │（controller / observer）
      ▼                               ▼                          ▼
┌───────────────────┐       ┌───────────────────────┐    ┌───────────────┐
│ musicos-airplayd  │       │ musicos-webd (Rust)   │    │  musicos-ctl  │
│ 按需 AirPlay 发射 │       │ 降权 Web / MCP 服务   │    │  CLI / 脚本   │
└───────────────────┘       └───────────────────────┘    └───────────────┘
```

## 2. 静态库正交分层

`player/` 内部按职责拆成正交的静态归档库，由 `scripts/arch-check.py` 在编译与链接期强制校验边界，防止反向依赖：

```text
                       ┌────────────────────────────────────┐
                       │       libmusicos_wire.a (MIT)      │
                       │  JSON 编解码 · SHM Tap · EQ 数学    │
                       └──────────┬──────────────┬──────────┘
                                  │              │
         ┌────────────────────────▼──┐    ┌──────▼─────────────────────────┐
         │     libmusicos_core.a     │    │   libmusicos_frontend.a (MIT)  │
         │  守护进程引擎与 RpcServer  │    │  MfClient · MfView · mf_cmd_*  │
         │  （0 UI / 0 GL 依赖）      │    │  （0 LVGL / 0 GL / 0 core 头） │
         └───────────────────────────┘    └──────────────┬─────────────────┘
                                                         │
                                     ┌───────────────────┴───────────────────┐
                                     │         前端可执行文件（C / C++）      │
                                     └───────────────────┬───────────────────┘
                                                         │（可选组合）
                                          ┌──────────────▼──────────────────┐
                                          │ libmusicos_platform.a (GPLv3+)  │
                                          │ present_* (EGL/SDL) + mp_input_*│
                                          │ （0 LVGL / 0 SDK / 0 后端头）    │
                                          └─────────────────────────────────┘
```

- **`libmusicos_frontend.a` + `libmusicos_wire.a`（MIT）**：纯 C99 + POSIX，封装握手、事件环、序号缺口检测、同代快照重同步与 `op_id` 追踪，不含任何图形、字体或音频依赖。
- **`libmusicos_platform.a`（GPL-3.0-or-later + Sony EGL 例外）**：独立的显示与输入底座，统一封装真机（Mali fbdev + evdev）、桌面（SDL3 + GLES2）与浏览器（WASM SDL2 + DOM），同样供 `bootui` 复用。

---

## 3. 控制面协议（v2）

所有控制面请求统一走 **`/run/musicos/core.sock`**（`AF_UNIX` `SOCK_STREAM`，权限 `0660`，最多 8 个并发连接，200 ms 读写超时）。

- **分帧**：每行一条 UTF-8 JSON 对象（NDJSON），单帧上限 **256 KiB**。
- **进程内通道**：单测与 `make wasm` 经内存双工环（`rpc_inproc`）跑完全一致的分帧与分发逻辑。

### 握手与四种角色

连接建立后的首条请求必须是 `session.hello`（`protocol_version` 必须为 `2`）：

```json
{"id":1,"method":"session.hello","params":{"protocol_version":2,"client":"my-ui","role":"primary","subscribe":["*"]}}
```

| 角色 | 权限 | 约束 |
|---|---|---|
| `primary` | 完整读写 + 面板/休眠 ACK | **全局唯一**（重复占位返 `ROLE_TAKEN`）；唯一允许调用 `frontend.ack` 的角色 |
| `controller` | 完整只读 + 用户写命令 | 供 `musicos-ctl`、遥控或配套脚本使用 |
| `observer` | 严格只读 | 禁止调用任何写方法及 `frontend.ack` |
| `webd` | 显式方法白名单 | 经 `SO_PEERCRED` 校验 UID（仅允许 `musicos-web` UID 3020 或 root）；禁止关机、切前端、改 Wi-Fi/SSH |

握手成功即返回完整权威快照（播放、队列、音量、电源态、电量、面板几何、Tap 端点、初始 `session_generation` 与初始 `seq: 0`）。

### 一致性：`op_id` 与 `session_generation`

所有变更（`W`）请求必须携带 `op_id` 和当前 `session_generation` 三元组：

```json
{
  "id": 12,
  "method": "volume.set",
  "params": {
    "value": 41,
    "op_id": "ui-00012",
    "session_generation": {
      "daemon_instance": "a1b2c3d4e5f60708",
      "library_generation": 7,
      "queue_epoch": 3
    }
  }
}
```

- **幂等账本（`op_id`）**：服务端先于代次校验检索 `op_id`。短断连后用相同参数重试会直接返回原终态，绝不重复执行副作用；同 `op_id` 换参数返 `BAD_PARAMS`。终态至少保留 60 秒供 `system.op_result` 查询。
- **防过期点击（`session_generation`）**：若操作到达前队列或曲库已变更，守护进程直接返回 `STALE` 拒绝，不会误播错歌；曲目点播还会同时核验 `track_uid` + `path`。
- **事件流与重同步**：事件推送携带按连接单调递增的 `seq`（`{"event":"...","seq":n,"session_generation":{...},"data":{...}}`），每 5 秒发 `state.heartbeat`。遇到 `seq` 缺口、12 秒失联或 `STALE` 时，客户端保持旧视图只读显示，后台拉取 `state.snapshot` 并在同代校验后原子发布。

---

## 4. 数据面（音频 Tap 与封面缓存）

高频二进制数据不经过 JSON Socket：

- **可视化音频 Tap（`MusicosTapShm`）**：`wire/tap_shm.h` 定义的只读 POSIX 共享内存环（魔数 `0x4D544150` `"MTAP"`，`32768 × 2` 交织 `int16` 立体声、单调 `write_frame`、`peak_l`/`peak_r` 及削波计数 `clip_seq`），供前端零拷贝做 60 fps 频谱/示波器绘制，绝不写入。
- **封面缓存（`artwork.resolve`）**：按 `max_side`（`32..1024`，默认 `448`）解码缩放为 `<data>/cache/art/*.argb`（裸 `B,G,R,A` 像素）。传 `nowait: true` 时未命中立即返 `{"pending":1}`，解码完成后推送 `artwork.ready`，绝不阻塞渲染线程。
