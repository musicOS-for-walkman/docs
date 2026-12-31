# System Architecture & IPC

musicOS splits audio playback, network services, UI supervision, and rendering into separate processes so frontends can be swapped, crashed, or replaced without stopping music.

::: warning Unstable APIs
musicOS is under heavy development: RPC methods, event schemas, C SDK headers, and Web/MCP endpoints are not frozen and may change frequently with breaking updates.
:::

## 1. Runtime Process Architecture

```mermaid
flowchart TD
    LAUNCHER["musicos-launcher (/etc/musicos/frontends.json)"]
    UI["Active Primary Frontend: musicos-shell · classic · ref · custom UI"]
    DAEMON["musicosd: Audio · SQLite Library · Power · 5-Band EQ · Storage · BT/Wi-Fi"]
    DSP["musicos-dsp-* (unprivileged UID 3021 DSP provider)"]
    AIRPLAY["musicos-airplayd (on-demand AirPlay 2 Sender)"]
    WEBD["musicos-webd (Rust, unprivileged Web / MCP)"]
    CTL["musicos-ctl (CLI / scripts)"]

    LAUNCHER -->|"fork/exec · SIGTERM hot-swap (2 s)"| UI
    UI -->|"Control: /run/musicos/core.sock (NDJSON RPC v2, primary)"| DAEMON
    DAEMON -.->|"Data: MusicosTapShm (RO PCM) + .argb cover cache"| UI
    DAEMON -->|"SOCK_SEQPACKET PCM + control"| AIRPLAY
    DAEMON -->|"NDJSON + POSIX SHM / SEQPACKET"| DSP
    WEBD -->|"AF_UNIX (role=webd, SO_PEERCRED UID)"| DAEMON
    CTL -->|"AF_UNIX (controller / observer)"| DAEMON
```

## 2. Static Library Layering

Inside `player/`, shared code is split into orthogonal static libraries with strict compile-time include boundaries (enforced by `scripts/arch-check.py`):

```mermaid
flowchart BT
    WIRE["libmusicos_wire.a (MIT) · JSON · SHM Tap · EQ math"]
    CORE["libmusicos_core.a · Daemon Engine & RpcServer"]
    SDK["libmusicos_frontend.a (MIT) · MfClient · MfView · mf_cmd_*"]
    PLAT["libmusicos_platform.a (GPLv3+ + Sony EGL) · present_* · mp_input_*"]

    DAEMON["musicosd"]
    CTL["musicos-ctl"]
    UI["Frontends (shell · classic · ref · custom UI)"]
    BOOTUI["bootui (initramfs)"]

    CORE --> WIRE
    SDK --> WIRE
    DAEMON --> CORE
    CTL --> SDK
    UI --> SDK
    UI -.->|"optional"| PLAT
    BOOTUI --> PLAT
```

- **`libmusicos_frontend.a` + `libmusicos_wire.a` (MIT)**: pure C99 + POSIX. Handles connection, handshake, event buffering, sequence gap detection, generation resync, and `op_id` tracking. Contains zero graphics, font, or audio dependencies.
- **`libmusicos_platform.a` (GPL-3.0-or-later + Sony EGL exception)**: independent display and input backend covering device (Mali fbdev + evdev), desktop host (SDL3 + GLES2), and browser (WASM SDL2 + DOM). Also shared by `bootui`.

---

## 3. Control Plane Protocol (v2)

All control traffic runs over **`/run/musicos/core.sock`** (`AF_UNIX`, `SOCK_STREAM`, mode `0660`, up to 8 concurrent clients, 200 ms socket timeouts).

- **Framing**: newline-delimited UTF-8 JSON (NDJSON), max **256 KiB** per line.
- **In-process transport**: host tests and `make wasm` run the exact same NDJSON framing over an in-memory duplex ring (`rpc_inproc`), keeping behavior identical to the socket path.

### Handshake & Roles

The first message on every connection must be `session.hello` with `protocol_version: 2`, client name, `role`, and event subscription list (`["*"]` or specific event names):

```json
{"id":1,"method":"session.hello","params":{"protocol_version":2,"client":"my-ui","role":"primary","subscribe":["*"]}}
```

| Role | Access | Rules |
|---|---|---|
| `primary` | Full read/write + panel/suspend ACKs | Strictly **one active client** at a time (duplicates get `ROLE_TAKEN`); only role allowed to call `frontend.ack` |
| `controller` | Full read + user write commands | Suitable for `musicos-ctl`, hardware remotes, or companion tools |
| `observer` | Strictly read-only | Rejects all mutating commands and `frontend.ack` |
| `webd` | Restricted service whitelist | Verified by `SO_PEERCRED` (only `musicos-web` UID 3020 or root); blocks shutdown, frontend switching, and Wi-Fi/SSH changes |

A successful `session.hello` returns the authoritative initial snapshot (playback, queue, volume, power state, battery, panel geometry, tap endpoint, initial `session_generation`, and starting `seq: 0`).

### Consistency: `op_id` and `session_generation`

Every mutating (`W`) request must carry both an `op_id` and the client's current `session_generation` triple:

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

- **Idempotency (`op_id`)**: checked before generation validation. Retrying an identical request after a brief disconnect replays the original outcome instead of double-executing side effects. Reusing an `op_id` with different parameters returns `BAD_PARAMS`. Terminal results remain queryable for at least 60 s via `system.op_result`.
- **Stale-click guard (`session_generation`)**: if the queue or library changed before the command arrived, `musicosd` rejects the command with `STALE` instead of playing the wrong track. Track actions also verify `track_uid` + `path`.
- **Event stream & resync**: server pushes carry a per-connection monotonic `seq` (`{"event":"...","seq":n,"session_generation":{...},"data":{...}}`) and 5-second `state.heartbeat` ticks. On a `seq` gap, heartbeat loss (12 s), or `STALE`, the client keeps rendering the last committed view read-only while atomically re-pulling `state.snapshot` and paginated lists.

### RPC Namespace Overview

| Namespace | Scope & Representative Methods | Key Push Events |
|---|---|---|
| `session.*` / `state.*` / `system.*` | Handshake (`session.hello`), `state.snapshot`, `system.op_result`, `system.switch_frontend`, `system.shutdown` | `state.heartbeat`, `op.finished`, `toast` |
| `playback.*` / `queue.*` | Play/pause/seek/mode, `queue.get`, whole-queue `queue.set` / `queue.set_shuffled`, `queue.play_index` | `playback.state`, `playback.position`, `queue.changed` |
| `library.*` / `artwork.*` | Paginated browsing, playlists, `library.scan` / `rebuild`, `artwork.resolve` | `artwork.ready` |
| `volume.*` / `loudness.*` / `route.*` / `audio.*` | 0..120 hardware volume, BS.1770 loudness, output route & dual-source mix levels | `volume.changed` |
| `eq.*` | 5-band hardware PEQ curve, async `eq.apply` / `eq.restore`, per-headphone profiles | `eq.changed` |
| `dsp.*` | Out-of-process DSP provider control (`dsp.get`, `dsp.set_enabled`, `dsp.select`, `dsp.set_effect`, `dsp.reset`) | `dsp.changed` |
| `bt.*` / `btsink.*` / `usbdac.*` | Bluetooth TX/RX pairing, codec & LDAC quality, USB DAC toggle & latency | `bt.changed` |
| `wifi.*` / `airplay.*` / `web.*` | 2.4 GHz Wi-Fi & SSH, AirPlay 2 Sender, `musicos-webd` mode & device confirmation | `wifi.changed`, `airplay.changed`, `web.changed`, `web.confirm` |
| `power.*` / `frontend.ack` | Panel state, battery telemetry, screen-off/on & suspend-resume ACKs | `power.battery`, `power.screen_off`, `power.screen_on`, `power.suspend_resume` |
| `storage.*` / `display.*` / `region.*` / `settings.*` | SD/UMS control, GPU scene toggles, timezone/NTP, schema-driven settings | — |

> For the exhaustive method, event, and error-code table (automatically checked against `rpc_*.c` by `scripts/arch-check.py`), refer to `docs/frontend-protocol.md` in the `musicOS` code repository.

---

## 4. Data Plane (Audio Tap & Artwork)

High-rate binary data never travels over the JSON socket:

- **Audio visualizer tap (`MusicosTapShm`)**: a read-only POSIX shared-memory ring defined in `wire/tap_shm.h` (`magic = 0x4D544150` `"MTAP"`, `32768 × 2` interleaved `int16` stereo frames, monotonic `write_frame`, `peak_l`/`peak_r`, and mixer `clip_seq`). Frontends read it lock-free for 60 fps FFT/oscilloscope visuals and never write to the mapping.
- **Cover art cache (`artwork.resolve`)**: decodes, crops, and scales album art to `max_side` (`32..1024`, default `448`) into `<data>/cache/art/*.argb` (raw `B,G,R,A` pixels). With `nowait: true`, cache misses return `{"pending":1}` and push `artwork.ready` once decoded so the UI thread never stalls.
