# Bluetooth Pairing

musicOS supports both **Bluetooth Transmit (A2DP Source)** to headphones/speakers and **Bluetooth Receive (A2DP Sink)** from a phone or computer.

## Pairing Headphones or Speakers (A2DP Source)

1. Put your headphones or speaker into pairing mode.
2. Open **`Bluetooth`** from the home screen (or `Settings → Bluetooth`) and switch Bluetooth **On**.
3. Tap **Scan for nearby devices** at the bottom of the screen.
4. Tap your device in the list to pair and connect. Once connected, the active card displays the negotiated codec and sample rate (e.g., `LDAC`, `AAC`, or `SBC`).

<div class="shot-row">
  <figure>
    <img src="/images/bt-connected.png" alt="Bluetooth settings showing connected headphones" />
    <figcaption>Bluetooth page showing active connection, negotiated codec, paired devices, and scan button.</figcaption>
  </figure>
</div>

## Codec & Power Options

Inside `Settings → Bluetooth`, you can tune:

- **A2DP Codec**: choose `Auto`, `LDAC`, `SBC`, plus any optional codecs enabled via a local addon (`aptX HD`, `aptX`, `AAC`). The `Auto` preference order follows active capabilities (up to `LDAC → aptX HD → aptX → AAC → SBC`). When using LDAC, select quality mode (`ABR` adaptive, `HQ` 990 kbps, `SQ` 660 kbps, or `MQ` 330 kbps). Codec changes hot-switch on an active link when supported by the headset.
- **Auto-Off Timer**: automatically powers off the Bluetooth adapter after a configurable idle timeout with no active connection.
- **Forgetting a device**: open the device entry and select Forget to clear its pairing record.

> Hardware 5-band PEQ operates on the Walkman's onboard DAC and is automatically bypassed while streaming over Bluetooth.

## Using Walkman as a Bluetooth Receiver (A2DP Sink)

1. Open `Settings → Bluetooth → Bluetooth Receiver` and enable Sink mode.
2. On your phone or PC, pair with and connect to the Walkman as an audio output device.
3. Audio streams through the Walkman's CXD3778GF DAC and headphone outputs. If local playback is also active, press a volume key to open the three-fader mixer and balance local vs. Bluetooth audio.

## Bluetooth Codecs & Optional Local Addons

### Built-in vs. Optional Codecs

To keep public musicOS images cleanly redistributable under open-source licensing and patent boundaries, codecs are split into a **built-in public base** and **optional local addons** that you can build yourself for personal use:

| Codec | A2DP Source (TX) | A2DP Sink (RX) | Availability |
|---|---|---|---|
| **SBC** | Built-in | Built-in | Included in public rootfs |
| **LDAC** | Built-in (AOSP Apache-2.0 encoder + ABR) | Optional (`--ldac-dec`) | TX built-in; RX via local addon |
| **AAC** | Optional (`--aac`) | Optional (`--aac`) | Local addon (FDK-AAC 2.0.3) |
| **aptX / aptX HD** | Optional (`--aptx`) | Optional (`--aptx`) | Local addon (`libfreeaptx` 0.2.2) |

> **Personal-use notice**: Prebuilt addons are intentionally not distributed in GitHub Releases. If you build an addon containing Fraunhofer FDK-AAC, keep it for personal use only and do not redistribute binaries linking FDK-AAC with GPL-covered libraries (including BlueZ `libbluetooth`).

### Building a Codec Addon Locally

The standalone script `scripts/build-codec-addon.sh` in the [musicOS repository](https://github.com/musicOS-for-walkman/musicOS) compiles only the selected codec libraries and BlueALSA 4.3.1 (~30 seconds) using the prebuilt GHCR Buildroot base container—no full rootfs build required.

**Option 1: Fast Docker build (recommended)**

```sh
git clone https://github.com/musicOS-for-walkman/musicOS.git
cd musicOS

# Pick any combination of --aac, --ldac-dec, and --aptx
./scripts/build-codec-addon.sh --aac --ldac-dec --aptx --out ./bluealsa.tar.gz
```

**Option 2: Reuse a local Buildroot output tree (no Docker)**

```sh
./scripts/build-codec-addon.sh --aac --ldac-dec --aptx \
  --local-out out/musicos-wm1a --dl-dir build/dl --out ./bluealsa.tar.gz
```

The resulting archive (`bluealsa.tar.gz`, ~1 MB) is architecture-compatible with both **NW-ZX300A** and **NW-WM1A** running the same `BUILDROOT_VERSION`.

### Installing the Addon

#### Method A: Internal Storage / USB Drop-In (No SSH required)

1. Connect the Walkman over USB and switch to **USB Mass Storage** (`Settings → USB Mode → USB Mass Storage`).
2. On the internal storage drive (`/contents`), create `musicOS/addons/` if it does not exist and copy the built archive there as:
   ```text
   musicOS/addons/bluealsa.tar.gz
   ```
3. Safely eject the USB drive and exit USB Mass Storage (or boot the Walkman if copied from boot-menu UMS).
4. For security, drop-in files are **never** silently installed on boot. Once the player detects `musicOS/addons/bluealsa.tar.gz`, a confirmation dialog pops up on the main screen asking whether to **Install** or **Cancel & Delete**:
   - Choosing **Install** runs `S41bluealsa apply-install`, which validates archive safety (≤ 8 MiB, no symlinks or path traversal) and `BUILDROOT_VERSION` ABI compatibility, atomically installs it into `/opt3/musicOS/addons/bluealsa/`, renames the file to `bluealsa.tar.gz.installed`, and restarts `bluealsa` immediately (no reboot required). If validation fails, the file is renamed to `bluealsa.tar.gz.rejected` with the reason written to `bluealsa.tar.gz.log`.
   - Choosing **Cancel & Delete** aborts without installing and deletes `bluealsa.tar.gz`.

<div class="shot-row">
  <figure>
    <img src="/images/bt-addon-install.png" alt="On-device confirmation modal for installing bluealsa.tar.gz" />
    <figcaption>Install confirmation modal shown when <code>musicOS/addons/bluealsa.tar.gz</code> is detected.</figcaption>
  </figure>
  <figure>
    <img src="/images/bt-addon-remove.png" alt="On-device confirmation modal for removing the Bluetooth codec addon" />
    <figcaption>Uninstall confirmation modal shown when <code>musicOS/addons/bluealsa.remove</code> is detected.</figcaption>
  </figure>
</div>

#### Method B: Direct SSH Install (Immediate, no reboot)

```sh
ssh root@<walkman-ip> \
  'mkdir -p /opt3/musicOS/addons/bluealsa && gzip -dc | tar -xof - -C /opt3/musicOS/addons/bluealsa && /etc/init.d/S41bluealsa restart' \
  < ./bluealsa.tar.gz
```

### Verifying Status, OTA Persistence & Uninstalling

- **Verify on device**: open **`Settings → About → Bluetooth Codecs`**. It displays `Built-in`, `Addon` (along with the active codec list), or `Fallback`. Opening `Settings → Bluetooth → A2DP Codec` will immediately reflect the newly enabled codecs.
- **Survives A/B OTA updates**: addons live on `/opt3/musicOS/addons/bluealsa/` outside the read-only A/B rootfs slots, so normal rootfs upgrades keep them active automatically. If a future update bumps Buildroot's ABI version or an addon fails to start, `S41bluealsa` automatically falls back to built-in `bluealsa` (`SBC` + `LDAC` TX) so Bluetooth never breaks—just rebuild the addon against the new base image.
- **Uninstall**:
  - Without SSH: create an empty file `musicOS/addons/bluealsa.remove` on internal storage; after exiting USB Mass Storage (or booting), confirm **Uninstall** on the on-device confirmation dialog (or tap **Cancel & Delete** to remove the flag without uninstalling).
  - Over SSH: `rm -rf /opt3/musicOS/addons/bluealsa && /etc/init.d/S41bluealsa restart`.
