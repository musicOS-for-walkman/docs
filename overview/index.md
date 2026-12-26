# Project Overview & Architecture

## First: It Is Not Android

The NW-ZX300A and NW-WM1A run **Sony Linux (`BBDMP2_linux`)**, not Android:

- There is no `zygote`, no `system_server`, no `/system/framework`, and no APK runtime.
- The stock OS runs Sony's own daemon suite (`hagodaemon`, `SoundServiceFw`, `MediaStoreService`, etc.), borrowing only a few Android userland utilities (`init` properties, toolbox, `adbd`).
- There is **no fastboot, no Android recovery, and no `adb sideload`**. Low-level flashing goes either through block devices from a running shell or through MediaTek's Preloader / BROM protocol.

## What musicOS Is

musicOS is a standalone open-source Linux userland for MT8590 Walkman players, not a skin over Sony's UI:

- **Reuses Sony's GPL kernel and stock runtime assets**: keeps Sony's Linux 3.10.26 kernel, original partition table, and stock `/system` drivers and Mali EGL libraries loaded read-only at runtime. No bare-metal BSP rewrite.
- **Replaces the entire userland**: swaps `hagodaemon` and `SoundServiceFw` for a minimal Buildroot + glibc Linux system running a native C audio/control daemon (`musicosd`) and hot-swappable frontends.
- **Non-invasive dual boot**: modifies only `p8` (`bootimg`) and stores images/state on `p27` (`option3`). `boot0` (Preloader), `p7` (LK), `p19` (stock `/system`), and `p28` (stock `/data`) remain untouched.

## Four-Layer Layout

```text
boot0 (Preloader) → p7 (LK)                        [proprietary, untouched]
  └─ p8: Sony 3.10.26 kernel + musicOS initramfs    [bootui menu / WDT rescue / standalone UMS]
       ├─ Sony    → exec stock /init.real directly
       └─ musicOS → switch_root to read-only A/B rootfs on p27
                      ├─ Init services (S00..S96: NVP / DAC / CONSYS BT+Wi-Fi / EQ / battd / Avahi)
                      ├─ Daemons: musicosd (audio/library/power/RPC), musicos-airplayd, musicos-webd
                      └─ Frontends: musicos-shell (LVGL) / musicos-ui-classic (gapless hot-swap)
```

Layers stay decoupled: updating userland only replaces one `.ext4` slot image on `p27` without touching `p8`; extra hardware features are shipped as out-of-tree `.ko` modules without rebuilding the stock kernel.

## Non-Goals

- **No reimplementation of Sony's proprietary effects (DSEE HX / AI, Clear Phase, Vinylizer)**: all of these are closed-source CPU software DSP tied to Sony's service framework (details in [Subsystems](../hardware/subsystems.md#dsee-and-stock-audio-effects)). musicOS focuses on clean ALSA output and CXD3778GF's hardware 5-band tone RAM.
- **No blob-free crusade**: Preloader/LK, Mali userland, and radio/audio firmware stay on the device's stock partitions and are read at runtime rather than redistributed in Git.
- **No official prebuilt flash bundles**: everything builds from source, while proprietary assets are extracted from the owner's own device.
