# Walkman Linux / musicOS Documentation

Hardware notes, backup and recovery procedures, dual-boot tooling, and open-source OS documentation for Sony MT8590-based Walkman players (**NW-ZX300A** and **NW-WM1A**).

<figure class="hero-photo">
  <picture>
    <source srcset="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.webp" type="image/webp" />
    <img src="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg" alt="Sony NW-WM1A (left) and NW-ZX300A (right) running musicOS" width="2560" height="1440" />
  </picture>
  <figcaption>Sony NW-WM1A (left) and NW-ZX300A (right) running musicOS.</figcaption>
</figure>

> Want to try the UI first? Launch the <a href="/demo/" target="_blank" rel="external">Interactive WebAssembly Live Demo</a> directly in your browser.

::: warning Heavy development
musicOS is under active, heavy development. Expect bugs, unfinished features, and frequent breaking changes across IPC/RPC protocols, SDK APIs, Web/MCP endpoints, and configuration layouts.
:::

::: danger Back up first
Complete a [full device backup](backup-recovery/backup.md) before flashing any partition. `pro_info`, `nvram`, `nvp`, `seccfg`, and `boot0` are unique to each unit and must never be restored across devices.
:::

## Sections

### 1. Overview & Support
- [Project Overview & Architecture](overview/index.md) — what musicOS is, what it is not, and how the four layers fit together
- [Device & Feature Support Matrix](overview/device-support.md) — verified subsystem status across NW-ZX300A and NW-WM1A
- [FAQ & Licensing](overview/faq.md) — common misconceptions, risk boundaries, and component licenses

### 2. User Guide
- [First Installation](guide/first-installation.md) — end-to-end linear walkthrough from stock Walkman to first musicOS boot
- [Music Library & Playback](guide/music-library-playback.md) — adding music, home controls, hardware 5-band PEQ, and Classic UI
- [Bluetooth Pairing](guide/bluetooth-pairing.md) — headphones/speakers (TX), codec & LDAC tuning, and receiver mode (RX)
- [Wi-Fi & SSH](guide/wifi-ssh.md) — 2.4 GHz Wi-Fi setup and public-key Dropbear SSH
- [AirPlay](guide/airplay.md) — streaming local audio to HomePod and AirPlay 2 speakers
- [USB DAC & UMS](guide/usb-dac-ums.md) — UAC2 headphone DAC mode, runtime UMS, and standalone `bootui` UMS
- [Web UI & MCP](guide/web-ui-mcp.md) — browser pairing, LAN vs. SSH tunnel access, and agent Bearer tokens
- [Power & Battery](guide/power-battery.md) — screen-off blind controls, idle shutdown, and dual battery cutoffs
- [Troubleshooting](guide/troubleshooting.md) — common boot, USB, Wi-Fi, and AirPlay fixes plus log collection

### 3. Modding & Preparation
- [Host Setup & Tools](modding/host-setup.md) — ADB, MediaTek flash tools, and Linux udev rules
- [Enabling Root ADB](modding/enable-adb.md) — stock ADB behavior, `AdbEnabler`, and shell caveats
- [Stock Firmware & UPG Channel](modding/stock-firmware.md) — Sony UPG updates, StockRevert ordering, and `scsitool`

### 4. Backup & Recovery
- [Full Backup & Verification](backup-recovery/backup.md) — dumping partitions, preserving EBR gaps, and verifying images
- [Recovery & Unbricking](backup-recovery/recovery.md) — ADB, Preloader, BROM, and UPG recovery paths

### 5. Bootloader & Dual Boot
- [p8 Initramfs Boot Layer](bootloader/index.md) — dual-boot design, WDT rescue guard, and building/flashing `p8`
- [bootui Menu & UMS Mode](bootloader/bootui.md) — slot selection, boot logs, and standalone USB Mass Storage

### 6. musicOS
- [Building, Flashing & Rollback](musicos/install.md) — Buildroot A/B rootfs builds, safe slot updates, and fast rollback
- [Playback, Frontends & Audio](musicos/playback-audio.md) — LVGL/Classic hot-swap frontends, native PCM output, hardware 5-band PEQ, and dual-source mixing
- [Connectivity & Network Services](musicos/connectivity.md) — USB DAC/UMS, Bluetooth TX/RX, CONSYS Wi-Fi, SSH, WebUI/MCP, and AirPlay 2
- [Power Management & Storage](musicos/power-storage.md) — display/CPU scaling, suspend caveats, battery cutoffs, and `p27`/`p29`/SD layout
- [System Architecture & IPC](musicos/architecture-ipc.md) — process diagram, library layering, NDJSON protocol v2, and SHM data plane
- [Building a Custom UI](musicos/custom-ui.md) — SDK/platform integration, mandatory hardware contracts, and hot-swap registration

### 7. Hardware Reference
- [SoC, Boot Chain & Devices](hardware/platform-and-bootchain.md) — MT8590 boot chain and NW-ZX300A vs. NW-WM1A hardware comparison
- [Partitions, EBR Gaps & Boot Logo](hardware/partitions.md) — full 29-partition map, hidden EBR regions, and the `logo` container format
- [Subsystems & Kernel Constraints](hardware/subsystems.md) — CXD3778GF audio, DSEE findings, display/input, CONSYS, and Linux 3.10.26 limits
