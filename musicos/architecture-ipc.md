# System Architecture & IPC

musicOS splits audio playback, network services, UI supervision, and rendering into separate processes so frontends can be swapped, crashed, or replaced without stopping music.

## 1. Runtime Process Architecture

```text
                           ┌──────────────────────────┐
                           │     musicos-launcher     │  supervises active UI,
                           │  /etc/musicos/           │  hot-swaps via SIGUSR1 /
                           │  frontends.json          │  frontend.target (2 s SIGTERM)
                           └────────────┬─────────────┘
                                        │ fork / exec (one active at a time)
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  Active Primary Frontend                                                   │
│  musicos-shell (LVGL) | musicos-ui-classic | musicos-ui-ref | custom UI    │
│  Owns /dev/graphics/fb0 (Mali EGL/GLES2) & evdev input                     │
└──────────┬───────────────────────────────────────────────────▲─────────────┘
           │ Control Plane: /run/musicos/core.sock             │ Data Plane:
           │ AF_UNIX SOCK_STREAM (NDJSON RPC v2, role=primary) │ • MusicosTapShm (RO PCM ring)
           │                                                   │ • .argb cover cache files
           ▼                                                   │
┌──────────────────────────────────────────────────────────────┴─────────────┐
│  musicosd (Headless Core Daemon)                                           │
│  Audio engine (ALSA hw:0,0 / BT / AirPlay / Mixer) · SQLite library ·      │
│  Power state machine · Hardware 5-band EQ · Storage/UMS · Wi-Fi & BT       │
└─────┬───────────────────────────────┬──────────────────────────┬───────────┘
      │ SOCK_SEQPACKET PCM            │ AF_UNIX (role=webd,      │ AF_UNIX
      │ + private control             │ SO_PEERCRED UID check)   │ (controller / observer)
      ▼                               ▼                          ▼
┌───────────────────┐       ┌───────────────────────┐    ┌───────────────┐
│ musicos-airplayd  │       │ musicos-webd (Rust)   │    │  musicos-ctl  │
│ On-demand AirPlay │       │ Unprivileged web/MCP  │    │  CLI / scripts│
└───────────────────┘       └───────────────────────┘    └───────────────┘
```

## 2. Static Library Layering

Inside `player/`, shared code is split into orthogonal static libraries with strict compile-time include boundaries (enforced by `scripts/arch-check.py`):

```text
                       ┌────────────────────────────────────┐
                       │       libmusicos_wire.a (MIT)      │
                       │  JSON codec · SHM tap · EQ math    │
                       └──────────┬──────────────┬──────────┘
                                  │              │
         ┌────────────────────────▼──┐    ┌──────▼─────────────────────────┐
         │     libmusicos_core.a     │    │   libmusicos_frontend.a (MIT)  │
         │  Daemon engine & RpcServer│    │  MfClient · MfView · mf_cmd_*  │
         │  (zero UI / GL headers)   │    │  (0 LVGL / 0 GL / 0 core hdrs) │
         └───────────────────────────┘    └──────────────┬─────────────────┘
                                                         │
                                     ┌───────────────────┴───────────────────┐
                                     │       Frontend Binary (C / C++)       │
                                     └───────────────────┬───────────────────┘
                                                         │ (optional)
                                          ┌──────────────▼──────────────────┐
                                          │ libmusicos_platform.a (GPLv3+)  │
                                          │ present_* (EGL/SDL) + mp_input_*│
                                          │ (0 LVGL / 0 SDK / 0 daemon hdrs)│
                                          └─────────────────────────────────┘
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

---

## 4. Data Plane (Audio Tap & Artwork)

High-rate binary data never travels over the JSON socket:

- **Audio visualizer tap (`MusicosTapShm`)**: a read-only POSIX shared-memory ring defined in `wire/tap_shm.h` (`magic = 0x4D544150` `"MTAP"`, `32768 × 2` interleaved `int16` stereo frames, monotonic `write_frame`, `peak_l`/`peak_r`, and mixer `clip_seq`). Frontends read it lock-free for 60 fps FFT/oscilloscope visuals and never write to the mapping.
- **Cover art cache (`artwork.resolve`)**: decodes, crops, and scales album art to `max_side` (`32..1024`, default `448`) into `<data>/cache/art/*.argb` (raw `B,G,R,A` pixels). With `nowait: true`, cache misses return `{"pending":1}` and push `artwork.ready` once decoded so the UI thread never stalls.
