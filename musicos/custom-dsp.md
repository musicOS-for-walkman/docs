# Building a DSP Provider

musicOS hosts software audio effects as **isolated out-of-process DSP providers** (RFC-0004). Any developer can implement a custom DSP provider — in C, C++, Rust, or another native language — without modifying `musicosd` or linking against GPLv3+ daemon internals.

::: info MIT Protocol & Licensing Boundary
The wire protocol specification (`docs/dsp-provider-protocol.md`) and its companion pure ISO C99 headers (`player/shared/wire/include/wire/dsp_shm.h`, `wire/dsp_proto.h`, and `libmusicos_wire.a`) are **MIT-licensed**. Because providers communicate only across the process boundary (`AF_UNIX` + POSIX SHM), you can ship open-source or standalone third-party providers cleanly under your own license.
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

- Set `ABI_MODE=buildroot` with `BUILDROOT_VERSION` matching `/etc/musicos-release` when linking against system glibc/libraries, or `ABI_MODE=standalone` for self-contained static/bundled binaries.
- `provider.json` must use a **relative** `exec` path (no leading `/`, no `..`) that resolves strictly inside the add-on directory:

```json
{
  "name": "My Custom DSP",
  "version": "1.0.0",
  "vendor": "Community",
  "exec": "bin/my-dsp"
}
```

::: warning Security & Sandbox Constraints on Device
`musicosd` spawns every provider with:
- Unprivileged user **`musicos-dsp` (UID/GID `3021`)** and **zero supplementary groups** — no `AF_INET` network access, no ALSA `/dev/snd/*` access, and no `/run/musicos/core.sock` access.
- `nice = -10`, `RLIMIT_NOFILE = 64`, and a sanitized environment (`LD_LIBRARY_PATH` only includes the add-on's own `lib/` directory if present).
- Executables that are symlinks, non-executable, or world-writable (`o+w`) are rejected by the registry.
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

    Note over H,P: When playback opens a matching stream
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
- Launched as `<exec> --ctrl-sock <socket-path>`. Connect within **4000 ms**.
- Each line is a UTF-8 JSON object (`<= 65536` bytes including `\n`) carrying `"id"` and `"method"`; replies echo `"id"` and `"ok": true|false`.
- Required methods:
  - `dsp.hello`: declares `provider_id`, `name`, `version`, `vendor`, `capabilities`, and `effects[]` (max **8 effects**, max **16 params** per effect, max **8 enum values** per param). Frontends (`musicos-shell` and `webui`) auto-generate all settings controls directly from this schema!
  - `dsp.session_open`: receives `[shm_fd, data_fd]` via `SCM_RIGHTS` ancillary data alongside `session_id`, `format`, `in_rate`, `expected_out_rate`, `channels`, `route`, `max_block_frames`, `shm_bytes`, and initial `effects` config.
  - `dsp.set_config`: updates enabled flags / parameters for a monotonic `param_gen`. If the change alters the frozen session contract (for example toggling an upsampling effect that changes `out_rate` or `fixed_block_frames`), keep the running session intact and reply `"needs_reopen": true` so the host cleanly reopens the stream at the audible position.
  - `dsp.session_reset`, `dsp.session_close`, `dsp.ping`, `dsp.shutdown`.

### Data Plane (Unlinked POSIX SHM + Lock-Step `SOCK_SEQPACKET`)
To stay compatible with stock Linux `3.10.26` (no `memfd_create`), the host creates an unlinked `shm_open()` region of **65,600 bytes** (`64 B` header + `32 KiB` `in_pcm` + `32 KiB` `out_pcm`, up to `4096` stereo frames per direction) and passes `[shm_fd, data_fd]` via `SCM_RIGHTS`.

- Strictly **one** `DspBlockReq` (24 B) is in flight per session at a time — no mutexes or futexes in SHM.
- Supported PCM formats:
  - `DSP_FMT_S32_LE` (`"s32le"`): interleaved full-scale `int32_t` (**mandatory baseline**).
  - `DSP_FMT_F32_LE` (`"f32le"`): interleaved float32 in `[-1.0, +1.0]` (optional; host sanitizes `NaN`/`±Inf`).
  - `DSP_FMT_S16_LE` (`"s16le"`): interleaved `int16_t` (optional).
- Block flags:
  - `DSP_BLOCK_FLAG_RESET`: clear filter/delay state before processing (seek / track discontinuity).
  - `DSP_BLOCK_FLAG_DRAIN`: zero-padded EOF tail drain.
  - `DSP_BLOCK_FLAG_BYPASS`: pass input cleanly while keeping internal state warm.

---

## 3. Minimal C99 Provider Skeleton

The reference provider in `musicOS/player/dsp/reverb/main.c` (~380 lines) uses `wire/dsp_shm.h`, `wire/dsp_proto.h`, and `wire/json.h` directly:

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
        /* reset internal filter / delay state */
    }

    uint32_t out_frames = req.frames * ratio;
    if (req.flags & DSP_BLOCK_FLAG_BYPASS) {
        memcpy(out, in, (size_t)req.frames * 2u * sizeof(int32_t));
    } else {
        /* run your stereo DSP kernel: in[req.frames * 2] -> out[out_frames * 2] */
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
    /* 1. Parse --ctrl-sock <path> and connect AF_UNIX SOCK_STREAM */
    /* 2. Run a poll() loop over ctrl_fd (NDJSON control plane) and data_fd (lock-step blocks):
     *    - On data_fd POLLIN: call process_block() immediately (prioritize RT audio!)
     *    - On ctrl_fd POLLIN: handle dsp.hello / dsp.session_open (dsp_ctrl_recv_line_fds)
     *      / dsp.set_config / dsp.session_reset / dsp.session_close / dsp.ping / dsp.shutdown
     */
    return 0;
}
```

---

## 4. Mandatory Rules for Reliable Real-Time Providers

1. **Keep the session contract frozen**: Never change `out_rate`, `rate_ratio`, `format`, `channels`, or `fixed_block_frames` mid-session. Always set `"needs_reopen": true` in `dsp.set_config` if a parameter toggle requires a new stream spec.
2. **Respect multi-effect ownership**: If your provider exposes multiple effects (e.g. an upsampler + tone shaper), your provider exclusively owns internal effect ordering, intermediate buffers, inter-effect headroom, and internal block coordination behind the single session I/O contract.
3. **Declare upsampling & fixed block sizes upfront in `dsp.hello`**:
   - For integer upsampling effects (`2x` / `4x`, `in_rate * ratio <= 192000`), set `"changes_output_rate": true` and populate `"rate_ratios": {"44100": 4, "48000": 4}` so `musicosd` predicts `out_rate` before opening ALSA `hw:0,0`.
   - For fixed block sizes, set `"block_mode": "fixed"` and `"block_frames_by_rate": {"44100": 512, "48000": 512}`.
4. **Stay well under the Cortex-A7 real-time budget**:
   - Normal block cadence is `~10 ms` (e.g. 441–512 frames @ 44.1 kHz). Aim for **< 6 ms per 10 ms block** on the dual-core 1.2 GHz Cortex-A7 so the 100 ms ALSA ring retains healthy jitter margin.
   - Any single block exceeding the **50 ms hard watchdog** immediately invalidates and retires the SHM session (the host will never reuse that SHM buffer).
   - Never perform disk I/O, `malloc`, or blocking syscalls inside the `data_fd` audio loop.
5. **Handle `SIGTERM` / `dsp.shutdown` and unmap cleanly**: Always initialize `shm.fd = -1` and `data_fd = -1` (never close fd `0` by mistake!), and close/unmap old session FDs on `dsp.session_close` or before replacing a session.

---

## 5. Testing, Benchmarking & Deploying

### Host Verification (ASan + UBSan)
Inside the `musicOS` repository:
```bash
SANITIZE=1 make -C player dsp-proto-test dsp-reverb-test dsp-host-test dsp-sdk-test
```

### IPC & CPU Benchmarking (`dsp-bench`)
Measure pure SHM/doorbell overhead vs. your provider across 44.1 / 48 / 96 / 192 kHz:
```bash
make -C player dsp-bench
./player/dsp_bench --exec /path/to/your-provider --iters 300
```

As a reference baseline measured on a real **NW-WM1A** (MT8590 Cortex-A7 @ 1.2 GHz, Linux 3.10.26, 10 ms blocks):
- Pure IPC bypass round-trip: **47–74 µs** median (**62–120 µs** p99).
- Built-in `musicos-dsp-reverb`: **0.61 ms** @ 44.1 kHz, **1.40 ms** @ 96 kHz, **2.91 ms** @ 192 kHz (~1.4 MB RSS).

### Deploying & Checking on Device
1. Cross-compile with the Buildroot toolchain (`out/musicos-wm1a/host/bin/arm-buildroot-linux-gnueabihf-gcc`, `-march=armv7-a -mfpu=neon-vfpv4 -mfloat-abi=hard`).
2. Copy your directory to `/opt3/musicOS/addons/dsp/<provider_id>/`, ensure `chown -R root:root` and `chmod 0755` on the binary.
3. Restart `musicosd` (or reboot) and verify live discovery & schema probing over SSH:
   ```sh
   musicos-ctl dsp.get
   musicos-ctl dsp.select '{"provider_id":"my-dsp"}'
   musicos-ctl dsp.set_enabled '{"enabled":true}'
   ```
   Once `dsp.get` reports `"probed": true` and `"state": "idle"` (or `"active"` during playback), your provider and all its parameters appear automatically in **`Settings → Sound → Sound Effects / DSP`** and in the **Web UI**.
