# Audio Pipeline & Routing Architecture

This page documents the complete audio signal path inside `musicosd` — sample-rate semantics, representative playback scenarios, every processing node with its upstream/downstream neighbors and I/O formats, and the exact conditions under which each stage activates or is bypassed.

---

## 1. Sample Rate Terminology

Different routes can transform sample rates at different points in the pipeline. Throughout this document, four distinct rates are tracked:

| Concept | Meaning | Internal Source / Variable |
|---|---|---|
| **Source rate** | Original sample rate decoded from the media file | `g_eng.src_rate` |
| **DSP input rate** | Actual PCM sample rate entering `dsp_host_process()` | Local `src_rate` in `writer_thread` (`g_eng.rate` on `bt`/`airplay`, `g_eng.src_rate` on `wired`/`sim`) |
| **DSP output rate** | Sample rate emitted by the DSP provider (`DSP input rate * dsp_ratio`) | `spec.rate` / `g_eng.rate` |
| **Sink rate** | Sample rate accepted by the active output backend (`hw:0,0`, BlueALSA, `musicos-airplayd`, or SDL) | Negotiated `spec.rate` after `ops->open(&spec)` |

Concrete examples:
- **Wired 4x upsampling (hypothetical provider)**: `44.1 kHz` (source) → `44.1 kHz` (DSP input) → `176.4 kHz` (DSP output) → `176.4 kHz` (ALSA `hw:0,0` sink).
- **AirPlay with 96 kHz source and 1x DSP**: `96 kHz` (source) → `44.1 kHz` (decoder resampler → DSP input) → `44.1 kHz` (DSP output) → `44.1 kHz` (AirPlay sink).

---

## 2. Representative Playback Scenarios

Before diving into the full node-by-node specification, these four common paths show how software processing, resampling, and hardware stages interact:

**A. Native wired playback (shipped)** — 44.1 kHz / 16-bit FLAC, software DSP off, hardware 5-band PEQ on, balance centered, mono off:
```mermaid
flowchart LR
    A1["44.1 kHz / 16-bit FLAC"] --> A2["Native S16_LE PCM (unmodified)"] --> A3["ALSA hw:0,0"] --> A4["CXD3778GF HW PEQ"] --> A5["HW DAC Volume"] --> A6["Headphones"]
```

**B. Software DSP + hardware PEQ on wired output (shipped)** — 44.1 kHz / 16-bit FLAC with built-in Stereo Reverb enabled:
```mermaid
flowchart LR
    B1["44.1 kHz / 16-bit FLAC"] --> B2["S32_LE PCM @ 44.1 kHz"] --> B3["musicos-dsp-reverb (1x)"] --> B4["ALSA hw:0,0 (S32_LE promoted)"] --> B5["CXD3778GF HW PEQ"] --> B6["HW DAC Volume"] --> B7["Headphones"]
```

**C. Wireless playback with compatible 1x DSP (shipped)** — 96 kHz FLAC streamed to AirPlay 2 with Stereo Reverb enabled:
```mermaid
flowchart LR
    C1["96 kHz FLAC"] --> C2["Decoder Resampler (44.1 kHz)"] --> C3["SW Loudness Q20"] --> C4["musicos-dsp-reverb (1x @ 44.1 kHz)"] --> C5["S16_LE + Balance/Mono"] --> C6["musicos-airplayd (ALAC)"]
```

**D. Rate-changing DSP on wired output (generic / third-party provider example — not bundled in base system)** — 44.1 kHz FLAC with an external 4x upsampling provider:
```mermaid
flowchart LR
    D1["44.1 kHz FLAC"] --> D2["S32_LE @ 44.1 kHz"] --> D3["External 4x Upsampling DSP"] --> D4["S32_LE @ 176.4 kHz"] --> D5["ALSA hw:0,0 (176.4 kHz)"] --> D6["CXD3778GF (44.1k family PEQ + DAC Vol)"]
```

---

## 3. End-to-End Signal Graph

```mermaid
flowchart TD
    FILE["Local Media File (FLAC / ALAC / MP3 / AAC / WAV / OGG / Opus)"]
    DEC["1. FFmpeg Decoder (decoder_thread)<br/>Out: interleaved S32_LE @ source rate"]
    RS["2. BT/AirPlay Resampler (libswresample)<br/>Active: bt / airplay only<br/>Out: S32_LE 2ch @ link rate"]
    SWVOL["3. FIFO Push + SW Volume (!hw only)<br/>Out: S32_LE in 1s g_eng.fifo"]
    TRK["4. Writer Gain Stage (writer_thread)<br/>cal_gain_q20 &amp; SW track_gain_q20"]
    DSP["5. External DSP Host (dsp_host_process)<br/>SHM + SOCK_SEQPACKET -> musicos-dsp<br/>Out: S32_LE @ DSP output rate (1x/2x/4x)"]
    TAP["6a. Visualizer Tap (push_ring -> MusicosTapShm)<br/>Post-DSP music PCM only"]
    SFX["6b. UI SFX Mix (audio_sfx_mix_route)"]

    UAC["USB DAC Capture (uac_stream.c)<br/>S32_LE + -9 LUFS ext trim"]
    BTSINK["BT A2DP Sink (btsink/backend.c)<br/>S16_LE / S32_LE + -9 LUFS ext trim"]
    MIX["7. Dual-Source Mix Engine (mix.c)<br/>250ms rings · ±5000ppm drift · Q20 faders"]

    BAL_ALSA["8a. Balance/Mono + Pack (out_alsa.c)<br/>Wired: S16/S24/S32 · BT: S16_LE"]
    BAL_AP["8b. Balance/Mono + S16_LE (out_airplay.c)<br/>352-frame SEQPACKET @ 44.1 kHz"]
    BAL_SDL["8c. Balance/Mono + S32 (out_sdl.c)<br/>Desktop simulator only"]
    BAL_EXT["8d. Balance/Mono (exclusive UAC / BT Sink)"]

    BLUEALSA["BlueALSA A2DP Source (SBC / LDAC)"]
    AIRPLAYD["musicos-airplayd (44.1 kHz ALAC)"]
    SDL["SDL3 AudioStream (Host OS Audio)"]
    ALSA["ALSA hw:0,0 (CXD3778GF DMA)"]
    PEQ["9. CXD3778GF HW 5-Band PEQ<br/>44.1k / 48k tone RAM biquads"]
    DACVOL["10. CXD3778GF HW DAC Volume Table<br/>0..120 raw steps + EQ comp - Loudness steps"]
    JACK["3.5 mm SE / 4.4 mm BTL Headphone Amp"]

    LOUD_BG["Background BS.1770 Scanner<br/>(loudness.c -> loudness.db)"]
    POLICY["Audio Policy Solver<br/>(audio_policy.c)"]

    FILE --> DEC
    DEC -->|"bt / airplay"| RS --> SWVOL
    DEC -->|"wired / sim"| SWVOL
    SWVOL --> TRK

    TRK -->|"exclusive (!mix)"| DSP --> TAP --> SFX
    TRK -->|"mix mode (DSP bypassed)"| MIX

    UAC -->|"mix mode"| MIX
    BTSINK -->|"mix mode"| MIX
    UAC -->|"exclusive"| BAL_EXT --> ALSA
    BTSINK -->|"exclusive"| BAL_EXT

    MIX -->|"Tap -> SFX"| BAL_ALSA

    SFX -->|"wired (device)"| BAL_ALSA --> ALSA
    SFX -->|"bt source"| BAL_ALSA --> BLUEALSA
    SFX -->|"airplay"| BAL_AP --> AIRPLAYD
    SFX -->|"desktop sim"| BAL_SDL --> SDL

    ALSA --> PEQ --> DACVOL --> JACK

    LOUD_BG -->|"track LUFS"| POLICY
    POLICY -->|"wired exclusive (!mix): HW steps"| DACVOL
    POLICY -->|"bt / airplay / sim / mix: Q20 gain"| TRK
    POLICY -->|"mix external trim"| MIX
```

---

## 4. Node-by-Node Specification

### Node 1: FFmpeg Decoder (`daemon/audio/decoder.c`)
- **Upstream**: Local storage file via `media_decode_open()`.
- **Downstream**: Decoder-side `libswresample` (on `bt` / `airplay`) or `fifo_push()` (on `wired` / `sim`).
- **Input / Output**: Encoded media → full-scale interleaved **`int32_t` (`S32_LE`)** at **source rate** (`g_eng.src_rate`) and `g_eng.src_channels` (16-bit and 24-bit sources are left-aligned into 32-bit without dither or scaling).
- **Activation**: Active for all local playback modes (`wired`, `bt`, `airplay`, `sim`, `mix`).

### Node 2: Decoder-Side Resampler (`daemon/audio/decoder.c`)
- **Upstream**: FFmpeg Decoder.
- **Downstream**: `fifo_push()`.
- **Input / Output**: `S32_LE` at `(source rate, src_channels)` → `S32_LE` stereo (`2 ch`) at the wireless link rate (`44100 Hz` for AirPlay; negotiated A2DP codec rate, default `48000 Hz`, for Bluetooth).
- **Activation**: Active **only** when `bt_output || airplay_output`. Completely bypassed on `wired` and `sim`.

### Node 3: 1-Second PCM FIFO & Software Volume (`daemon/audio/decoder.c`)
- **Upstream**: Decoder or BT/AirPlay Resampler.
- **Downstream**: `writer_thread`.
- **Input / Output**: Interleaved `S32_LE` buffered in `g_eng.fifo` (capacity `1.0 s` at `fifo_rate` = **DSP input rate**, minimum `4096` frames).
- **Software Volume Condition**: `fifo_push()` scales samples by `volume / 120` **only when `!hw`** (no hardware volume backend, e.g. desktop SDL builds). On device `wired`, `bt` (AVRCP), and `airplay`, `hw` is true and PCM enters the FIFO unmodified at full scale.
- **Gapless Frame Accounting**:
  - `g_eng.stream_written` and `g_eng.writer_inflight` are counted in **DSP output / sink-rate frames**.
  - `g_eng.fifo_count` and `dsp_host_pending_in_frames()` are counted in **DSP input-rate frames**.
  - When `decoder_next_track()` performs a same-spec gapless switch, it converts the remaining input-side frames to output-rate frames before summing:
    ```text
    boundary_target (out frames) = stream_written (out)
                                 + writer_inflight (out)
                                 + (fifo_count (in) + dsp_host_pending_in_frames (in)) * dsp_ratio
    ```
  - `commit_boundary_locked()` compares `audible = stream_written - out_delay_frames()` (all in output-rate frames) against `boundary_target`, where `out_delay_frames() = ops->delay_frames() + dsp_host_provider_latency_frames()`.

### Node 4: BS.1770 Loudness Normalization & Writer Gain Stage (`audio/loudness.c`, `audio/audio_policy.c`, `audio/writer.c`)
- **Background Measurement**: A SQLite WAL worker (`loudness.db`) lazily measures BS.1770 integrated LUFS for the current and next tracks. Per-route targets (**Local Playback**, **USB DAC**, **BT Sink**) support `Off`, `-12`, `-14`, or `-16 LUFS` (attenuation-only; never boosts). External live streams (`USB DAC`, `BT Sink`) use an estimated `-9 LUFS` baseline.
- **Dual-Branch Trim Ownership (`audio_policy_resolve()`)**:
  - **Exclusive wired DAC (`hw_volume && !mix_open`)**: Trim is applied as raw hardware steps (`0.5 dB/step`) in the **CXD3778GF hardware volume table** (`dac_trim_steps = eq_trim - loudness_steps`). `writer_thread`'s `track_gain_q20` remains unity (`1 << 20`), keeping PCM unmodified before DSP and Tap.
  - **Bluetooth Source, AirPlay 2, Desktop Simulator, or Mix Mode (`!hw_volume || mix_open`)**: Trim is applied as a Q20 linear multiplier (`track_gain_q20`) inside **`writer_thread` immediately before DSP** (or before `mix_feed()`).
  - **Calibration Mode (`cal_active`)**: `cal_gain_q20` applies fine calibration gain in `writer_thread` while hardware `dac_trim_steps` is forced to `0`.
- **Upstream / Downstream**: `g_eng.fifo` → External DSP Host (exclusive) or Dual-Source Mix Engine (`mix`). Both input and output are `S32_LE` at the **DSP input rate**.

### Node 5: External DSP Stage (`daemon/dsp/dsp_host.c`, `dsp_supervisor.c`)
- **Upstream**: Writer Gain Stage (`in_buf`, `S32_LE`, ~10 ms chunks at **DSP input rate**).
- **Downstream**: Visualizer Tap (`out`, `S32_LE` at **DSP output rate** = `DSP input rate * dsp_ratio`).
- **Lifecycle & Asynchronous Pre-warming**:
  - `dsp_supervisor.c` spawns and probes providers asynchronously on a worker/poll path — `writer_thread` never performs process spawning, JSON parsing, or disk I/O. If a provider is still cold-starting when playback begins, `writer_thread` runs dry/fallback audio immediately and attaches the fresh SHM session once ready.
  - When a live `dsp.set_config` change alters the frozen session contract (for example enabling/disabling an upsampling effect), the provider replies `"needs_reopen": true` and `dsp_supervisor` triggers a stream reopen at the current audible position.
- **Formats, Block Sizing, Headroom & 32-bit Promotion**:
  - Wire formats: `S32_LE` (mandatory baseline), `F32_LE` (`[-1.0, +1.0]`, host sanitizes `NaN`/`±Inf`), or `S16_LE` over unlinked POSIX SHM + lock-step `SOCK_SEQPACKET`.
  - Integer upsampling (`2x` / `4x`, `<= 192 kHz`) is permitted **only on `wired` and `sim`**. On `bt` and `airplay`, `dsp_ratio` is always `1`.
  - Fixed block sizes: `dsp_host.c` accumulates input in `pending_in` to dispatch exact `fixed_block_frames` blocks (zero-padding and draining on EOF).
  - 32-bit promotion: when any effect is active on `wired`, `audio.c` requests `32-bit` ALSA output even for 16-bit sources (`out_alsa.c` may still fall back via `pick_format` / `force16` if the hardware rejects `S32_LE` at a given rate).
  - Headroom: if an enabled effect declares `host_apply_headroom: true`, `dsp_host` scales input by `headroom_db` before writing SHM; otherwise the provider owns headroom internally.
- **Normal Bypass vs. Emergency Fault Recovery**:
  - **Normal bypass**: occurs cleanly when DSP is disabled, no enabled effect supports the active `route`/`sample_rate`, the stream is non-stereo, or `mix_output`/`cal_active` is set.
  - **Emergency fault recovery**: any single `50 ms` watchdog timeout, `POLLHUP` crash, or frozen-spec violation immediately **retires the SHM session** (never reusing its buffers) and switches to dry passthrough (`1x`) or lazy `libswresample` plain upsampling (`2x`/`4x`, with zero-order hold last resort) to preserve the open sink sample rate.
  - **Wet/dry crossfade**: a short ~10 ms linear crossfade (`apply_1x_xfade()`) is applied **only on `1x` transitions** (`rate_ratio == 1`). Upsampling fallback prioritizes continuous, safe playback without hanging or crashing rather than guaranteeing an inaudible transition.

### Node 6: Visualizer Tap & UI Sound Effects (`audio/tap.c`, `audio/sfx.c`)
- **Exact Ordering inside `writer_thread`** (`daemon/audio/writer.c`):
  1. **`push_ring()` (`MusicosTapShm`)** runs **immediately after `dsp_host_process()`** (or after `mix.c` summing in mix mode).
  2. **`audio_sfx_mix_route()`** mixes UI click/scroll SFX **after `push_ring()`** and before output packing.
- **What the Visualizer Reflects**: The visualizer (FFT / oscilloscope / cassette meters) reflects **post-DSP music PCM only**. It does **not** include:
  - UI sound effects (mixed downstream of `push_ring()`),
  - Channel balance or mono downmix (applied downstream in the output backend),
  - CXD3778GF hardware 5-band PEQ (runs inside the DAC downstream of `hw:0,0`),
  - CXD3778GF hardware volume or wired hardware loudness trim (applied in the DAC volume table downstream of `hw:0,0`).

### Node 7: Dual-Source Mix Engine (`daemon/audio/mix.c`)
- **Upstream**: Local playback (`MIX_SRC_LOCAL`, post-`track_gain_q20`, DSP bypassed) + External input (`MIX_SRC_EXTERNAL`: USB DAC or BT A2DP Sink).
- **Downstream**: Visualizer Tap → UI SFX → `out_alsa` (`hw:0,0`, or `out_sdl` on desktop host).
- **Processing**: Each source owns a 250 ms `S32_LE` ring, per-source `libswresample` conversion to the fixed mix session rate (`audio.mix_rate`), ±5000 ppm external clock drift compensation (`swr_set_compensation`), Q20 fader scaling (external source also multiplies `-9 LUFS` route trim), and 64-bit saturating summation.
- **Activation**: Active only when **Mix with Local Playback** is enabled alongside an active **USB DAC** or **BT Sink** session.

### Node 8: Channel Balance / Mono & Output Backends (`out_alsa.c`, `out_airplay.c`, `out_sdl.c`, `uac_stream.c`, `btsink/backend.c`)
- **Upstream**: Post-SFX `S32_LE` stream (local & mix), or exclusive capture buffers (`uac_stream.c` / `btsink/backend.c`).
- **Channel Processing**: `audio_channel_process_s32()` / `_s16()` applies **Mono Downmix** and **Channel Balance (`-10..+10`)** immediately before sink emission across all routes.
- **Sink Packing & Format Fallback**:
  - **`out_alsa.c` (device wired / BlueALSA)**: packs `S32_LE` into negotiated `S16_LE`, `S24_LE`, or `S32_LE` (wired follows source or DSP 32-bit promotion with `pick_format` / `force16` fallback; BlueALSA always uses `S16_LE`).
  - **`out_airplay.c` (AirPlay 2)**: packs `S32_LE` → `S16_LE` into 352-frame `SOCK_SEQPACKET` datagrams @ `44.1 kHz` to `musicos-airplayd` (ALAC).
  - **`out_sdl.c` (desktop simulator)**: streams `S32` directly into an `SDL_AudioStream` (host PulseAudio/PipeWire/CoreAudio); never touches ALSA `hw:0,0` or Sony hardware audio controls.
  - **Exclusive `uac_stream.c` / `btsink/backend.c`**: apply `-9 LUFS` external loudness trim and balance/mono directly before writing to `hw:0,0`.

### Node 9: CXD3778GF Hardware 5-Band PEQ (`cxd3778gf_tone_apply.ko`, `daemon/eq/`)
- **Upstream / Downstream**: ALSA `hw:0,0` DMA → CXD3778GF DAC Master Volume Table.
- **Activation**: Active on all routes traversing `hw:0,0` (**wired local**, **exclusive USB DAC**, **exclusive BT Sink**, **Mix Mode**). Automatically inactive on **Bluetooth A2DP Source**, **AirPlay 2**, and **desktop simulator**.
- **Clock Family Tracking**: `audio_notify_output_rate(spec.rate)` tracks the **sink rate**, selecting the `44.1 kHz` family (`44.1 / 88.2 / 176.4 kHz`) or `48 kHz` family (`48 / 96 / 192 kHz`) tone table — including DSP-upsampled rates.

### Node 10: CXD3778GF Hardware DAC Master Volume & Headphone Amp (`out_alsa.c`)
- **Upstream / Downstream**: CXD3778GF Hardware PEQ → **4.4 mm BTL** or **3.5 mm SE** headphone jack (`4.4 mm` prioritized when both jacks are seated; independent normal/high gain memory).
- **Volume Formula**: Raw DAC step = `clamp(user_volume + eq_comp_steps - loudness_steps, 0, 120)` (`0.5 dB/step`, loaded from `ovt.bin`), with `Master` mapped to `0..100%` for mute/unmute alignment.

---

## 5. Mode × Stage Activation Matrix

| Processing Node | Wired Local (`hw:0,0`) | BT Source (A2DP TX) | AirPlay 2 Sender | Desktop Sim (SDL) | USB DAC (Exclusive) | BT Sink (Exclusive) | Mix Mode (Local + Ext) | Calibration |
|---|---|---|---|---|---|---|---|---|
| **Decoder Resampler** | Bypassed | **Active** (codec rate) | **Active** (`44.1 kHz`) | Bypassed | N/A | N/A | Bypassed (local) | Bypassed |
| **Loudness Trim** | **HW DAC steps** | **SW Q20** (pre-DSP) | **SW Q20** (pre-DSP) | **SW Q20** (pre-DSP) | **SW Q20** (`-9 LUFS`) | **SW Q20** (`-9 LUFS`) | **SW Q20** (per source) | Bypassed |
| **External DSP (1x)** | **Active** | **Active** (if `bt`) | **Active** (if `airplay`) | **Active** (if `sim`) | Bypassed | Bypassed | Bypassed | Bypassed |
| **External DSP (2x/4x)** | **Active** (`<= 192 kHz`) | Bypassed | Bypassed | **Active** (`<= 192 kHz`) | Bypassed | Bypassed | Bypassed | Bypassed |
| **32-bit Promotion** | **Requested** (fallback if rejected) | No (`16-bit`) | No (`16-bit`) | Native `S32` (SDL) | Native UAC | No (`16-bit`) | Session bits | Native |
| **Visualizer Tap** | **Post-DSP, pre-SFX** | **Post-DSP, pre-SFX** | **Post-DSP, pre-SFX** | **Post-DSP, pre-SFX** | UAC tap | Sink tap | **Post-Mix, pre-SFX** | Active |
| **UI SFX Mix** | **Post-Tap** | **Post-Tap** | **Post-Tap** | **Post-Tap** | N/A | N/A | **Post-Tap** | N/A |
| **Balance / Mono** | **Active** (`out_alsa`) | **Active** (`out_alsa`) | **Active** (`out_airplay`) | **Active** (`out_sdl`) | **Active** (`uac_stream`) | **Active** (`btsink`) | **Active** (`out_alsa`) | Bypassed |
| **HW 5-Band PEQ** | **Active** | Bypassed | Bypassed | N/A | **Active** | **Active** | **Active** | Bypassed |
| **HW DAC Volume** | **Active** | Bypassed (AVRCP) | Bypassed (AirPlay) | N/A (SW vol) | **Active** | **Active** (AVRCP) | **Active** | Raw step direct |

> For developing external DSP providers that plug into Node 5, see [Building a DSP Provider](custom-dsp.md).
