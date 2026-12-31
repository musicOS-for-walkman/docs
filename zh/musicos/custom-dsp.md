# 开发 DSP 音效插件

musicOS 将软件音效作为**独立的低权限外部进程（DSP Provider）**运行（RFC-0004，Protocol v1）。本文面向希望使用 C、C++、Rust 等原生语言编写、测试与部署自定义 DSP 插件的开发者。

## 权威规范与代码参考

本文为开发者上手指南；完整线协议字段与边界约束以 `musicOS` 主仓库的权威定义为准（Protocol v1，由 RFC-0004 引入）：

- **权威协议规范（MIT）**：[`docs/dsp-provider-protocol.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/dsp-provider-protocol.md)
- **设计 RFC**：[`docs/rfcs/0004-generic-dsp-providers.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/rfcs/0004-generic-dsp-providers.md)
- **MIT 线协议头文件**：[`player/shared/wire/include/wire/dsp_shm.h`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/shared/wire/include/wire/dsp_shm.h) 与 [`player/shared/wire/include/wire/dsp_proto.h`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/shared/wire/include/wire/dsp_proto.h)
- **开源参考实现（MIT）**：[`player/dsp/reverb/`](https://github.com/musicOS-for-walkman/musicOS/tree/main/player/dsp/reverb)（`musicos-dsp-reverb`）
- **压测与单测工具**：[`player/tests/dsp_bench.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_bench.c)、[`player/tests/dsp_proto_test.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_proto_test.c)、[`player/tests/dsp_host_test.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_host_test.c)

::: info 许可边界说明
- 通用 DSP 线协议规范及配套共享头文件/归档（`wire/dsp_shm.h`、`wire/dsp_proto.h`、`libmusicos_wire.a`）采用 **MIT 许可**。
- `musicosd` 播放器核心沿用原有 **GPL-3.0-or-later** 许可，公开 musicOS 构建**不包含**任何专有二进制文件。
- 独立插件可在遵守自身依赖条款及相关法律义务的前提下选择自己的许可证；需要注意，独立仓库或跨进程边界本身**并不自动构成**法律合规背书。
:::

---

## 1. 打包结构与发现机制

`musicosd` 启动时会从两个位置扫描可用插件（见 `daemon/dsp/dsp_registry.c`）：

### 内置插件（只读 rootfs）
放置于 `/etc/musicos/dsp.d/<id>.json`：
```json
{
  "id": "reverb",
  "name": "Stereo Reverb",
  "version": "1.0.0",
  "vendor": "musicOS",
  "exec": "/usr/bin/musicos-dsp-reverb"
}
```

### 外部 Add-on 插件（`/opt3`，无需重刷 rootfs）
放置于 `/opt3/musicOS/addons/dsp/<provider_id>/`：

```text
/opt3/musicOS/addons/dsp/my-dsp/
├── manifest.env        # ABI 兼容性与 Add-on 元信息
├── provider.json       # 展示信息与相对可执行文件路径
├── bin/
│   └── my-dsp          # 权限 0755（普通文件、禁止符号链接、禁止全局可写）
└── lib/                # 可选私有动态库目录（拉起时自动加入 LD_LIBRARY_PATH）
```

**`manifest.env`**：
```ini
ADDON_SCHEMA=1
ADDON_KIND=dsp
PROVIDER_ID=my-dsp
ABI_MODE=buildroot
BUILDROOT_VERSION=2026.02.3
```

- 动态链接系统 Buildroot 库时设置 `ABI_MODE=buildroot`，并确保 `BUILDROOT_VERSION` 与 `/etc/musicos-release` 一致；自包含二进制可使用 `ABI_MODE=standalone`。
- `provider.json` 中的 `exec` 必须是**相对路径**（禁止以 `/` 开头、禁止 `..`），规范化后必须位于插件目录内部：

```json
{
  "name": "My Custom DSP",
  "version": "1.0.0",
  "vendor": "Community",
  "exec": "bin/my-dsp"
}
```

### Drop-in 分发压缩包（`dsp-<provider_id>.tar.gz`）

若面向最终用户分发（无需 SSH 或 ADB），将上述目录打包为标准 gzip tar 归档 **`dsp-<provider_id>.tar.gz`**（≤ **8 MiB**，`<provider_id>` 需满足 `^[a-z0-9][a-z0-9_-]{0,31}$`）：

```bash
chmod 0755 stage stage/bin stage/bin/my-dsp
chmod 0644 stage/manifest.env stage/provider.json
tar --owner=0 --group=0 -cf - -C stage . | gzip -9 -n > dsp-my-dsp.tar.gz
```

`musicos-dsp-addon` 兼容根目录直接放 `manifest.env` 或外层包裹单级 `<provider_id>/` 目录两种结构，并强制执行以下校验：
- 必须是 BusyBox 兼容的 gzip tar（`gzip -t` + `gzip -dc | tar`），文件大小介于 `1..8388608` 字节。
- 仅允许普通文件、目录与指向目录内部的相对符号链接（拒绝设备节点、FIFO、绝对路径或 `..` 越界路径）。
- `ADDON_SCHEMA=1`、`ADDON_KIND=dsp`、`PROVIDER_ID` 必须与文件名中的 `<provider_id>` 一致，且满足 `ABI_MODE=buildroot`（`BUILDROOT_VERSION` 匹配 `/etc/musicos-release`）或 `ABI_MODE=standalone`。
- `provider.json` 的 `exec` 必须指向插件目录内部的普通、可执行、非符号链接、非全局可写文件。
- 安装脚本会自动为 `/opt3/musicOS`、`/opt3/musicOS/addons` 与 `/opt3/musicOS/addons/dsp` 补齐 `+x` 穿越位，确保低权限用户 `musicos-dsp`（`3021:3021`）在 `/opt3/musicOS` 为 `0700` 的设备上也能正常拉起插件，且不开放目录列举权限。

::: warning 真机进程隔离与资源限制
`musicosd` 会以**低权限隔离进程**拉起每个插件：
- 降权至专用用户 **`musicos-dsp`（UID/GID `3021`）** 且**零附加组** —— 阻断 `AF_INET` 网络套接字、`/dev/snd/*` ALSA 声卡以及 `/run/musicos/core.sock` 访问。
- 施加 `nice = -10`、`RLIMIT_NOFILE = 64` 与环境变量净化（仅当插件存在 `lib/` 目录时加入 `LD_LIBRARY_PATH`）。
- 注册表拒绝符号链接、不可执行文件或全局可写（`o+w`）的二进制。

这些 Linux 权限与资源约束**不是**完整的内核安全沙箱（原厂 Linux 3.10.26 缺少 seccomp / namespace 沙箱），请将未经审计的第三方插件视为本地可执行程序谨慎对待。
:::

---

## 2. 生命周期与双平面协议

```mermaid
sequenceDiagram
    participant H as musicosd (宿主)
    participant P as Provider (musicos-dsp)

    H->>P: 拉起: <exec> --ctrl-sock /run/musicos/dsp/musicos-dsp-....sock
    P->>H: 4000 ms 内 connect()（宿主校验 SO_PEERCRED PID）
    H->>P: NDJSON dsp.hello
    P-->>H: 返回 capabilities + effects[] + params[] schema

    Note over H,P: 匹配播放流启动时异步建立会话
    H->>P: NDJSON dsp.session_open + SCM_RIGHTS [shm_fd, data_fd]
    P-->>H: ok + 冻结契约 (out_rate, rate_ratio, fixed_block_frames, latency_frames, headroom_db, effect_states)

    loop 实时 writer_thread（50 ms 硬看门狗）
        H->>P: 写入 SHM in_pcm -> 在 data_fd 发送 DspBlockReq (24 B)
        P-->>H: 处理写入 out_pcm -> 在 data_fd 回复 DspBlockRsp (24 B)
    end

    H->>P: NDJSON dsp.set_config（实时参数更新）
    P-->>H: ok + param_gen + needs_reopen（false=热更新，true=宿主重建流）

    H->>P: NDJSON dsp.session_close（解除 SHM 映射，关闭 data_fd）
    H->>P: NDJSON dsp.shutdown（干净退出 0）
```

### 控制面（`AF_UNIX` `SOCK_STREAM`，NDJSON）
- 需在 `DSP_START_TIMEOUT_MS`（**4000 ms**）内连接到 `--ctrl-sock <path>`。
- 通过 `wire/dsp_proto.h` 提供的 `dsp_ctrl_recv_line()` / `dsp_ctrl_send_line()` 收发单行 UTF-8 JSON（含 `\n` 不超过 `65536` 字节）。
- 必须实现 `dsp.hello`（声明效果与参数 schema，前端据此自动渲染 UI）、`dsp.session_open`（经 `SCM_RIGHTS` 接收 `[shm_fd, data_fd]`）、`dsp.set_config`、`dsp.session_reset`、`dsp.session_close`、`dsp.ping` 与 `dsp.shutdown`。完整字段定义见 [`docs/dsp-provider-protocol.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/dsp-provider-protocol.md)。

### 数据面（无名 POSIX SHM + 锁步 `SOCK_SEQPACKET`）
为兼容原厂 Linux `3.10.26`（无 `memfd_create`），宿主分配无名 `shm_open()` 共享内存（`MUSICOS_DSP_SHM_TOTAL_BYTES` = **65,600 B**：`64 B` 头部 + `32 KiB` `in_pcm` + `32 KiB` `out_pcm`，单向最高 `4096` 帧立体声），经 `SCM_RIGHTS` 传递 `[shm_fd, data_fd]`。每个会话同一时刻严格只有 1 对 `DspBlockReq` / `DspBlockRsp` 在途，SHM 中禁止放置跨进程互斥锁或 futex。

---

## 3. 最小 1:1 立体声 `S32_LE` C99 示例

下面示例展示了一个显式 **1:1（`rate_ratio == 1`）、立体声、`DSP_FMT_S32_LE`** 的数据面块处理函数，使用 `wire/dsp_shm.h` 与 `wire/dsp_proto.h` 的真实接口，确保每次成功响应都完整写入全部 `req.frames` 帧输出 PCM。包含完整控制面 NDJSON 解析的参考实现请直接阅读 [`player/dsp/reverb/main.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/dsp/reverb/main.c)。

```c
#include "wire/dsp_proto.h"
#include "wire/dsp_shm.h"

#include <stdint.h>
#include <string.h>

/* 1:1 立体声 S32_LE 块处理函数（rate_ratio == 1）。 */
static void handle_block_1x_s32(const DspShmRegion *shm, int data_fd) {
    DspBlockReq req;
    if (dsp_doorbell_recv_req(data_fd, &req, 0) != 0) return;

    const int32_t *in  = (const int32_t *)dsp_shm_in_buf(shm);
    int32_t       *out = (int32_t *)dsp_shm_out_buf(shm);
    if (!in || !out || req.frames == 0 || req.frames > MUSICOS_DSP_MAX_FRAMES) {
        DspBlockRsp err = { .session_id = req.session_id, .seq = req.seq, .status = -1 };
        (void)dsp_doorbell_send_rsp(data_fd, &err);
        return;
    }

    if (req.flags & DSP_BLOCK_FLAG_RESET) {
        /* 清空内部滤波器 / 延迟线状态 */
    }

    size_t bytes = (size_t)req.frames * 2u * sizeof(int32_t);
    if (req.flags & DSP_BLOCK_FLAG_BYPASS) {
        memcpy(out, in, bytes);
    } else {
        /* 将全部 req.frames * 2 个立体声采样写入 out[] */
        memcpy(out, in, bytes); /* 替换为你的立体声 DSP 算法 */
    }

    DspBlockRsp rsp = {
        .session_id     = req.session_id,
        .seq            = req.seq,
        .out_frames     = req.frames, /* 严格的 1:1 输出帧数 */
        .latency_frames = 0,
        .status         = 0,
        .flags          = (req.flags & DSP_BLOCK_FLAG_BYPASS) ? DSP_RSP_FLAG_BYPASSED : 0u,
    };
    (void)dsp_doorbell_send_rsp(data_fd, &rsp);
}
```

::: warning 变采样率（`2x` / `4x`）插件的 `DSP_BLOCK_FLAG_BYPASS` 要求
变采样率插件即便在收到 `DSP_BLOCK_FLAG_BYPASS` 时，也**必须继续按冻结的输出采样率完整写入 `req.frames * rate_ratio` 帧已初始化的 PCM**（例如通过普通升频或中性透传滤波器）。若只拷贝 `req.frames` 却汇报 `req.frames * rate_ratio`，会导致 SHM 尾部残留脏样本并违反冻结会话契约。
:::

---

## 4. 实时性与契约红线

1. **会话规格冻结**：绝不在会话中途更改 `out_rate`、`rate_ratio`、`format`、`channels` 或 `fixed_block_frames`。若 `dsp.set_config` 变更需要切换输出规格，须保持当前会话不变并回复 `"needs_reopen": true`，由宿主在当前可听位置重开流。
2. **多效果内部编排归插件所有**：多效果插件内部的效果串联顺序、中间缓冲格式、级间余量及内部块长适配完全由插件自行维护，对外只暴露统一的会话输入/输出契约。
3. **在 `dsp.hello` 中提前声明升频与固定块长**：
   - 整数倍升频（`2x` / `4x`，`in_rate * ratio <= 192000`）：设置 `"changes_output_rate": true` 与 `"rate_ratios": {"44100": 4, "48000": 4}`，便于宿主打开 `hw:0,0` 前无锁预测目标采样率。
   - 固定块长：设置 `"block_mode": "fixed"` 与 `"block_frames_by_rate": {"44100": 512, "48000": 512}`。
4. **守住 Cortex-A7 实时算力预算**：
   - 常规推送周期约 `10 ms`，建议在双核 1.2 GHz Cortex-A7 上单块耗时控制在 **< 6 ms**，为 100 ms ALSA 环缓留足 UI / 无线 / 闪存抖动余量。
   - 单块一旦触发 **50 ms 硬看门狗**（`DSP_BLOCK_WATCHDOG_MS`），宿主立即永久废弃该 SHM 会话（绝不复用旧 SHM；恢复时分配全新会话）。
   - `data_fd` 音频循环内严禁磁盘 I/O、动态内存分配或阻塞系统调用。
5. **严谨管理文件描述符**：`memset` 后务必将 `shm.fd = -1`、`data_fd = -1`（切勿误关 fd `0`），在 `dsp.session_close` 与 `dsp.shutdown` 时及时 `dsp_shm_unmap()` 并关闭 `data_fd`。

---

## 5. 测试、压测与上机部署

### 本机 Sanitizer 单测
```bash
SANITIZE=1 make -C player dsp-proto-test dsp-reverb-test dsp-host-test dsp-sdk-test
```

### 独立基准测试（`dsp-bench`）与 NW-WM1A 实测基线
编译并运行 [`player/tests/dsp_bench.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_bench.c)，测量端到端 SHM/门铃往返 + 格式转换 + DSP 算法耗时：
```bash
make -C player dsp-bench
./player/dsp_bench --exec /path/to/your-provider --iters 300
```

**实测参考基线（仅基于 NW-WM1A 实测，不外推至 NW-ZX300A）：**

| 项目 | 实测条件 |
|---|---|
| **设备与内核** | Sony NW-WM1A（MT8590 双核 Cortex-A7 @ 1.2 GHz，原厂 Linux `3.10.26`） |
| **musicOS 版本** | `main`（`1175a8f`，RFC-0004 Phase 1） |
| **编译器与参数** | Buildroot `arm-buildroot-linux-gnueabihf-gcc`，`-O3 -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=hard` |
| **流格式与块长** | 交错 `S32_LE`、2 声道、约 `10 ms` 输入块（`441 / 480 / 960 / 1920` 帧）、`300` 次迭代 |
| **测量范围** | 完整 `host -> SHM -> doorbell -> provider DSP -> doorbell -> host` 往返（含 IPC、格式转换与 DSP 计算） |
| **插件内存占用** | `musicos-dsp-reverb` 活跃态 `VmRSS ≈ 1.37 MB` |

| 模式 | 44.1 kHz（中位 / p99） | 48 kHz（中位 / p99） | 96 kHz（中位 / p99） | 192 kHz（中位 / p99） |
|---|---|---|---|---|
| **纯 IPC 透传（`ipc-bypass`）** | `47.3 µs` / `62.2 µs` | `47.9 µs` / `64.5 µs` | `54.7 µs` / `78.9 µs` | `73.8 µs` / `120.0 µs` |
| **内置混响（`ipc-reverb`）** | `0.61 ms` | `0.67 ms` | `1.40 ms` | `2.91 ms` |

::: info 独立压测与真实并发播放的区别
`dsp-bench` 测的是无并发干扰的独立循环；真实播放时设备还会同时运行 FLAC 解码、LVGL/GLES2 渲染、封面缩放及 Wi-Fi/蓝牙中断，因此务必在真实设备上配合 `musicosd` 实听验证。
:::

### 上机部署、卸载与验证

1. 使用 Buildroot 交叉工具链编译（ZX300A 为 `out/musicos/host/bin/arm-buildroot-linux-gnueabihf-gcc`，WM1A 为 `out/musicos-wm1a/host/bin/arm-buildroot-linux-gnueabihf-gcc`）。
2. **方式一：Drop-in 安装包（推荐）**：
   - 按第 1 节打包 `dsp-<provider_id>.tar.gz`，复制到 `/contents/musicOS/addons/`（USB 大容量存储中的 `musicOS/addons/`）。
   - 在 Walkman 屏幕确认安装弹窗——`musicosd` 会原子安装到 `/opt3/musicOS/addons/dsp/<provider_id>/` 并立即热重载插件列表，无需重启 `musicosd`。
   - 后续卸载可在设备端 **`设置 → 声音 → 音效 / DSP`** 底部点击 **卸载此插件**，或放入空文件 `/contents/musicOS/addons/dsp-<provider_id>.remove` 并在屏幕确认。
3. **方式二：SSH / ADB 直接复制（开发快速迭代）**：
   - 将插件目录复制到 `/opt3/musicOS/addons/dsp/<provider_id>/`，确保 `chown -R root:root` 且可执行文件权限为 `0755`。
   - 确保 `/opt3/musicOS`、`/opt3/musicOS/addons` 与 `/opt3/musicOS/addons/dsp` 具备穿越权限（`chmod a+x`），否则低权限 `musicos-dsp`（`3021`）无法执行插件。
   - 重启 `musicosd`（或重启设备）。
4. 通过 SSH 或 ADB 校验：
   ```sh
   musicos-ctl dsp.get
   musicos-ctl dsp.select '{"provider_id":"my-dsp"}'
   musicos-ctl dsp.set_enabled '{"enabled":true}'
   ```
   当 `dsp.get` 返回 `"probed": true`，插件及其全部参数就会自动出现在设备端 **`设置 → 声音 → 音效 / DSP`** 与 **Web 管理台**中。若效果支持 Phase 3b 可选扩展路由（`mix`、`usbdac`、`btsink`），在对应效果的 `supported_routes` 数组中声明即可（固定 1x 同采样率）。
