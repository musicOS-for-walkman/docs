# 自制 UI 前端指南

由于播放引擎、曲库索引、硬件 EQ、电源策略与无线网络都已收口在 `musicosd`，为 Walkman 编写一套全新 UI **不需要写一行音频或内核代码**。

::: warning SDK 与协议尚未稳定
项目仍在重度开发中，`libmusicos_frontend`、`libmusicos_platform` 以及控制面 RPC 接口可能会频繁变动且存在破坏性更新。
:::

## 1. 选择接入路线

| 路线 | 依赖库 | 适用场景 |
|---|---|---|
| **C / C++（SDK + 平台层）** | `libmusicos_frontend.a` + `libmusicos_wire.a`（MIT）+ `libmusicos_platform.a`（GPLv3+） | 原生 60 fps 播放器界面（如 `musicos-ui-classic`、`musicos-ui-ref`），一套代码同时跑真机、桌面 SDL3 与 WASM |
| **C / C++（仅 SDK）** | `libmusicos_frontend.a` + `libmusicos_wire.a`（MIT） | 命令行工具（`musicos-ctl`），或自带渲染与输入引擎（自写 EGL、Cairo、Skia 等） |
| **任意语言直连 IPC** | 零 C 依赖（Unix Socket + JSON） | 用 Rust、Go、Python 等直接按[控制面协议 v2](architecture-ipc.md#_3-控制面协议-v2)对接 `/run/musicos/core.sock` |

如果计划分发闭源或非 GPL 许可证的独立前端，只需链接 MIT 许可的 `libmusicos_frontend.a` + `libmusicos_wire.a`（或直接实现 MIT 协议），不要链接 `libmusicos_platform.a`，改用自有显示/输入实现即可。

---

## 2. 最小 C99 前端骨架

一个合规原生前端只需引入三个头文件：`musicos_frontend/mf.h`、`musicos_platform/present.h` 与 `musicos_platform/input.h`。

```c
#include <poll.h>
#include <signal.h>
#include "musicos_frontend/mf.h"
#include "musicos_platform/present.h"
#include "musicos_platform/input.h"

static volatile sig_atomic_t g_quit = 0;
static int g_screen_off = 0, g_dirty = 1;
static MfClient *g_mf = NULL;

static void on_sigterm(int sig) { (void)sig; g_quit = 1; }

static void on_event(void *ctx, const MfEvent *ev) {
    (void)ctx;
    switch (ev->kind) {
    case MF_EV_SCREEN_TRANSITION: {
        int rc = ev->u.screen.on
            ? (ev->u.screen.resume ? 0 : present_panel_on())
            : present_panel_off();
        g_screen_off = !ev->u.screen.on;
        if (rc == 0 && ev->u.screen.ack_id)
            mf_ack_screen(g_mf, ev->u.screen.name, ev->u.screen.ack_id);
        g_dirty = 1;
        break;
    }
    case MF_EV_SUSPEND_RESUME:
        if (present_reinit() == 0 && ev->u.suspend.ack_id)
            mf_ack_suspend_resume(g_mf, ev->u.suspend.ack_id);
        g_screen_off = 0;
        g_dirty = 1;
        break;
    case MF_EV_VIEW_COMMITTED:
    case MF_EV_PLAYBACK_STATE:
    case MF_EV_POSITION:
    case MF_EV_VOLUME_CHANGED:
        g_dirty = 1;
        break;
    default:
        break;
    }
}

int main(void) {
    signal(SIGTERM, on_sigterm);
    signal(SIGINT, on_sigterm);

    present_init();
    mp_input_init(480, MUSICOS_PANEL_H); /* 800（ZX300A）或 854（WM1A） */

    char sock[256];
    mf_default_sock_path(sock, sizeof sock);

    MfConfig cfg = {
        .client_name = "my-custom-ui",
        .role        = MF_ROLE_PRIMARY,
        .transport   = mf_transport_unix(sock),
        .on_event    = on_event,
    };
    MfErrorInfo err;
    g_mf = mf_open(&cfg, &err);

    while (!g_quit) {
        struct pollfd pfd = { .fd = mf_poll_fd(g_mf), .events = POLLIN };
        poll(&pfd, 1, 16);
        mf_tick(g_mf); /* 排空 socket、触发 on_event()、更新 MfView */

        MpInputEvent in;
        while (mp_input_poll(&in)) {
            if (in.kind == MP_IN_QUIT) g_quit = 1;
            if (in.kind == MP_IN_PRESS && !g_screen_off)
                mf_cmd_toggle(g_mf, NULL); /* 非阻塞入队 */
        }

        if (g_dirty && !g_screen_off) {
            const MfView *v = mf_view(g_mf); /* O(1) 纯内存只读 */
            /* 用 CPU BGRA 帧缓冲或 GLES2 渲染 */
            g_dirty = 0;
        }
    }

    mp_input_close();
    mf_close(g_mf);
    present_close();
    return 0;
}
```

---

## 3. 四条必须遵守的真机系统契约

忽略下面任意一条，桌面看着正常，上了真机都会出问题：

1. **如实应答熄屏与休眠握手（绝不伪造 ACK）**  
   SDK 不会替前端发 ACK。必须在真正完成 `present_panel_off()` / `present_panel_on()` 后再调用 `mf_ack_screen()`；收到 `MF_EV_SUSPEND_RESUME` 后必须先用 `present_reinit()` 重建 Mali EGL 上下文，再调 `mf_ack_suspend_resume()`（守护进程超时窗口通常为 500 ms）。
2. **优雅响应 `SIGTERM`（热切换契约）**  
   切前端时 `musicos-launcher` 会先发 `SIGTERM`，超时 **2 秒**才 `SIGKILL`。前端捕获 `SIGTERM` 后应尽快释放输入（`mp_input_close()`）、关闭 EGL（`present_close()`）并调用 `mf_close()`，让下一个前端立即接管 `/dev/fb0` 和 `primary` 角色。
3. **严禁阻塞渲染线程，且及时拷贝事件字符串**  
   `mf_view()`、`mf_lib_*()`、`mf_queue_*()` 全是零 Socket I/O 的纯内存读；`mf_cmd_*()` 全部异步进入 64 槽队列由 `mf_tick()` 刷出。`on_event` 回调收到的 `MfEvent` 内部字符串仅在当前回调栈帧内有效，跨帧保留必须自行拷贝。
4. **适配双面板高度并保留切回入口**  
   布局应基于 `MUSICOS_PANEL_H`（ZX300A 为 `480×800`，WM1A 为 `480×854`）。如果你的前端只做极简听歌、不实现全套硬件设置页（Wi-Fi、蓝牙、PEQ、UMS），务必留一个菜单项调用 `system.switch_frontend` 切回 `"shell"`。

---

## 4. 注册进 `musicos-launcher` 与热切换

`musicos-launcher` 读取 `/etc/musicos/frontends.json`，只允许切换到已登记的可执行文件：

```json
{
  "frontends": [
    { "id": "shell",   "name": "musicOS",   "path": "/usr/bin/musicos-shell" },
    { "id": "classic", "name": "Classic",   "path": "/usr/bin/musicos-ui-classic" },
    { "id": "custom",  "name": "Custom UI", "path": "/usr/bin/musicos-ui-custom" }
  ],
  "default": "shell"
}
```

- **运行时不断音切换**：经 SDK 或 `musicos-ctl` 调用 `system.switch_frontend` 指定 `"id": "custom"`，`musicosd` 写入 `/run/musicos/frontend.target`，`musicos-launcher` 随即替换子进程，音乐全程不断。
- **崩溃自动兜底**：若新前端在时间窗内反复崩溃，`musicos-launcher` 会自动回退到列表第一项（`shell`），避免设备无界面卡死。

## 5. 仓内参考实现与桌面调试

代码仓里已有两份零 LVGL 参考实现可直接对照：
- **`player/frontends/ref/`（`musicos-ui-ref`）**：约 440 行最小参考前端，直接用点阵字体绘制 BGRA 帧缓冲，最适合照抄完整的 SDK + 平台层生命周期。
- **`player/frontends/classic/`（`musicos-ui-classic`）**：完整产品级非 LVGL 前端，含 GLES2 3D Cover Flow、FreeType 排版与虚拟 Click Wheel。

开发期推荐先在 Linux 桌面启动 `musicosd` 配合 `make -C player host` 的 480×800 / 480×854 SDL3 窗口快速迭代，逻辑稳定后再交叉编译 ARMv7 上真机。
