# Playback, Frontends & Audio

## 1. Split Daemon & Hot-Swappable Frontends

musicOS separates playback control from UI rendering:
- **`musicosd`**: owns the audio engine, SQLite library, queue, power state machine, and wireless control plane, exposing NDJSON JSON-RPC v2 over `/run/musicos/core.sock`.
- **`musicos-launcher`**: starts the active frontend defined in `/etc/musicos/frontends.json` and switches frontends **without interrupting playback**.

Two native frontends ship out of the box:

| Frontend | Binary | Focus |
|---|---|---|
| **Default shell** | `musicos-shell` | LVGL 9.6 + GLES2 60 fps compositor; full system settings (Wi-Fi, Bluetooth, AirPlay, USB DAC, 5-band PEQ, storage/UMS, power, logs), light/dark themes, stock font chain, and full-screen visualizers (oscilloscope / FFT / landscape cassette) |
| **Classic shell** | `musicos-ui-classic` | Zero-LVGL lightweight listening UI (~206 KiB): upper 4:3 LCD viewport (with GLES2 3D Cover Flow and antialiased tilted covers) + lower virtual Click Wheel (with direct touch scrolling on lists). Keeps settings minimal; select `Switch to musicOS` to hot-swap back to the full shell |

Third-party developers can build standalone frontends against the MIT-licensed **`libmusicos_frontend.a`** and **`libmusicos_wire.a`** libraries — see [System Architecture & IPC](architecture-ipc.md) and [Building a Custom UI](custom-ui.md).

---

## 2. Media Library & Sessions

- **Formats**: FLAC, ALAC, AAC-LC, MP3, WAV, OGG, Opus (Buildroot FFmpeg; DSD not yet exposed in library).
- **Metadata & artwork**: TagLib multi-artist (`ARTISTS` / MusicBrainz ID) and `.m3u` playlist indexing; asynchronous Lanczos-3 JPEG/PNG cover thumbnails; drop a `.musicos_rc` file in any directory to exclude it from scanning.
- **Queue & resume**: leaf-folder temporary queues, deterministic seeded shuffle (survives queue rebuilds), and full queue/position restore across reboots.

---

## 3. Native Audio Engine & Volume

- **Explicit native output**: `out_alsa` opens `hw:0,0` directly and negotiates native sample rates (**44.1 / 48 / 88.2 / 96 / 176.4 / 192 kHz**) and bit depths (**S16 / S24 / S32**) with implicit ALSA resampling disabled.
- **Audible-position pause & gapless**: 1-second internal `int32` PCM FIFO with an audible position ledger for responsive pause/seek, plus gapless transitions between same-spec tracks.
- **Hardware volume & jack detection**:
  - UI volume maps directly to CXD3778GF `master volume` (`0..120` raw steps, 0.5 dB/step), with built-in step calibration.
  - Automatic **4.4 mm BTL** / **3.5 mm SE** jack detection (`4.4 mm > 3.5 mm > unplugged`), per-output gain memory, and auto-pause when headphones are unplugged.
- **Per-route loudness normalization**: lazy BS.1770 loudness scanning with independent target loudness per route (3.5 mm / 4.4 mm / Bluetooth). On hardware DAC paths, trim is applied via the hardware DAC volume table rather than attenuating PCM in software.

---

## 4. Hardware 5-Band PEQ

By default musicOS bypasses software EQ and programs the **CXD3778GF hardware tone RAM** (5 hardware biquads):

- `S89eq` loads the GPL-2.0 `cxd3778gf_tone_apply.ko` module at boot and restores the stock baseline table.
- Provides simple and parametric (frequency / Q / gain) views, named per-headphone profiles, and one-tap stock reset.
- Switches automatically between **44.1 kHz family (88.2 / 176.4)** and **48 kHz family (96 / 192)** coefficient tables, with automatic hardware preamp trim to prevent clipping.
- Automatically reports inactive on Bluetooth or AirPlay routes (which bypass the onboard DAC).

---

## 5. Dual-Source Mixing

When an external input (**USB DAC** or **Bluetooth A2DP Sink**) is active alongside local playback, tapping the status-bar volume or pressing volume keys opens a three-fader mixer overlay for master volume, local playback, and external input.

---

## 6. External Software DSP Providers

musicOS hosts isolated, unprivileged out-of-process software DSP providers (such as the built-in `musicos-dsp-reverb`) upstream of the output backend, supporting 1x effects, integer upsampling on wired outputs, and automatic fault fallback. See:
- [Sound Effects & DSP (User Guide)](../guide/sound-effects-dsp.md)
- [Audio Pipeline & Routing Architecture](audio-pipeline.md)
- [Building a DSP Provider](custom-dsp.md)
