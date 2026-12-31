# Sound Effects & DSP

musicOS supports **external audio DSP providers** — sandboxed software audio effect engines that run outside `musicosd` and process playback PCM in real time. A built-in **Stereo Reverb** provider ships out of the box, and additional community or third-party providers can be installed without modifying the player daemon.

::: info Software DSP vs. Hardware 5-Band PEQ
Sound Effects / DSP is separate from the onboard **CXD3778GF 5-Band PEQ**:
- **Software DSP** processes stereo PCM before it reaches the output stage (supporting effects such as reverb, spatial processing, or integer upsampling).
- **Hardware PEQ** programs the CXD3778GF DAC's hardware biquad registers downstream on the 3.5 mm / 4.4 mm headphone outputs.

Both can be used independently or together on wired headphones.
:::

---

## Using Sound Effects on the Walkman

1. Open **`Settings → Sound → Sound Effects / DSP`**.
2. Toggle **Enable Sound Effects** on.
3. If multiple providers are installed, select the active **DSP Provider**.
4. Under **Effects & Parameters**, toggle individual effects on or off and adjust their controls (switches, sliders, or option pickers). Controls are generated automatically from the provider's schema.
5. Tap **Reset to Defaults** at the bottom of the page to restore the selected provider's factory parameters.

The master row displays live runtime status, including active sample rates (for example `Processing · 44.1 kHz · 0.0 ms`, or `44.1 -> 176.4 kHz` when an upsampling effect is active), idle state, or the exact bypass reason when an effect does not apply to the current stream.

<div class="shot-row">
  <figure>
    <img src="/images/settings-sound-dsp.png" alt="Sound settings with Sound Effects / DSP entry" />
    <figcaption><code>Settings → Sound</code>: DSP entry alongside High Gain and per-route Loudness Normalization.</figcaption>
  </figure>
  <figure>
    <img src="/images/settings-dsp.png" alt="Sound Effects / DSP settings page" />
    <figcaption><code>Settings → Sound → Sound Effects / DSP</code>: data-driven controls auto-generated from the Stereo Reverb schema.</figcaption>
  </figure>
</div>

::: tip Preserving Per-Effect Choices
Turning **Enable Sound Effects** off stops the DSP process completely and restores an unmodified playback path, while remembering which individual effects and parameter values you configured for the next time you turn it back on.
:::

---

## Controlling DSP from the Web Console

When the Web UI (`musicos-webd`) is enabled, open the **Settings** page in your browser to find the **Sound Effects / DSP** card:

- Toggle the master switch, switch providers, enable/disable individual effects, adjust sliders/switches/dropdowns, or reset defaults in real time.
- Changes made in the Web UI sync immediately to the Walkman screen (and vice versa) via `musicosd` events.

---

## Built-in Stereo Reverb Provider

musicOS ships with **`musicos-dsp-reverb`** (MIT-licensed Freeverb-style stereo room reverb) packaged in the system image (`/usr/bin/musicos-dsp-reverb` + `/etc/musicos/dsp.d/reverb.json`).

| Parameter | Type | Range / Options | Default | Description |
|---|---|---|---|---|
| **Preset** | Enum | `Room`, `Hall`, `Studio`, `Custom` | `Room` | Quick room character presets |
| **Room Size** | Float | `0.00` – `1.00` | `0.50` | Decay length / virtual room size |
| **Damping** | Float | `0.00` – `1.00` | `0.50` | High-frequency tail absorption |
| **Wet Mix** | Int | `0%` – `100%` | `25%` | Balance of reverberated signal |
| **Pre-Delay** | Int | `0` – `80 ms` | `12 ms` | Initial reflection delay |
| **Freeze** | Bool | `Off` / `On` | `Off` | Holds the current reverb tail indefinitely |

---

## Route Behavior & When DSP Is Bypassed

Not every playback route supports every DSP feature. Each provider declares which routes and sample rates each effect supports, and `musicosd` reports the exact bypass reason in the UI whenever an effect is not running:

| Playback Mode / Route | Software DSP Active? | Sample Rate & Bit Depth Behavior |
|---|---|---|
| **3.5 mm / 4.4 mm Headphones (`wired`)** | **Yes** | Supports 1x processing and integer upsampling (`2x` / `4x`, up to 192 kHz); promotes 16-bit wired output to 32-bit while active to avoid truncation noise |
| **Bluetooth Transmitter (`bt`, A2DP Source)** | **Yes** (if effect supports `bt`) | Runs at the negotiated A2DP codec rate (`1x` only; upsampling is disabled on Bluetooth). Effects marked wired-only show **Headphone jacks only** |
| **AirPlay 2 Sender (`airplay`)** | **Yes** (if effect supports `airplay`) | Runs at `44.1 kHz` (`1x` only; upsampling is disabled on AirPlay). Effects marked wired-only show **Headphone jacks only** |
| **USB DAC Mode** | Bypassed | Independent UAC capture path; DSP is not inserted in Phase 1 |
| **Bluetooth Receiver (A2DP Sink)** | Bypassed | Independent receiver path; DSP is not inserted in Phase 1 |
| **Dual-Source Mix Mode** | Bypassed (`Bypassed in mix mode`) | Keeps mixed multi-source timing and fader summing deterministic |
| **Volume Step Calibration** | Bypassed (`Bypassed during calibration`) | Ensures calibration tones measure the raw hardware DAC curve |

::: warning Bit-Perfect Playback Note
Enabling any software DSP effect modifies the PCM stream (and promotes 16-bit wired streams to 32-bit while active). If you want strictly unmodified bit-perfect output to the DAC, turn **Enable Sound Effects** off.
:::

---

## Safety & Third-Party Add-on Providers

- **Sandboxed execution**: Every DSP provider runs as a separate unprivileged user (`musicos-dsp`, UID/GID `3021`) with no network (`AF_INET`), ALSA, or `core.sock` access.
- **Automatic fallback**: If a provider crashes or misses its 50 ms real-time watchdog deadline, `musicosd` immediately retires that session and falls back to clean dry audio (or rate-preserving resampled audio for upsampling sessions) without stopping playback or crashing the player.
- **Installing external providers**: Additional add-on providers can be installed under `/opt3/musicOS/addons/dsp/<provider_id>/` with `manifest.env`, `provider.json`, and a non-world-writable executable inside the directory (see [Building a DSP Provider](../musicos/custom-dsp.md) for the exact layout).

Interested in writing your own DSP effect? See [Building a DSP Provider](../musicos/custom-dsp.md) and [Audio Pipeline & Routing](../musicos/audio-pipeline.md).
