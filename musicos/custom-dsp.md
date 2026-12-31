# Building a DSP Provider

musicOS hosts software audio effects as **isolated, unprivileged out-of-process DSP providers** (RFC-0004, Protocol v1). This page is a developer onboarding guide for implementing, testing, and deploying a custom provider in C, C++, Rust, or another native language.

## Canonical References

For normative wire definitions and exact field rules, always treat the `musicOS` repository as the single source of truth (Protocol v1; introduced in RFC-0004):

- **Normative Protocol Specification (MIT)**: [`docs/dsp-provider-protocol.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/dsp-provider-protocol.md)
- **Design RFC**: [`docs/rfcs/0004-generic-dsp-providers.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/rfcs/0004-generic-dsp-providers.md)
- **MIT Wire Headers**: [`player/shared/wire/include/wire/dsp_shm.h`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/shared/wire/include/wire/dsp_shm.h) & [`player/shared/wire/include/wire/dsp_proto.h`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/shared/wire/include/wire/dsp_proto.h)
- **Reference Open-Source Provider (MIT)**: [`player/dsp/reverb/`](https://github.com/musicOS-for-walkman/musicOS/tree/main/player/dsp/reverb) (`musicos-dsp-reverb`)
- **Benchmark & Test Utilities**: [`player/tests/dsp_bench.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_bench.c), [`player/tests/dsp_proto_test.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_proto_test.c), [`player/tests/dsp_host_test.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_host_test.c)

::: info Licensing Boundary
- The generic DSP wire protocol specification and shared wire headers/library (`wire/dsp_shm.h`, `wire/dsp_proto.h`, `libmusicos_wire.a`) are **MIT-licensed**.
- The `musicosd` player core retains its existing **GPL-3.0-or-later** license, and public musicOS builds do **not** include proprietary binaries.
- Independent providers may use their own licenses subject to their own dependencies and applicable legal obligations. Note that a separate repository or process boundary does **not** by itself establish legal compliance.
:::

---

## 1. Packaging & Discovery Layout

`musicosd` discovers providers from two locations at startup (`daemon/dsp/dsp_registry.c`):

### Built-in Providers (read-only rootfs)
Placed in `/etc/musicos/dsp.d/<id>.json`:
```json
{
  "id": "reverb",
  "name": "Stereo Reverb",
  "version": "1.0.0",
  "vendor": "musicOS",
  "exec": "/usr/bin/musicos-dsp-reverb"
}
```

### Add-on Providers (`/opt3`, no rootfs rebuild needed)
Placed in `/opt3/musicOS/addons/dsp/<provider_id>/`:

```text
/opt3/musicOS/addons/dsp/my-dsp/
├── manifest.env        # ABI compatibility & add-on metadata
├── provider.json       # Display info & relative executable path
├── bin/
│   └── my-dsp          # Mode 0755 (regular file, not symlink, not world-writable)
└── lib/                # Optional private shared libraries (auto-added to LD_LIBRARY_PATH)
```

**`manifest.env`**:
```ini
ADDON_SCHEMA=1
ADDON_KIND=dsp
PROVIDER_ID=my-dsp
ABI_MODE=buildroot
BUILDROOT_VERSION=2026.02.3
```

- Use `ABI_MODE=buildroot` with `BUILDROOT_VERSION` matching `/etc/musicos-release` when dynamically linking against system Buildroot libraries, or `ABI_MODE=standalone` for self-contained binaries.
- `provider.json` must specify a **relative** `exec` path (no leading `/`, no `..`) resolving strictly inside the add-on directory:

```json
{
  "name": "My Custom DSP",
  "version": "1.0.0",
  "vendor": "Community",
  "exec": "bin/my-dsp"
}
```

### Drop-in Distribution Archive (`dsp-<provider_id>.tar.gz`)

For end-user installation without SSH or ADB, package the directory above as a standard gzip tar archive named **`dsp-<provider_id>.tar.gz`** (≤ **8 MiB**, `<provider_id>` matching `^[a-z0-9][a-z0-9_-]{0,31}$`):

```bash
chmod 0755 stage stage/bin stage/bin/my-dsp
chmod 0644 stage/manifest.env stage/provider.json
tar --owner=0 --group=0 -cf - -C stage . | gzip -9 -n > dsp-my-dsp.tar.gz
```

`musicos-dsp-addon` accepts either a top-level `manifest.env` or a single `<provider_id>/` wrapper directory, and enforces:
- BusyBox-compatible gzip tar (`gzip -t` + `gzip -dc | tar`), size `1..8388608` bytes.
- Only regular files, directories, and in-tree relative symlinks (no device nodes, FIFOs, absolute paths, or `..` traversal).
- `ADDON_SCHEMA=1`, `ADDON_KIND=dsp`, `PROVIDER_ID` matching the filename `<provider_id>`, and `ABI_MODE=buildroot` (matching `BUILDROOT_VERSION` in `/etc/musicos-release`) or `ABI_MODE=standalone`.
- `provider.json` `exec` pointing to a regular, executable, non-symlink, non-world-writable file inside the add-on directory.
- Automatic `+x` traverse permissions on `/opt3/musicOS`, `/opt3/musicOS/addons`, and `/opt3/musicOS/addons/dsp` so the unprivileged `musicos-dsp` user (`3021:3021`) can execute the binary even on devices where `/opt3/musicOS` is `0700`.

::: warning Process Isolation & Runtime Limits on Device
`musicosd` launches every provider as an **isolated, unprivileged process** with:
- Dedicated user **`musicos-dsp` (UID/GID `3021`)** and **zero supplementary groups** — blocking `AF_INET` sockets, `/dev/snd/*` ALSA devices, and `/run/musicos/core.sock`.
- `nice = -10`, `RLIMIT_NOFILE = 64`, and a sanitized environment (`LD_LIBRARY_PATH` only adds the add-on's own `lib/` directory if present).
- Registry validation rejecting symlinks, non-executable files, or world-writable (`o+w`) binaries.

These Linux permission and resource limits are **not** a complete kernel security sandbox (stock Linux 3.10.26 lacks seccomp/namespace sandboxing). Treat third-party providers as untrusted native executables unless reviewed.
:::

---

## 2. Lifecycle & Dual-Plane Protocol

```mermaid
sequenceDiagram
    participant H as musicosd (Host)
    participant P as Provider (musicos-dsp)

    H->>P: spawn: <exec> --ctrl-sock /run/musicos/dsp/musicos-dsp-....sock
    P->>H: connect() within 4000 ms (host verifies SO_PEERCRED PID)
    H->>P: NDJSON dsp.hello
    P-->>H: capabilities + effects[] + params[] schema

    Note over H,P: Asynchronous session open when a matching stream starts
    H->>P: NDJSON dsp.session_open + SCM_RIGHTS [shm_fd, data_fd]
    P-->>H: ok + frozen (out_rate, rate_ratio, fixed_block_frames, latency_frames, headroom_db, effect_states)

    loop Real-time writer_thread (50 ms hard watchdog)
        H->>P: Write in_pcm in SHM -> send DspBlockReq (24 B) on data_fd
        P-->>H: Process into out_pcm -> send DspBlockRsp (24 B) on data_fd
    end

    H->>P: NDJSON dsp.set_config (live param change)
    P-->>H: ok + param_gen + needs_reopen (false = live, true = host reopens stream)

    H->>P: NDJSON dsp.session_close (unmap SHM, close data_fd)
    H->>P: NDJSON dsp.shutdown (exit 0)
```

### Control Plane (`AF_UNIX` `SOCK_STREAM`, NDJSON)
- Connect to `--ctrl-sock <path>` within `DSP_START_TIMEOUT_MS` (**4000 ms**).
- Exchange single-line UTF-8 JSON objects (`<= 65536` B including `\n`) using `dsp_ctrl_recv_line()` / `dsp_ctrl_send_line()` from `wire/dsp_proto.h`.
- Implement `dsp.hello` (effect & parameter schema — frontends auto-generate all UI controls from this reply), `dsp.session_open` (receives `[shm_fd, data_fd]` via `SCM_RIGHTS`), `dsp.set_config`, `dsp.session_reset`, `dsp.session_close`, `dsp.ping`, and `dsp.shutdown`. See [`docs/dsp-provider-protocol.md`](https://github.com/musicOS-for-walkman/musicOS/blob/main/docs/dsp-provider-protocol.md) for the complete JSON schemas and limits.

### Data Plane (Unlinked POSIX SHM + Lock-Step `SOCK_SEQPACKET`)
For Linux `3.10.26` compatibility (no `memfd_create`), the host allocates an unlinked `shm_open()` region (`MUSICOS_DSP_SHM_TOTAL_BYTES` = **65,600 B**: `64 B` header + `32 KiB` `in_pcm` + `32 KiB` `out_pcm`, up to `4096` stereo frames per direction) and passes `[shm_fd, data_fd]` via `SCM_RIGHTS`. Strictly one `DspBlockReq` / `DspBlockRsp` pair is in flight per session at a time — no mutexes or futexes in SHM.

---

## 3. Minimal 1:1 Stereo `S32_LE` C99 Skeleton

The snippet below shows an explicitly **1:1 (`rate_ratio == 1`), stereo, `DSP_FMT_S32_LE`** data-plane block handler using the exact helpers in `wire/dsp_shm.h` and `wire/dsp_proto.h`. Every successful response fully initializes all `req.frames` stereo output frames. For a complete working provider including NDJSON control-plane parsing, see [`player/dsp/reverb/main.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/dsp/reverb/main.c).

```c
#include "wire/dsp_proto.h"
#include "wire/dsp_shm.h"

#include <stdint.h>
#include <string.h>

/* 1:1 stereo S32_LE block handler (rate_ratio == 1). */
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
        /* flush internal filter / delay state */
    }

    size_t bytes = (size_t)req.frames * 2u * sizeof(int32_t);
    if (req.flags & DSP_BLOCK_FLAG_BYPASS) {
        memcpy(out, in, bytes);
    } else {
        /* write all req.frames * 2 stereo samples into out[] */
        memcpy(out, in, bytes); /* replace with your stereo DSP kernel */
    }

    DspBlockRsp rsp = {
        .session_id     = req.session_id,
        .seq            = req.seq,
        .out_frames     = req.frames, /* exact 1:1 output frame count */
        .latency_frames = 0,
        .status         = 0,
        .flags          = (req.flags & DSP_BLOCK_FLAG_BYPASS) ? DSP_RSP_FLAG_BYPASSED : 0u,
    };
    (void)dsp_doorbell_send_rsp(data_fd, &rsp);
}
```

::: warning Rate-Changing (`2x` / `4x`) Providers & `DSP_BLOCK_FLAG_BYPASS`
A rate-changing provider **must still produce `req.frames * rate_ratio` fully initialized output frames at the negotiated `out_rate` even when `DSP_BLOCK_FLAG_BYPASS` is set** (for example by running plain upsampling or a neutral passthrough filter). Copying only `req.frames` while reporting `req.frames * rate_ratio` exposes uninitialized/stale tail samples in SHM and violates the frozen session contract.
:::

---

## 4. Mandatory Rules for Real-Time Providers

1. **Freeze the negotiated session contract**: Never alter `out_rate`, `rate_ratio`, `format`, `channels`, or `fixed_block_frames` mid-session. If a `dsp.set_config` change requires a different output spec, keep the active session unchanged and reply `"needs_reopen": true` so `musicosd` reopens the stream cleanly at the audible position.
2. **Own your internal multi-effect pipeline**: For multi-effect providers, internal effect ordering, intermediate formats/buffers, inter-effect headroom, and internal block coordination belong exclusively to the provider behind the single overall session contract.
3. **Declare upsampling & fixed block sizes upfront in `dsp.hello`**:
   - Integer upsampling (`2x` / `4x`, `in_rate * ratio <= 192000`): set `"changes_output_rate": true` and `"rate_ratios": {"44100": 4, "48000": 4}` for lock-free output-rate prediction before `hw:0,0` opens.
   - Fixed input block sizes: set `"block_mode": "fixed"` and `"block_frames_by_rate": {"44100": 512, "48000": 512}`.
4. **Stay inside the Cortex-A7 real-time budget**:
   - Normal block cadence is ~`10 ms`. Target **< 6 ms per 10 ms block** on the dual-core 1.2 GHz Cortex-A7 so the 100 ms ALSA ring retains margin for UI/Wi-Fi/flash jitter.
   - Any block exceeding the **50 ms hard watchdog** (`DSP_BLOCK_WATCHDOG_MS`) immediately retires the SHM session (the host will never reuse that SHM buffer; recovery allocates a fresh session).
   - Never run disk I/O, dynamic allocation, or blocking syscalls inside the `data_fd` audio path.
5. **Manage file descriptors cleanly**: Initialize `shm.fd = -1` and `data_fd = -1` after any `memset` (never accidentally close fd `0`), and call `dsp_shm_unmap()` + `close(data_fd)` on `dsp.session_close` and `dsp.shutdown`.

---

## 5. Testing, Benchmarking & Deploying

### Host Sanitizer Tests
```bash
SANITIZE=1 make -C player dsp-proto-test dsp-reverb-test dsp-host-test dsp-sdk-test
```

### Standalone Benchmark (`dsp-bench`) & NW-WM1A Reference Results
Build and run [`player/tests/dsp_bench.c`](https://github.com/musicOS-for-walkman/musicOS/blob/main/player/tests/dsp_bench.c) to measure end-to-end SHM/doorbell round-trip + format conversion + DSP compute time:
```bash
make -C player dsp-bench
./player/dsp_bench --exec /path/to/your-provider --iters 300
```

**Measured Reference Baseline (NW-WM1A only — not extrapolated to NW-ZX300A):**

| Field | Value |
|---|---|
| **Device & Kernel** | Sony NW-WM1A (MT8590 dual-core Cortex-A7 @ 1.2 GHz, stock Linux `3.10.26`) |
| **musicOS Revision** | `main` (`1175a8f`, RFC-0004 Phase 1) |
| **Compiler & Flags** | Buildroot `arm-buildroot-linux-gnueabihf-gcc`, `-O3 -march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=hard` |
| **Stream Format & Block** | Interleaved `S32_LE`, 2 channels, ~`10 ms` input blocks (`441 / 480 / 960 / 1920` frames), `300` iterations |
| **Measured Scope** | Full host→SHM→doorbell→provider DSP→doorbell→host round-trip (IPC + format conversion + DSP compute) |
| **Provider Memory** | `musicos-dsp-reverb` active `VmRSS ≈ 1.37 MB` |

| Mode | 44.1 kHz (median / p99) | 48 kHz (median / p99) | 96 kHz (median / p99) | 192 kHz (median / p99) |
|---|---|---|---|---|
| **IPC Bypass (`ipc-bypass`)** | `47.3 µs` / `62.2 µs` | `47.9 µs` / `64.5 µs` | `54.7 µs` / `78.9 µs` | `73.8 µs` / `120.0 µs` |
| **Built-in Reverb (`ipc-reverb`)** | `0.61 ms` | `0.67 ms` | `1.40 ms` | `2.91 ms` |

::: info Standalone Benchmark vs. Real Playback Load
`dsp-bench` measures an isolated single-stream loop without concurrent FLAC decoding, LVGL/GLES2 UI rendering, cover thumbnailing, or Wi-Fi/Bluetooth interrupts. Always verify your provider under live playback on real hardware with `musicosd` active.
:::

### Deploying, Uninstalling & Verifying on Device

1. Cross-compile with the Buildroot toolchain (`out/musicos/host/bin/arm-buildroot-linux-gnueabihf-gcc` for ZX300A or `out/musicos-wm1a/host/bin/arm-buildroot-linux-gnueabihf-gcc` for WM1A).
2. **Option A — Drop-in package (recommended)**:
   - Pack `dsp-<provider_id>.tar.gz` as shown in Section 1 and copy it to `/contents/musicOS/addons/` (`musicOS/addons/` over USB Mass Storage).
   - Confirm the on-device installation modal — `musicosd` installs it atomically into `/opt3/musicOS/addons/dsp/<provider_id>/` and hot-reloads the provider list immediately without restarting `musicosd`.
   - To uninstall later, either use **`Settings → Sound → Sound Effects / DSP → Uninstall Add-on`** on the device, or drop an empty `/contents/musicOS/addons/dsp-<provider_id>.remove` file and confirm on screen.
3. **Option B — Direct SSH/ADB deploy (fast developer iteration)**:
   - Copy the add-on folder to `/opt3/musicOS/addons/dsp/<provider_id>/` with `chown -R root:root` and `chmod 0755` on the executable.
   - Ensure `/opt3/musicOS`, `/opt3/musicOS/addons`, and `/opt3/musicOS/addons/dsp` have traverse permission (`chmod a+x`) so the unprivileged `musicos-dsp` user (`3021`) can reach the executable.
   - Restart `musicosd` (or reboot).
4. Verify over SSH or ADB:
   ```sh
   musicos-ctl dsp.get
   musicos-ctl dsp.select '{"provider_id":"my-dsp"}'
   musicos-ctl dsp.set_enabled '{"enabled":true}'
   ```
   Once `dsp.get` reports `"probed": true`, your provider and all its parameters appear automatically in **`Settings → Sound → Sound Effects / DSP`** and the **Web UI**. To support opt-in Phase 3b routes (`mix`, `usbdac`, `btsink`), include them in each effect's `supported_routes` array (1x same-rate only).
