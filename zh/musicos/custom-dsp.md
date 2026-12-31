# 开发 DSP 音效插件

musicOS 将软件音效抽象为**独立进程隔离的外部 DSP Provider**（RFC-0004）。任何开发者都可以使用 C、C++、Rust 等原生语言编写自定义音效引擎，而无需修改 `musicosd` 源码或链接 GPLv3+ 核心代码。

::: info MIT 协议与许可边界
DSP 协议规范（`docs/dsp-provider-protocol.md`）及其配套纯 ISO C99 头文件（`player/shared/wire/include/wire/dsp_shm.h`、`wire/dsp_proto.h` 与 `libmusicos_wire.a`）均采用 **MIT 许可**。由于插件仅通过跨进程 IPC（`AF_UNIX` + POSIX SHM）与 `musicosd` 通信，开源或独立第三方插件均可保持自身许可边界。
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

- 依赖系统 glibc/共享库时使用 `ABI_MODE=buildroot` 并填写与 `/etc/musicos-release` 一致的 `BUILDROOT_VERSION`；自包含静态/独立打包二进制可使用 `ABI_MODE=standalone`。
- `provider.json` 中的 `exec` 必须是**相对路径**（不能以 `/` 开头、不能包含 `..`），且规范化路径必须位于插件目录内部：

```json
{
  "name": "My Custom DSP",
  "version": "1.0.0",
  "vendor": "Community",
  "exec": "bin/my-dsp"
}
```

::: warning 真机沙箱与安全约束
`musicosd` 拉起每个 DSP 插件时会强制施加以下隔离：
- 降权至专用无特权用户 **`musicos-dsp`（UID/GID `3021`）** 且**零附加组** —— 无法创建 `AF_INET` 网络套接字，无法访问 `/dev/snd/*` ALSA 设备，也无法连接 `/run/musicos/core.sock`。
- 设置 `nice = -10`、`RLIMIT_NOFILE = 64` 并清理环境变量（仅在插件存在 `lib/` 目录时注入 `LD_LIBRARY_PATH`）。
- 符号链接、不可执行或全局可写（`o+w`）的可执行文件会被注册表直接跳过。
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

    Note over H,P: 当播放流匹配时开启数据会话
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
- 宿主以 `<exec> --ctrl-sock <socket-path>` 启动插件，插件需在 **4000 ms** 内完成连接。
- 每条消息为一行 UTF-8 JSON（含 `\n` 不超过 `65536` 字节），请求含 `"id"` 与 `"method"`，回复回显 `"id"` 与 `"ok": true|false`。
- 必须实现的方法：
  - `dsp.hello`：上报 `provider_id`、`name`、`version`、`vendor`、`capabilities` 与 `effects[]`（单插件最多 **8 个 Effect**、单 Effect 最多 **16 个参数**、单枚举最多 **8 个选项**）。`musicos-shell` 与 `webui` 会完全依据该 schema 自动渲染设置界面。
  - `dsp.session_open`：随 `SCM_RIGHTS` 接收 `[shm_fd, data_fd]`，以及 `session_id`、`format`、`in_rate`、`expected_out_rate`、`channels`、`route`、`max_block_frames`、`shm_bytes` 与初始参数。
  - `dsp.set_config`：按单调递增 `param_gen` 更新开关/参数。如果此次变更会破坏冻结的会话规格（例如开关某个升频效果导致 `out_rate` 或 `fixed_block_frames` 变化），**必须保持当前会话规格不变**并回复 `"needs_reopen": true`，由宿主在当前可听位置重开音频流与新会话。
  - `dsp.session_reset`、`dsp.session_close`、`dsp.ping`、`dsp.shutdown`。

### 数据面（无名 POSIX SHM + 锁步 `SOCK_SEQPACKET`）
为兼容原厂 Linux `3.10.26`（无 `memfd_create`），宿主使用 `shm_open()` 创建并立即 `shm_unlink()` 一块 **65,600 字节**共享内存（`64 B` 头部 + `32 KiB` `in_pcm` + `32 KiB` `out_pcm`，单向最高 `4096` 帧立体声），经 `SCM_RIGHTS` 传递 `[shm_fd, data_fd]`。

- 每个会话严格同一时刻最多只有 **1 个** `DspBlockReq`（24 B）在途，SHM 内禁止放置任何跨进程互斥锁/futex。
- 支持的 PCM 格式：
  - `DSP_FMT_S32_LE`（`"s32le"`）：交错全幅 `int32_t`（**强制基线**）。
  - `DSP_FMT_F32_LE`（`"f32le"`）：交错 `[-1.0, +1.0]` 单精度浮点（可选，宿主会自动清洗 `NaN`/`±Inf`）。
  - `DSP_FMT_S16_LE`（`"s16le"`）：交错 `int16_t`（可选）。
- 块标志位：
  - `DSP_BLOCK_FLAG_RESET`：处理前清空内部滤波器/延迟线状态（seek 或切歌不连续）。
  - `DSP_BLOCK_FLAG_DRAIN`：EOF 补零排空尾音。
  - `DSP_BLOCK_FLAG_BYPASS`：透传输入但保持内部状态预热。

---

## 3. 最小 C99 插件骨架

可直接参考仓库内内置参考实现 `musicOS/player/dsp/reverb/main.c`（约 380 行），基于 MIT `wire/dsp_shm.h`、`wire/dsp_proto.h` 与 `wire/json.h`：

```c
#include "wire/dsp_proto.h"
#include "wire/dsp_shm.h"
#include <poll.h>
#include <stdint.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static void process_block(MusicosDspShm *shm, int data_fd, uint32_t ratio) {
    DspBlockReq req;
    if (dsp_doorbell_recv_req(data_fd, &req, 0) != 0) return;

    const int32_t *in  = (const int32_t *)dsp_shm_in_ptr(shm);
    int32_t       *out = (int32_t *)dsp_shm_out_ptr(shm);

    if (req.flags & DSP_BLOCK_FLAG_RESET) {
        /* 清空内部滤波器 / 延迟线状态 */
    }

    uint32_t out_frames = req.frames * ratio;
    if (req.flags & DSP_BLOCK_FLAG_BYPASS) {
        memcpy(out, in, (size_t)req.frames * 2u * sizeof(int32_t));
    } else {
        /* 执行立体声 DSP 算法: in[req.frames * 2] -> out[out_frames * 2] */
    }

    DspBlockRsp rsp = {
        .session_id     = req.session_id,
        .seq            = req.seq,
        .out_frames     = out_frames,
        .latency_frames = 0,
        .status         = 0,
        .flags          = (req.flags & DSP_BLOCK_FLAG_BYPASS) ? DSP_RSP_FLAG_BYPASSED : 0u,
    };
    (void)dsp_doorbell_send_rsp(data_fd, &rsp);
}

int main(int argc, char **argv) {
    /* 1. 解析 --ctrl-sock <path> 并连接 AF_UNIX SOCK_STREAM */
    /* 2. 使用 poll() 同时监听 data_fd 与 ctrl_fd：
     *    - 优先处理 data_fd POLLIN（调用 process_block 保障实时音频延迟）
     *    - 处理 ctrl_fd POLLIN：dsp.hello / dsp.session_open (dsp_ctrl_recv_line_fds)
     *      / dsp.set_config / dsp.session_reset / dsp.session_close / dsp.ping / dsp.shutdown
     */
    return 0;
}
```

---

## 4. 必须遵守的实时性与契约红线

1. **会话规格冻结**：`dsp.session_open` 一旦成功，整个 `session_id` 生命周期内绝不可偷偷改变 `out_rate`、`rate_ratio`、`format`、`channels` 或 `fixed_block_frames`；规格变动必须通过 `dsp.set_config` 返回 `"needs_reopen": true` 触发重开。
2. **多效果内部编排归插件所有**：若单个插件提供多个效果（例如升频 + 调音），内部效果串联顺序、中间缓冲格式、级间余量及内部块长适配完全由插件自行负责，宿主只协商整条链路的输入/输出总契约。
3. **在 `dsp.hello` 中如实声明升频倍率与固定块长**：
   - 整数倍升频效果（`2x`/`4x`，且 `in_rate * ratio <= 192000`）需设置 `"changes_output_rate": true` 与 `"rate_ratios": {"44100": 4, "48000": 4}`，供宿主在打开 `hw:0,0` 前无锁预测目标采样率。
   - 固定块长算法需设置 `"block_mode": "fixed"` 与 `"block_frames_by_rate": {"44100": 512, "48000": 512}`。
4. **控制好 Cortex-A7 实时算力预算**：
   - 常规推送周期约 `10 ms`（如 44.1 kHz 下 441–512 帧），建议在双核 1.2 GHz Cortex-A7 上单块耗时控制在 **< 6 ms**，为 100 ms ALSA 缓冲留足抖动余量。
   - 单块一旦触发 **50 ms 硬看门狗超时**，当前 SHM 会话立即永久作废（宿主绝不复用旧 SHM），切入回退通路。
   - `data_fd` 处理循环内禁止磁盘 I/O、`malloc` 或阻塞系统调用。
5. **严谨管理文件描述符**：初始化时务必将 `shm.fd = -1`、`data_fd = -1`（切勿误关 fd `0`），在 `dsp.session_close` 与 `dsp.shutdown` 时及时 `munmap` 并关闭句柄。

---

## 5. 测试、压测与上机部署

### 本机单元测试（ASan + UBSan）
在 `musicOS` 代码仓库中运行：
```bash
SANITIZE=1 make -C player dsp-proto-test dsp-reverb-test dsp-host-test dsp-sdk-test
```

### IPC 与算力基准测试（`dsp-bench`）
在主机或目标设备上测量纯 IPC 往返与插件算法耗时（覆盖 44.1 / 48 / 96 / 192 kHz）：
```bash
make -C player dsp-bench
./player/dsp_bench --exec /path/to/your-provider --iters 300
```

**NW-WM1A 真机参考基线**（MT8590 Cortex-A7 @ 1.2 GHz，Linux 3.10.26，10 ms 块长）：
- 纯 IPC 透传往返：中位数 **47–74 µs**（p99 **62–120 µs**）；
- 内置 `musicos-dsp-reverb`：44.1 kHz **0.61 ms**、96 kHz **1.40 ms**、192 kHz **2.91 ms**（常驻内存约 `1.4 MB`）。

### 部署到 Walkman 并验证
1. 使用对应机型的 Buildroot 交叉工具链编译（`out/musicos-wm1a/host/bin/arm-buildroot-linux-gnueabihf-gcc`，`-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=hard`）。
2. 将目录复制到设备 `/opt3/musicOS/addons/dsp/<provider_id>/`，确保 `chown -R root:root` 且可执行文件权限为 `0755`。
3. 重启 `musicosd`（或重启设备）后通过 SSH 验证发现与探测状态：
   ```sh
   musicos-ctl dsp.get
   musicos-ctl dsp.select '{"provider_id":"my-dsp"}'
   musicos-ctl dsp.set_enabled '{"enabled":true}'
   ```
   当 `dsp.get` 返回 `"probed": true` 且 `"state": "idle"`（播放时为 `"active"`），插件及其全部参数就会自动出现在设备端 **`设置 → 声音 → 音效 / DSP`** 和 **Web 管理台** 中。
