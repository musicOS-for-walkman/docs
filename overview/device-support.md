# Device & Feature Support Matrix

Status legend:
- **Working**: verified end-to-end on real hardware
- **Partial**: core path works with known caveats or open follow-ups
- **WIP**: architecture or code partially landed, pending full verification
- **Unsupported**: not implemented or out of scope for now

## Target Devices

| Device | SoC / Panel | Internal Storage (`p29`) | Tier |
|---|---|---|---|
| **Sony NW-ZX300A** | MT8590 / 480×800 | 16 GB (12.4 GiB usable) | **Primary target** |
| **Sony NW-WM1A** | MT8590 / 480×854 | 128 GB (114.2 GiB usable) | **Secondary target (A/B deployed)** |

::: warning Other MT8590 Walkman models
NW-WM1Z, NW-A45, and NW-A55 share the MT8590 family but have not been ported or tested. Do not flash ZX300A / WM1A images onto them.
:::

## Subsystem Matrix

| Area | Feature | NW-ZX300A | NW-WM1A | Notes |
|---|---|---|---|---|
| **Boot** | `bootui` menu & A/B slot switching | Working | Working | Native 480×800 / 480×854 layouts |
| **Boot** | `bootui` standalone UMS mode | Working | Working | Exports `p29`, full eMMC, or SD card |
| **Boot** | Chainloading stock Sony OS | Partial | Partial | Stock 2.02 base has an open `appmgrservice` reboot issue |
| **Display** | Mali-450 GLES2 60 fps compositor | Working | Working | Per-page GPU switches (home, browser, panel, FFT) |
| **Input** | Touchscreen, side keys & HOLD | Working | Working | Capability-based evdev probing; optional `touch60` module |
| **Frontend** | Default LVGL shell (`musicos-shell`) | Working | Working | Full settings, light/dark themes, stock font chain |
| **Frontend** | Classic shell (`musicos-ui-classic`) | Working | Working | GLES2 3D Cover Flow; hot-swaps with default shell without dropping audio |
| **Audio** | Native PCM (44.1–192 kHz, 16/24/32-bit) | Working | Working | Same-spec gapless, zero implicit resampling |
| **Audio** | 3.5 mm SE / 4.4 mm BTL detect & gain | Working | Working | Auto-pause on unplug, per-route loudness & volume |
| **Audio** | Hardware 5-band PEQ (CXD3778GF) | Working | Working | Per-headphone profiles, hardware volume auto-preamp |
| **Audio** | Native DSD / DoP output | Unsupported | Unsupported | `hw:0,3` path reserved; not exposed in library yet |
| **Ext Audio** | USB DAC (UAC2 PCM, 10–160 ms) | Working | Working | Mixes with local playback or bridges out to Bluetooth |
| **Ext Audio** | Bluetooth TX / RX (SBC / AAC / LDAC) | Working | Working | BlueZ 5.79 + BlueALSA 4.3.1 using stock `BT_Addr` |
| **Network** | 2.4 GHz CONSYS Wi-Fi (WPA/WPA2-PSK) | Working | Working | Three out-of-tree modules; no WPA3-only or 802.1X Enterprise |
| **Network** | Dropbear wireless SSH (pubkey only) | Working | Working | Password auth disabled; off by default |
| **Network** | Web UI + REST API + MCP (`musicos-webd`) | Working | Working | Avahi mDNS discovery, pairing auth, LAN & Tunnel modes |
| **Network** | AirPlay 2 Sender (to HomePod, etc.) | Working | Working | Pure C `musicos-airplayd`, 44.1 kHz ALAC streaming |
| **Network** | AirPlay 2 Receiver | WIP | WIP | Planned second phase |
| **Storage** | Internal storage + microSD (exFAT) | Working | Working | Dual writable LUNs in runtime UMS |
| **Power** | Screen-off power cut, CPU scaling & dual battery cutoffs | Working | Working | `musicosd` (3%) + independent `musicos-battd` (1%) |
| **Power** | `autosleep=mem` deep suspend | Partial | Partial | Implemented; disabled by default due to intermittent Mali `eglTerminate` hangs |
