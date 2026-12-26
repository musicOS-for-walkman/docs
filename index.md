# musicOS

An open-source Linux audio player OS for **Sony NW-ZX300A** and **NW-WM1A** Walkman players.

<figure class="hero-photo">
  <picture>
    <source srcset="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.webp" type="image/webp" />
    <img src="https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg" alt="Sony NW-WM1A (left) and NW-ZX300A (right) running musicOS" width="2560" height="1440" />
  </picture>
  <figcaption>Sony NW-WM1A (left) and NW-ZX300A (right) running musicOS.</figcaption>
</figure>

> Try it in your browser right now: <a href="/demo/" target="_blank" rel="external">Interactive WebAssembly Live Demo</a> · Ready to install? Start with [First Installation](guide/first-installation.md) or browse the sidebar for full documentation.

## Why musicOS

At first, I tried adding features directly on top of Sony's stock Walkman firmware. In practice, too many of the things I actually wanted were out of reach inside a closed userland — simultaneous dual-source audio mixing, a genuinely low-latency USB DAC mode, and letting AI tools inspect and organize my music library.

Instead of fighting Sony's proprietary stack forever, I kept Sony's stock Linux kernel and hardware audio drivers and built a clean player OS from scratch for my own daily use — defining playback, UI, and connectivity on my own terms.

## Screenshots

<div class="gallery-grid">
  <figure>
    <img src="/images/home-compact.png" alt="musicOS home screen and Now Playing" />
    <figcaption>Default touch UI</figcaption>
  </figure>
  <figure>
    <img src="/images/classic-main.png" alt="Hot-swappable Classic Click Wheel UI" />
    <figcaption>Classic Click Wheel UI</figcaption>
  </figure>
  <figure>
    <img src="/images/eq-pro.png" alt="Hardware 5-band parametric EQ" />
    <figcaption>Hardware 5-band PEQ</figcaption>
  </figure>
  <figure>
    <img src="/images/usbdac-streaming.png" alt="Low-latency USB DAC mode with live waveform" />
    <figcaption>USB DAC &amp; live scope</figcaption>
  </figure>
</div>

## What It Does

- **Non-invasive dual boot**: Keep Sony's stock Walkman firmware intact. Switch between musicOS A/B slots, stock Walkman OS, and standalone USB Mass Storage from the boot menu.
- **Native audio & mixing**: Gapless hi-res playback over 3.5 mm and 4.4 mm balanced outputs, hardware 5-band parametric EQ, loudness normalization, low-latency USB DAC, and simultaneous dual-source mixing.
- **Hot-swappable frontends**: A headless audio daemon (`musicosd`) drives interchangeable UIs — switch between the default touch shell, the Click Wheel UI, or your own custom frontend built on the MIT C SDK without interrupting playback.
- **Wireless & AI-ready control**: Bidirectional Bluetooth audio, Wi-Fi, SSH, AirPlay 2 streaming, plus a built-in Web UI, REST API, and native MCP server for managing playback and library metadata with AI agents.

## Status & Safety

::: warning Active development
musicOS is under heavy development. Expect bugs, unfinished edges, and breaking changes across IPC protocols, SDK APIs, Web/MCP endpoints, and configuration formats.
:::

::: danger Back up before flashing
Complete a [full device backup](backup-recovery/backup.md) before writing any partition. Device-unique partitions (`pro_info`, `nvram`, `nvp`, `seccfg`, `boot0`) cannot be restored from another unit.
:::

## Quick Links

- [First Installation](guide/first-installation.md) — linear walkthrough from stock Walkman to your first musicOS boot
- [Device & Feature Support](overview/device-support.md) — verified status on NW-ZX300A and NW-WM1A
- [Backup & Recovery](backup-recovery/backup.md) — full partition backup and unbricking paths
- [Architecture & Custom UI](musicos/architecture-ipc.md) — daemon/frontend split, protocol v2, and writing your own UI
