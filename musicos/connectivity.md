# Connectivity & Network Services

## 1. USB Modes (DAC / Mass Storage / ADB)

Because Sony's Linux 3.10 kernel uses legacy `android_usb`, USB modes are **mutually exclusive** (`Settings → USB Mode`):

| Mode | Kernel Function | Behavior |
|---|---|---|
| **ADB (default)** | `adb` | Debugging and slot updates; USB-only, no unauthenticated TCP port |
| **USB DAC** | `audio_func` | UAC2 PCM DAC with 10–160 ms configurable latency; can auto-bridge audio out to a connected Bluetooth headset |
| **USB Mass Storage (MSC)** | `mass_storage,adb` | LUN0 exports external SD card (writable); LUN1 exports internal `p29` (unmounts `/contents` for writable export, falling back to read-only if busy). Keeps ADB active and uses a 15-second heartbeat guard to remount cleanly on disconnect or crash |

---

## 2. Bluetooth TX / RX (BlueZ + BlueALSA)

`S34wmt` (shared CONSYS base) and `S35bt` (modular `bluetooth.ko` + GPL `hci_stp.ko`) expose a standard Linux `hci0` running **BlueZ 5.79 + BlueALSA 4.3.1**:

- **Bidirectional**: supports both **A2DP Source** (streaming to headphones/speakers) and **A2DP Sink** (receiving audio from a phone through the Walkman amp).
- **Codecs**: public base images ship **SBC** (TX/RX) and upstream AOSP **LDAC encoder + ABR** (TX, with L2CAP MTU 895 patch); optional **AAC**, **LDAC RX decoder**, and **aptX / aptX HD** can be added via OTA-persistent local addons in `/opt3/musicOS/addons/bluealsa/` (see [Bluetooth Pairing & Optional Codecs](/guide/bluetooth-pairing#bluetooth-codecs-optional-local-addons)).
- **Real BD_ADDR**: reads stock `p28/BT_Addr` via `ro,noload` at boot so the hardware Bluetooth MAC matches stock without writing to `p28`.

---

## 3. Onboard CONSYS 2.4 GHz Wi-Fi & Wireless SSH

Both ZX300A and WM1A enable the built-in 2.4 GHz 802.11 b/g/n radio via three ABI-safe out-of-tree modules (`cfg80211.ko`, `mtk_wmt_wifi_soc.ko`, `wlan_mt.ko`):

- **Off by default**: modules preload at boot with radio power off; toggle in Settings. Turning Wi-Fi off or suspending (unless "Keep Wi-Fi awake" is enabled) powers down `/dev/wmtWifi`.
- **Stable MAC**: derives a deterministic locally administered MAC from read-only `BT_Addr` so router DHCP leases stay stable across reboots.
- **Security**: supports **Open** and **WPA/WPA2-PSK** (including WPA2/WPA3 transition mode). Pure WPA3-SAE and 802.1X Enterprise are not supported.
- **Measured throughput**: ~**13 Mbps (~1.6 MB/s)** downlink (writing to device) and ~**27 Mbps** uplink — comfortable for incremental sync and control; use UMS for initial bulk library loads.
- **Dropbear wireless SSH**: off by default; enforces **public-key authentication only** (passwords disabled), storing `authorized_keys` and host keys under `/opt3/musicOS/data/ssh/`.

---

## 4. Web UI, REST API & MCP (`musicos-webd`)

An unprivileged Rust daemon `musicos-webd` (running as `musicos-web` with `gid=3003`) serves a React management UI, library/PEQ/settings REST API, and a stateless `/mcp` endpoint.

### Three Modes
- **`Off` (default)**: daemon stopped.
- **`LAN` (trusted LAN)**: listens on `wlan0:8080` and advertises `_walkman._tcp` via Avahi (`walkman-<id>.local`, IPv4, and QR code).
- **`Tunnel` (loopback only)**: binds `127.0.0.1:8080` without mDNS advertising, designed for untrusted Wi-Fi over SSH port forwarding (`ssh -L 8080:127.0.0.1:8080`).

### Authentication Boundaries
- **Authenticated by default**: aside from minimal `/api/v1/status` and pairing endpoints, every read/write API and `/mcp` requires valid credentials.
- **Browser vs. Agent scopes**: browsers pair via an on-device 8-digit code / QR (`HttpOnly` + `SameSite=Strict` cookie + CSRF header); scripts and AI agents use scoped Bearer tokens (`wmk_...`) that require on-screen approval in High Security mode and can never hold `manage` scope.
- **Plain HTTP**: use `LAN` mode only on trusted private networks and switch to `Tunnel` over SSH on untrusted networks.

---

## 5. AirPlay 2 Audio (`musicos-airplayd`)

- **Sender (working)**: standalone pure-C daemon `musicos-airplayd` supervised on demand by `musicosd`. Discovers receivers via mDNS (verified against HomePod) and streams encrypted 44.1 kHz ALAC from the local library; exits cleanly when stopped to release resources and wake locks.
- **Receiver**: not yet supported. AirPlay video and screen mirroring are out of scope.
