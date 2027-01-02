# Sound Effects & DSP

musicOS supports **external audio DSP providers** — isolated, unprivileged software audio effect engines that run outside `musicosd` and process stereo playback PCM in real time. A built-in **Stereo Reverb** provider ships out of the box, and additional community or third-party providers can be installed without modifying the player daemon.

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

The master row displays live runtime status, including active sample rates (for example `Processing · 44.1 kHz · 0.0 ms`, or `44.1 -> 176.4 kHz` when a rate-changing provider is active), idle state, or the exact bypass reason when an effect does not apply to the current stream.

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
Turning **Enable Sound Effects** off stops the DSP provider process completely and removes the software DSP stage from playback, while remembering which individual effects and parameter values you configured for the next time you turn it back on.
:::

---

## Controlling DSP from the Web Console & MCP

When the Web UI (`musicos-webd`) is enabled, open the **Settings** page in your browser to find the **Sound Effects / DSP** card:

- Toggle the master switch, switch providers, enable/disable individual effects, adjust sliders/switches/dropdowns, toggle **Additional Audio Routes**, or reset defaults in real time.
- Changes made in the Web UI sync immediately to the Walkman screen (and vice versa) via `musicosd` events.
- MCP clients with `read` / `write` or `control` scopes can also inspect and configure DSP via `get_dsp` and `set_dsp`.
- Installing or uninstalling third-party DSP add-ons is **not** exposed over HTTP or MCP — it is strictly restricted to on-device confirmation.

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

## Route Behavior & Normal Bypass

Not every playback route supports every DSP feature. Each provider declares which routes and sample rates each effect supports, and `musicosd` reports the bypass reason in the UI whenever an effect is intentionally bypassed:

| Playback Mode / Route | Software DSP Active? | Sample Rate & Bit Depth Behavior |
|---|---|---|
| **3.5 mm / 4.4 mm Headphones (`wired`)** | **Yes** | Supports 1x processing and integer upsampling (`2x` / `4x`, up to 192 kHz); requests 32-bit ALSA output while active (falling back if the hardware/rate rejects 32-bit) |
| **Bluetooth Transmitter (`bt`, A2DP Source)** | **Yes** (if effect supports `bt`) | Runs at the negotiated A2DP codec rate (`1x` only; upsampling is disabled on Bluetooth). Effects marked wired-only show **Headphone jacks only** |
| **AirPlay 2 Sender (`airplay`)** | **Yes** (if effect supports `airplay`) | Runs at `44.1 kHz` (`1x` only; upsampling is disabled on AirPlay). Effects marked wired-only show **Headphone jacks only** |
| **USB DAC Mode (`usbdac`)** | **Opt-in** (default off) | Bypassed by default (`Headphone jacks only`). Enable **Exclusive USB DAC** under **Additional Audio Routes** to apply compatible `1x` same-rate effects on the exclusive UAC path |
| **Bluetooth Receiver (`btsink`, A2DP Sink)** | **Opt-in** (default off) | Bypassed by default (`Headphone jacks only`). Enable **Bluetooth Receiver** under **Additional Audio Routes** to apply compatible `1x` same-rate effects on the exclusive BT Sink path |
| **Dual-Source Mix Mode (`mix`)** | **Opt-in** (default off) | Bypassed by default (`Bypassed in mix mode`). Enable **Dual-Source Mix** under **Additional Audio Routes** to apply compatible `1x` same-rate effects to the mixed output |
| **Volume Step Calibration** | Bypassed (`Bypassed during calibration`) | Ensures calibration tones measure the raw hardware DAC curve |

---

## Bit-Perfect Playback & Signal Transparency

Disabling external DSP alone does **not** automatically guarantee bit-perfect playback. It helps to distinguish two different layers:

1. **Bit-perfect PCM delivery to the hardware audio path (`ALSA hw:0,0`)** — whether decoded audio samples reach the CXD3778GF DAC DMA unmodified in software.
2. **Unprocessed analog output after hardware controls** — whether the CXD3778GF hardware tone RAM (PEQ) and hardware master volume table alter the signal downstream inside the DAC.

Several software and hardware stages can modify either PCM or the final output:

- **Software DSP**: modifies stereo PCM samples (and may promote 16-bit wired output to 32-bit or apply integer upsampling).
- **Resampling**: Bluetooth A2DP Source and AirPlay 2 resample local tracks to the wireless link rate before output; Dual-Source Mix Mode resamples inputs to the fixed mix session rate.
- **Software volume & loudness normalization**: on exclusive wired output, loudness normalization is applied via the CXD3778GF hardware volume table (leaving PCM untouched), whereas on Bluetooth, AirPlay, Mix Mode, or desktop builds it attenuates PCM in software.
- **Channel balance & mono downmix**: non-center balance (`!= 0`) or mono downmix modifies PCM right before output packing.
- **UI sound effects**: click/scroll SFX are mixed into the PCM stream whenever a UI sound is triggered.
- **Dual-source mixing**: sums local and external streams in software.
- **Hardware PEQ & hardware volume**: operate inside the CXD3778GF DAC downstream of `hw:0,0`; they do not modify software PCM, but they do shape the final analog signal.

**Conditions for bit-perfect PCM delivery to `hw:0,0` (local playback):**
- Output over **3.5 mm / 4.4 mm wired headphones** (exclusive mode, **Mix Mode off**, **Calibration off**).
- **Enable Sound Effects (DSP)** turned **off**.
- **Channel Balance** set to **Center (`0`)** and **Mono Audio** turned **off**.
- No UI sound effect currently playing over the stream (or UI SFX muted/idle).
- Track sample rate and bit depth natively supported by `hw:0,0` (`44.1 / 48 / 88.2 / 96 / 176.4 / 192 kHz`, `16 / 24 / 32-bit`).

If you also want an **unprocessed hardware path**, restore the **5-Band PEQ** to stock/flat (with loudness normalization off if you want zero hardware trim offset).

---

## Installing & Uninstalling Third-Party DSP Add-ons

External DSP providers can be installed and removed directly on the Walkman without rebuilding the system image.

### Installing a Drop-in Package (USB or File Transfer)

1. Place the provider archive named **`dsp-<provider_id>.tar.gz`** (maximum **8 MiB**) into internal storage at `musicOS/addons/` over USB Mass Storage (on-device path: `/contents/musicOS/addons/dsp-<provider_id>.tar.gz`).
2. Safely eject USB (or finish transferring via SSH/ADB). `musicosd` checks `/contents/musicOS/addons/` using `lstat()` only and **never** decompresses or executes an unconfirmed archive automatically.
3. The Walkman wakes the screen and opens an on-device confirmation dialog showing the archive name, file size, and provider ID:
   - Tap **Install** to validate the archive (`manifest.env`, ABI/Buildroot compatibility, safe paths/symlinks, non-world-writable executable), install atomically into `/opt3/musicOS/addons/dsp/<provider_id>/`, and hot-reload providers immediately (no reboot required). The original archive is renamed to `dsp-<provider_id>.tar.gz.installed`.
   - Tap **Cancel & Delete** to delete the archive without reading or extracting it.
   - If validation fails, the archive is renamed to `dsp-<provider_id>.tar.gz.rejected` and the error reason is written to `dsp-<provider_id>.tar.gz.log`.

### Uninstalling a Third-Party Add-on

There are three ways to remove an installed third-party DSP add-on:

1. **Directly in Settings (Recommended)**: Open **`Settings → Sound → Sound Effects / DSP`**, select the installed third-party provider, scroll to the bottom, and tap **Uninstall Add-on**, then confirm in the dialog. Built-in system providers (in `/etc/musicos/dsp.d/`) do not show this button and cannot be deleted here.
2. **Drop-in Removal Flag**: Place an empty file named **`dsp-<provider_id>.remove`** into `musicOS/addons/` (`/contents/musicOS/addons/`). The Walkman prompts for confirmation; tapping **Uninstall** removes `/opt3/musicOS/addons/dsp/<provider_id>/`, deletes the `.remove` flag, and hot-reloads the provider list (falling back automatically if the removed provider was active).
3. **Clear All Add-ons**: In **`Settings → Advanced → /opt3 Storage`**, select **Add-ons** to wipe all installed add-ons at once.

::: info On-Device Confirmation Security Boundary
Both drop-in confirmation (`dsp.addon_decide`) and in-page removal (`dsp.addon_remove`) are restricted to on-device frontends (`primary` / `controller`). The Web UI and MCP tools cannot install or remove native DSP add-ons remotely.
:::

---

## Optional Community Add-on: DSEE HX & Vinyl Processor

musicOS itself ships **no** Sony proprietary software or audio libraries. If you want to use **DSEE HX** or **Vinyl Processor** on your Walkman, the separate unofficial community add-on **[sony-dsp-bridge](https://github.com/musicOS-for-walkman/sony-dsp-bridge)** wraps Sony's original DSP library that is already present on your player's stock partition and exposes it to musicOS through the standard external DSP provider protocol.

> **Disclaimer**: `sony-dsp-bridge` is an unofficial community project and is **not** made by, affiliated with, or endorsed by Sony. It contains no Sony binaries or tuning data and only works when the stock library is already on your player.

| Effect | Supported Input & Route | Output Rate | Modes |
|---|---|---|---|
| **DSEE HX** | `44.1 / 48 kHz`, wired headphone jacks (`3.5 mm / 4.4 mm`) | `176.4 / 192 kHz` (4x upsampling) | `Standard`, `Female Vocal`, `Male Vocal`, `Percussion`, `Strings` |
| **Vinyl Processor** | `44.1 – 192 kHz`, wired headphone jacks (`3.5 mm / 4.4 mm`) | Same rate (`1x`) | `Standard`, `Arm Resonance`, `Turntable`, `Surface Noise` |

- **Verified stock library builds**: `sony-dsp-bridge` only loads whitelisted stock firmware library builds (currently **NW-ZX300A 2.02** and **NW-WM1A / WM1Z 3.02**). On untested builds, the effects are reported as unavailable and playback passes through unchanged.
- **Installation**: build `dsp-stock-dsp.tar.gz` following the instructions in [musicOS-for-walkman/sony-dsp-bridge](https://github.com/musicOS-for-walkman/sony-dsp-bridge), copy it to `musicOS/addons/` on internal storage, confirm the on-device prompt, and select **Stock DSP Bridge (unofficial)** under `Settings → Sound → Sound Effects / DSP`.
- **Isolation & removal**: it runs as a regular unprivileged DSP provider process with automatic fallback on crash or timeout, and can be removed either via **Uninstall Add-on** in Settings or by dropping `musicOS/addons/dsp-stock-dsp.remove`.

---

## Process Isolation & Fault Recovery

- **Isolated, unprivileged processes**: Every DSP provider runs as a separate process under the unprivileged user **`musicos-dsp` (UID/GID `3021`)** with **zero supplementary groups** (no `AF_INET` network access, no `/dev/snd/*` ALSA access, no `/run/musicos/core.sock` access), `RLIMIT_NOFILE = 64`, sanitized environment variables, and registry checks rejecting symlinks or world-writable executables. These Linux permission boundaries reduce blast radius, but they are **not** a complete kernel security sandbox (stock Linux 3.10.26 lacks modern seccomp/namespace sandboxing).
- **Emergency fault recovery (distinct from normal bypass)**: If a running provider crashes or exceeds the **50 ms** hard watchdog deadline, `musicosd` immediately retires that shared-memory session (never reusing it) and falls back to dry passthrough (for `1x` streams) or rate-preserving `libswresample` upsampling (for `2x`/`4x` streams). Fault recovery prioritizes **continuous, safe playback without hanging or crashing**, rather than guaranteeing a completely inaudible transition.
- **Developer packaging format**: See [Building a DSP Provider](../musicos/custom-dsp.md) for the exact `dsp-<provider_id>.tar.gz` archive layout, `manifest.env` fields, and `provider.json` schema.

::: warning Third-Party Providers Are Native Executables
External DSP providers are compiled native ARM programs, **not** passive audio preset files. Only install providers from sources you trust.
:::

---

## Audio Processing FAQ

### Does musicOS resample music by default?
No. On exclusive 3.5 mm / 4.4 mm wired playback, `musicosd` opens `hw:0,0` at the track's native sample rate (`44.1 / 48 / 88.2 / 96 / 176.4 / 192 kHz`) with implicit ALSA resampling disabled. Resampling occurs only when required by the route or mode (Bluetooth A2DP codec rate, AirPlay `44.1 kHz`, Dual-Source Mix Mode, or an explicitly enabled upsampling DSP effect).

### How can I achieve bit-perfect playback?
Play over exclusive wired headphones (3.5 mm / 4.4 mm) with **Sound Effects / DSP** off, **Mix Mode** off, **Channel Balance** centered, **Mono Audio** off, and no UI sound effects playing. See [Bit-Perfect Playback & Signal Transparency](#bit-perfect-playback-signal-transparency) above.

### Can hardware PEQ and software DSP work together?
Yes, on 3.5 mm / 4.4 mm wired outputs. Software DSP runs first in `musicosd`, and the CXD3778GF hardware 5-band PEQ runs downstream inside the DAC (automatically switching its 44.1 kHz / 48 kHz coefficient family if a DSP effect upsamples the stream). On Bluetooth and AirPlay, hardware PEQ is bypassed while compatible 1x software DSP effects can still run.

### Does loudness normalization reduce audio precision?
On exclusive wired headphone playback, loudness trim is applied directly as hardware steps in the CXD3778GF DAC volume table (`0.5 dB/step`), so software PCM stays at full scale without bit-depth reduction. On Bluetooth, AirPlay, Mix Mode, or desktop builds (where no per-source hardware DAC table exists), loudness trim is applied as a Q20 software multiplier in 32-bit PCM before DSP/output.

### Why does a 16-bit source sometimes produce a 32-bit output stream?
When any software DSP effect is active on a wired output, `musicosd` promotes the ALSA output request from 16-bit to `S32_LE` (when supported by `hw:0,0`). DSP calculations such as reverb tails or filters generate fractional precision below the original 16-bit floor; outputting 32-bit avoids unnecessary 16-bit truncation noise.

### Why can enabling DSP make playback slightly quieter?
Effects that add energy (such as reverb summing reflections or filters boosting frequencies) declare negative **headroom** (for example, Stereo Reverb uses `-1.5 dB`) to prevent digital clipping on full-scale tracks. A slight level reduction is normal and intentional.

### Does upsampling improve sound quality?
Upsampling cannot recover information that was never recorded in the original file. Its practical effect depends on the specific reconstruction filter or algorithm implemented by a DSP provider and how it interacts with the downstream DAC; results are subjective and come with higher CPU usage.

### Does software DSP increase battery consumption?
Yes, to a degree proportional to the effect's CPU cost and output sample rate. Lightweight 1x effects such as the built-in Stereo Reverb use a small fraction of one Cortex-A7 core (~0.6 ms per 10 ms block at 44.1 kHz on NW-WM1A), whereas heavy multi-effect or 4x upsampling algorithms draw noticeably more CPU power.

### Why are some effects unavailable on certain output routes?
Each effect declares the routes and sample rates it supports. For example, an effect that relies on 4x upsampling to `176.4 / 192 kHz` cannot run on AirPlay (`44.1 kHz` fixed) or Bluetooth A2DP, so `musicosd` bypasses it on wireless routes and shows **Headphone jacks only**.

### Can I use Sony's original sound effects?
Public musicOS builds do **not** include Sony proprietary sound effects (such as DSEE HX or Vinyl Processor) or proprietary binaries, and musicOS is not affiliated with or endorsed by Sony. However, you can install the separate unofficial community add-on **[sony-dsp-bridge](https://github.com/musicOS-for-walkman/sony-dsp-bridge)**, which runs DSEE HX and Vinyl Processor by calling the stock library already on your player without bundling any proprietary code into musicOS. See [Optional Community Add-on: DSEE HX & Vinyl Processor](#optional-community-add-on-dsee-hx-vinyl-processor) above.
