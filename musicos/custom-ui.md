# Building a Custom UI

Because `musicosd` owns playback, library indexing, hardware EQ, power policy, and networking, building an alternative Walkman UI requires **zero audio or kernel code**.

::: warning Unstable SDK & IPC
musicOS is still under heavy development. `libmusicos_frontend`, `libmusicos_platform`, and control-plane RPC methods may change frequently without backwards compatibility.
:::

## 1. Choose Your Integration Path

| Approach | Dependencies | Best For |
|---|---|---|
| **C / C++ with SDK + Platform** | `libmusicos_frontend.a` + `libmusicos_wire.a` (MIT) + `libmusicos_platform.a` (GPLv3+) | Native 60 fps Walkman frontends (e.g., `musicos-ui-classic`, `musicos-ui-ref`); runs on device, desktop SDL3, and WASM with one codebase |
| **C / C++ with SDK only** | `libmusicos_frontend.a` + `libmusicos_wire.a` (MIT) | Headless CLIs (`musicos-ctl`), or bringing your own graphics/input stack (custom EGL, Cairo, Skia, etc.) |
| **Any language over IPC** | None (Unix socket + JSON) | Rust, Go, Python, or external tools talking directly to `/run/musicos/core.sock` using [Control Plane Protocol v2](architecture-ipc.md#_3-control-plane-protocol-v2) |

If you want to distribute a closed-source or non-GPL frontend, link only the MIT `libmusicos_frontend.a` + `libmusicos_wire.a` (or speak the MIT-licensed IPC protocol directly) and provide your own display/input layer rather than linking `libmusicos_platform.a`.

---

## 2. Minimal C99 Frontend Skeleton

A compliant native frontend needs only three headers: `musicos_frontend/mf.h`, `musicos_platform/present.h`, and `musicos_platform/input.h`.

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
    mp_input_init(480, MUSICOS_PANEL_H); /* 800 (ZX300A) or 854 (WM1A) */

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
        mf_tick(g_mf); /* drains socket, fires on_event(), updates MfView */

        MpInputEvent in;
        while (mp_input_poll(&in)) {
            if (in.kind == MP_IN_QUIT) g_quit = 1;
            if (in.kind == MP_IN_PRESS && !g_screen_off)
                mf_cmd_toggle(g_mf, NULL); /* non-blocking enqueue */
        }

        if (g_dirty && !g_screen_off) {
            const MfView *v = mf_view(g_mf); /* O(1) pure memory read */
            /* draw(v) using CPU BGRA framebuffer or GLES2 */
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

## 3. Four Mandatory System Contracts

Skipping any of these causes real-hardware regressions even if your UI looks fine on desktop:

1. **Answer panel & suspend handshakes honestly**  
   `libmusicos_frontend.a` never fabricates ACKs on your behalf. Call `mf_ack_screen()` only after `present_panel_off()` / `present_panel_on()` finishes, and call `mf_ack_suspend_resume()` only after `present_reinit()` rebuilds the Mali EGL context (daemon deadline is typically 500 ms).
2. **Exit cleanly on `SIGTERM` (hot-swap contract)**  
   When switching frontends, `musicos-launcher` sends `SIGTERM` and falls back to `SIGKILL` after **2 seconds**. Catch `SIGTERM`, release input (`mp_input_close()`), close EGL (`present_close()`), and call `mf_close()` so the next frontend can claim `/dev/fb0` and the `primary` role immediately.
3. **Never block the UI thread & copy borrowed event strings**  
   `mf_view()`, `mf_lib_*()`, and `mf_queue_*()` do zero socket I/O. All `mf_cmd_*()` calls enqueue asynchronously into a 64-slot queue flushed by `mf_tick()`. Strings inside `MfEvent` pointers are valid **only during that `on_event` callback frame** — copy anything you want to keep.
4. **Support both panel heights and provide an escape hatch**  
   Design layouts from `MUSICOS_PANEL_H` (`480×800` on ZX300A, `480×854` on WM1A). If your UI omits system settings (Wi-Fi, Bluetooth, PEQ, UMS), include a menu entry calling `system.switch_frontend` with `"shell"` so users can hop back to the full shell without rebooting.

---

## 4. Registering & Hot-Swapping on Device

`musicos-launcher` reads `/etc/musicos/frontends.json` and only allows switching to registered binaries:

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

- **Hot-switch at runtime**: call `system.switch_frontend` (via SDK or `musicos-ctl`) with `"id": "custom"`. `musicosd` writes `/run/musicos/frontend.target`, `musicos-launcher` stops the current frontend and starts the new one while music keeps playing.
- **Crash protection**: if a custom frontend keeps crashing within the launcher's crash window, `musicos-launcher` automatically falls back to the first entry (`shell`) so the player never ends up without a UI.

## 5. Reference Implementations & Desktop Testing

Start from either in-tree reference in the code repository:
- **`player/frontends/ref/` (`musicos-ui-ref`)**: ~440-line minimal zero-LVGL frontend painting directly to a BGRA framebuffer with bitmap fonts — cleanest template for the full SDK + platform lifecycle.
- **`player/frontends/classic/` (`musicos-ui-classic`)**: complete production non-LVGL frontend with GLES2 3D Cover Flow, FreeType rendering, and virtual Click Wheel.

On a Linux desktop, run `musicosd` alongside your host-compiled UI (`make -C player host`) to iterate in a 480×800 / 480×854 SDL3 window before cross-compiling for ARMv7.
