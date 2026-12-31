# Audio Pipeline & Routing Architecture

This page documents the complete audio signal path inside `musicosd` — every processing node, its exact upstream and downstream neighbors, input/output PCM formats and sample rates, and the conditions under which each stage activates or is bypassed.

---

## 1. End-to-End Signal Graph

```mermaid
flowchart TD
    FILE["Local Media File (FLAC / ALAC / MP3 / AAC / WAV / OGG / Opus)"]
    DEC["1. FFmpeg Decoder (decoder_thread)<br/>Out: interleaved S32_LE @ src_rate"]
    RS["2. BT/AirPlay Resampler (libswresample)<br/>Active: bt / airplay only<br/>Out: S32_LE 2ch @ codec_rate"]
    SWVOL["3. FIFO Push + SW Volume<br/>Out: S32_LE in 1s g_eng.fifo"]
    TRK["4. Writer Gain Stage (writer_thread)<br/>cal_gain_q20 &amp; SW track_gain_q20"]
    DSP["5. External DSP Host (dsp_host_process)<br/>SHM + SOCK_SEQPACKET -> musicos-dsp<br/>Out: S32_LE @ src_rate * ratio (1x/2x/4x)"]
    TAP["6. Visualizer Tap (MusicosTapShm) &amp;<br/>UI SFX Mix (audio_sfx_mix_route)"]

    UAC["USB DAC Capture (uac_stream.c)<br/>S32_LE + -9 LUFS ext trim"]
    BTSINK["BT A2DP Sink (btsink/backend.c)<br/>S16_LE / S32_LE + -9 LUFS ext trim"]
    MIX["7. Dual-Source Mix Engine (mix.c)<br/>250ms rings · ±5000ppm drift · Q20 faders"]

    BAL_ALSA["8a. Channel Balance/Mono + Format Pack<br/>out_alsa.c (S16/S24/S32)"]
    BAL_AP["8b. Channel Balance/Mono + S16_LE<br/>out_airplay.c (352-frame SEQPACKET)"]
    BAL_EXT["8c. Channel Balance/Mono<br/>(exclusive UAC / BT Sink)"]

    BLUEALSA["BlueALSA A2DP Source (SBC / LDAC)"]
    AIRPLAYD["musicos-airplayd (44.1 kHz ALAC)"]
    ALSA["ALSA hw:0,0 (CXD3778GF DMA)"]
    PEQ["9. CXD3778GF Hardware 5-Band PEQ<br/>44.1k / 48k tone RAM biquads"]
    DACVOL["10. CXD3778GF DAC Master Volume Table<br/>0..120 raw steps + EQ comp - Loudness trim"]
    JACK["3.5 mm SE / 4.4 mm BTL Headphone Amp"]

    LOUD_BG["Background BS.1770 Scanner<br/>(loudness.c -> loudness.db)"]
    POLICY["Audio Policy Solver<br/>(audio_policy.c)"]

    FILE --> DEC
    DEC -->|"bt / airplay"| RS --> SWVOL
    DEC -->|"wired / sim"| SWVOL
    SWVOL --> TRK

    TRK -->|"exclusive (!mix)"| DSP --> TAP
    TRK -->|"mix mode (DSP bypassed)"| MIX

    UAC -->|"mix mode"| MIX
    BTSINK -->|"mix mode"| MIX
    UAC -->|"exclusive"| BAL_EXT --> ALSA
    BTSINK -->|"exclusive"| BAL_EXT

    MIX -->|"Tap + SFX"| BAL_ALSA

    TAP -->|"wired / sim"| BAL_ALSA --> ALSA
    TAP -->|"bt source"| BAL_ALSA --> BLUEALSA
    TAP -->|"airplay"| BAL_AP --> AIRPLAYD

    ALSA --> PEQ --> DACVOL --> JACK

    LOUD_BG -->|"track LUFS"| POLICY
    POLICY -->|"wired exclusive (!mix): HW steps"| DACVOL
    POLICY -->|"bt / airplay / mix: Q20 gain"| TRK
    POLICY -->|"mix external trim"| MIX
```

---

## 2. Node-by-Node Specification

### Node 1: FFmpeg Decoder (`daemon/audio/decoder.c`)
- **Upstream**: Local storage file via `media_decode_open()`.
- **Downstream**: Decoder-side `libswresample` (on `bt` / `airplay`) or `fifo_push()` (on `wired` / `sim`).
- **Input / Output**: Encoded container/codec → full-scale interleaved **`int32_t` (`S32_LE`)** at native `src_rate` and `src_channels` (16-bit and 24-bit sources are left-aligned into 32-bit without dither or scaling).
- **Activation**: Active for all local playback modes (`wired`, `bt`, `airplay`, `mix`).

### Node 2: Decoder-Side Resampler (`daemon/audio/decoder.c`)
- **Upstream**: FFmpeg Decoder.
- **Downstream**: `fifo_push()`.
- **Input / Output**: `S32_LE` at `(src_rate, src_channels)` → `S32_LE` stereo (`2 ch`) at negotiated output rate (`44100 Hz` for AirPlay; negotiated A2DP codec rate, default `48000 Hz`, for Bluetooth).
- **Activation**: Active **only** when `bt_output || airplay_output`. Completely bypassed on `wired` (so local wired playback never resamples in the decoder).

### Node 3: 1-Second PCM FIFO & Software Volume (`daemon/audio/decoder.c`)
- **Upstream**: Decoder or BT/AirPlay Resampler.
- **Downstream**: `writer_thread`.
- **Input / Output**: Interleaved `S32_LE` buffered in `g_eng.fifo` (capacity `1.0 s` at `fifo_rate`, minimum `4096` frames).
- **Software Volume Condition**: Inside `fifo_push()`, samples are scaled by `volume / 120` **only when `!hw`** (no hardware volume control, e.g. desktop host builds without DAC table). On Walkman `wired`, `bt` (AVRCP), and `airplay` (AirPlay volume), `hw` is true and PCM enters the FIFO unmodified at full scale.
- **Gapless Boundary**: When the next track has the identical source spec (or on `bt`/`airplay`, where the resampler normalizes all tracks to the fixed link rate), `decoder_next_track()` swaps `MediaDecoder` in place and records `boundary_target = stream_written + writer_inflight + (fifo_count + dsp_host_pending_in_frames()) * dsp_ratio`.

### Node 4: Loudness Normalization & Writer Gain Stage (`audio/loudness.c`, `audio/audio_policy.c`, `audio/writer.c`)
- **Loudness Measurement (Background)**: A dedicated SQLite WAL worker (`loudness.db`) lazily computes BS.1770 integrated loudness (LUFS) for the playing track and prefetches the next track. Targets are configured independently per route (**Local Playback**, **USB DAC**, **BT Sink**): `Off`, `-12`, `-14`, or `-16 LUFS`. Normalization is **attenuation-only** (never boosts quiet tracks). External live inputs (`USB DAC`, `BT Sink`) have unknown integrated loudness and use an estimated `-9 LUFS` baseline.
- **Where Loudness Trim Executes (`audio_policy_resolve()`)**:
  - **Exclusive wired DAC (`hw_volume && !mix_open`)**: Trim is converted to raw hardware DAC steps (`0.5 dB/step`) and subtracted from the **CXD3778GF hardware volume table** (`dac_trim_steps = eq_trim - loudness_steps`). `writer_thread`'s `track_gain_q20` remains unity (`1 << 20`), so PCM stays untouched before DSP and the visualizer tap.
  - **Bluetooth Source, AirPlay 2, Host, or Mix Mode (`!hw_volume || mix_open`)**: Trim is converted to a Q20 linear multiplier (`track_gain_q20`) and applied in **`writer_thread` immediately before DSP** (or before `mix_feed()` in mix mode).
  - **Calibration Mode (`cal_active`)**: `cal_gain_q20` applies fine calibration gain in `writer_thread` while hardware `dac_trim_steps` is forced to `0`.
- **Upstream**: `g_eng.fifo`.
- **Downstream**: External DSP Host (exclusive mode) or Dual-Source Mix Engine (`mix` mode).
- **Input / Output**: `S32_LE` → `S32_LE` (same sample rate & channels).

### Node 5: External DSP Stage (`daemon/dsp/dsp_host.c`, `dsp_supervisor.c`)
- **Upstream**: Writer Gain Stage (`in_buf`, `S32_LE`, 10 ms chunks at `src_rate` or negotiated `bt`/`airplay` rate).
- **Downstream**: Visualizer Tap & UI SFX Mix (`out`, `S32_LE` at `out_rate = src_rate * rate_ratio`).
- **Input / Output**:
  - Host wire format: `S32_LE` (mandatory baseline), `F32_LE` (`[-1.0, +1.0]`, host sanitizes `NaN`/`±Inf`), or `S16_LE`, transported over unlinked POSIX SHM + lock-step `SOCK_SEQPACKET` doorbell.
  - Sample rate: `1x` on all supported routes, or integer upsampling **`2x` / `4x`** (up to `192000 Hz`) on `wired` / `sim` only.
  - Fixed block sizes: When a provider requires rate-dependent fixed input block sizes (e.g. `512` frames @ 44.1 kHz), `dsp_host.c` accumulates input in `pending_in` and emits exact multiples of `fixed_block_frames` (zero-padding and draining on EOF).
  - 32-bit promotion: Whenever any DSP effect is active on `wired` / `sim`, `audio.c` opens ALSA `hw:0,0` in `S32_LE` (even for 16-bit tracks) to preserve full processed resolution.
  - Headroom: Providers declare `headroom_db` per effect. If `host_apply_headroom: true`, `dsp_host` scales input before SHM; otherwise the provider manages headroom internally.
- **Activation Conditions** (all must hold):
  1. Master DSP switch `enabled == true` and a healthy probed provider is selected.
  2. Exclusive local playback (`!mix_output && !cal_active`).
  3. Stream is stereo (`channels == 2`).
  4. At least one enabled effect supports both the current `route` (`wired` / `bt` / `airplay` / `sim`) and input `sample_rate`.
- **Fault / Watchdog Fallback**: Any single `50 ms` watchdog timeout, provider crash (`POLLHUP`), or frozen-spec violation immediately retires the SHM session (never writing to it again) and switches to dry passthrough (`1x`) or lazy `libswresample` plain upsampling (`2x`/`4x`, preserving the open ALSA output rate) with a short crossfade.

### Node 6: Visualizer Tap & UI Sound Effects (`audio/tap.c`, `audio/sfx.c`)
- **Upstream**: External DSP output (exclusive mode) or Mix Engine output (`mix` mode).
- **Downstream**: Output Backend (`out_alsa` or `out_airplay`).
- **Input / Output**: `S32_LE` at `out_rate` (same format/rate in and out).
- **Design Rationale**: Placing both **after DSP** guarantees that FFT/oscilloscope visualizers reflect the actual wet audio heard by the listener, while UI click/scroll SFX are never reverberated or upsampled by the DSP provider.

### Node 7: Dual-Source Mix Engine (`daemon/audio/mix.c`)
- **Upstream**: Local playback (`MIX_SRC_LOCAL`, post-`track_gain_q20`, DSP bypassed) + External input (`MIX_SRC_EXTERNAL`: USB DAC or BT A2DP Sink).
- **Downstream**: Visualizer Tap → UI SFX → `out_alsa` (`hw:0,0`).
- **Input / Output**: Each source feeds `S32_LE` into a 250 ms ring. Per-source `libswresample` converts to the fixed session rate (`audio.mix_rate`, e.g. 48 / 96 kHz) and applies ±5000 ppm drift steering (`swr_set_compensation`) on external clocks. Sources are scaled by Q20 faders (external source also multiplies `-9 LUFS` route trim) and summed with 64-bit saturation into `S32_LE`.
- **Activation**: Active only when **Mix with Local Playback** is enabled and an external mode (`USB DAC` or `BT Sink`) is running.

### Node 8: Channel Balance / Mono & Output Packing (`out_alsa.c`, `out_airplay.c`, `uac_stream.c`, `btsink/backend.c`)
- **Upstream**: Visualizer Tap / UI SFX (local & mix), or direct UAC/BT Sink capture buffers (exclusive external modes).
- **Downstream**:
  - `out_alsa.c` → ALSA `hw:0,0` (`S16_LE` / `S24_LE` / `S32_LE`, wired) or `bluealsa` PCM (`S16_LE`, Bluetooth A2DP Source).
  - `out_airplay.c` → `musicos-airplayd` (`S16_LE`, 352-frame `SOCK_SEQPACKET` packets @ 44.1 kHz → ALAC).
- **Channel DSP**: `audio_channel_process_s32()` / `_s16()` applies user **Mono Downmix** and **Channel Balance** (`-10..+10`) right before sink emission, so both settings work identically across every output route.

### Node 9: CXD3778GF Hardware 5-Band PEQ (`cxd3778gf_tone_apply.ko`, `daemon/eq/`)
- **Upstream**: ALSA `hw:0,0` PCM DMA stream.
- **Downstream**: CXD3778GF DAC Master Volume Table.
- **Activation**: Active on all routes that feed `hw:0,0` (**wired local playback**, **USB DAC**, **BT Sink**, and **Mix Mode**). Automatically inactive on **Bluetooth A2DP Source** and **AirPlay 2** (which do not traverse `hw:0,0`).
- **Clock Family Tracking**: `audio_notify_output_rate(spec.rate)` selects the **44.1 kHz family** (`44.1 / 88.2 / 176.4 kHz`) or **48 kHz family** (`48 / 96 / 192 kHz`) biquad coefficient table — automatically following DSP-upsampled output rates as well.

### Node 10: CXD3778GF DAC Master Volume & Headphone Amp (`out_alsa.c`)
- **Upstream**: CXD3778GF Hardware PEQ.
- **Downstream**: Physical **4.4 mm BTL** or **3.5 mm SE** headphone output (`4.4 mm` takes priority when both jacks are seated; independent normal/high gain memory).
- **Volume & Trim Formula**:
  - Raw DAC step = `clamp(user_volume + eq_comp_steps - loudness_steps, 0, 120)` (`0.5 dB/step`, backed by `ovt.bin`), with `Master` scaled to `0..100%` for mute/unmute alignment.
  - Positive `eq_comp_steps` compensates for PEQ digital preamp attenuation; negative `loudness_steps` applies hardware loudness normalization with zero PCM bit-depth loss.

---

## 3. Activation & Bypass Opportunity Matrix

| Processing Node | Wired Local (`hw:0,0`) | BT Source (A2DP TX) | AirPlay 2 Sender | USB DAC (Exclusive) | BT Sink (Exclusive) | Mix Mode (Local + Ext) | Calibration |
|---|---|---|---|---|---|---|---|
| **Decoder Resampler** | Bypassed | **Active** (codec rate) | **Active** (`44.1 kHz`) | N/A | N/A | Bypassed (local) | Bypassed |
| **Loudness Trim** | **HW DAC steps** | **SW Q20** (pre-DSP) | **SW Q20** (pre-DSP) | **SW Q20** (`-9 LUFS`) | **SW Q20** (`-9 LUFS`) | **SW Q20** (per source) | Bypassed |
| **External DSP (1x)** | **Active** | **Active** (if `bt` supported) | **Active** (if `airplay` supported) | Bypassed | Bypassed | Bypassed | Bypassed |
| **External DSP (2x/4x Upsample)** | **Active** (≤ 192 kHz) | Bypassed | Bypassed | Bypassed | Bypassed | Bypassed | Bypassed |
| **32-bit PCM Promotion** | **Active** (when DSP on) | No (`16-bit`) | No (`16-bit`) | Native UAC | No (`16-bit`) | Session bits | Native |
| **Visualizer Tap & UI SFX** | **Post-DSP** | **Post-DSP** | **Post-DSP** | Tap in UAC | Tap in Sink | **Post-Mix** | Tap active |
| **Channel Balance / Mono** | **Active** (`out_alsa`) | **Active** (`out_alsa`) | **Active** (`out_airplay`) | **Active** (`uac_stream`) | **Active** (`btsink`) | **Active** (`out_alsa`) | Bypassed |
| **HW 5-Band PEQ (Tone RAM)** | **Active** | Bypassed | Bypassed | **Active** | **Active** | **Active** | Bypassed |
| **HW DAC Volume Table** | **Active** | Bypassed (AVRCP) | Bypassed (AirPlay vol) | **Active** | **Active** (AVRCP sync) | **Active** | Raw step direct |

> For developing external DSP providers that plug into Node 5, see [Building a DSP Provider](custom-dsp.md).
