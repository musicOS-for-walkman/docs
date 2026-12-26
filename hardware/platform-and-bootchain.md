# SoC, Boot Chain & Devices

All figures on this page come from direct measurements on NW-ZX300A and NW-WM1A hardware.

## 1. Boot Chain

Both models share the same MediaTek + Sony boot sequence:

| Stage | Location | Details |
|---|---|---|
| **1. Preloader** | eMMC `boot0` (hardware boot area) | Starts with `EMMC_BOOT` header and `BRLYT` at offset 512; `boot1` is all zero |
| **2. LK (Little Kernel)** | User area `p7` (`uboot`) | 384 KiB; `LK` signature at offset 8 |
| **3. Kernel + initrd** | User area `p8` (`bootimg`) | 16 MiB; MTK header + Sony Linux 3.10.26 + ramdisk |
| **4. Stock rootfs** | User area `p19` (`android`) | 800 MiB ext4, mounted read-only as `/system` |

- The final 1 MiB of eMMC user space holds a secondary reserved region with a `PRELOADER` header.
- As long as stage 1 (`boot0`) is intact, failures in stages 2–4 are recoverable via Preloader mode; only corrupting stage 1 drops to SoC mask BROM.

---

## 2. NW-ZX300A vs. NW-WM1A Hardware Comparison

| Spec | NW-ZX300A | NW-WM1A |
|---|---|---|
| **Sony model string** | `NW-ZX300Series` | `NW-WM1Z/WM1A` |
| **Build product** | `BBDMP2_linux` / `BBDMP3_linux` | `BBDMP2_linux` |
| **SoC / CPU** | MediaTek **MT8590** (ARMv7 hard-float Cortex-A7, kernel `NR_CPUS=2`, up to 1300 MHz) | Same |
| **GPU** | ARM Mali-450 (EGL/GLES2 fbdev) | Same |
| **Kernel** | Sony Linux 3.10.26 (ATAGS, no Device Tree) | Same (different build host, matching ABI) |
| **RAM** | ~467 MB, no swap | ~468 MB, no swap |
| **eMMC capacity** | 16 GB (30,777,344 sectors) | 128 GB (244,277,248 sectors) |
| **`p1`–`p28` offsets** | `0x0 .. 0x92F80000` | **Identical** |
| **`p29` (`/contents`)** | 12.4 GiB vfat | 114.2 GiB vfat |
| **Runtime framebuffer** | **480×800** (`U:480x800p-0`, `virtual_size=480,2400`) | **480×854** (native 854×480 rotated, `U:480x854p-0`, `virtual_size=480,2592`) |
| **Touch raw range** | `event1`, `959×1599` | `event1` (`synaptics-icx`), `959×1707` |
| **Audio codec / DAC** | `sony-soc-card` + **CXD3778GF** (stock `ov_1290.tbl`) | **CXD3778GF** family (independent calibration & `ov_127x.tbl` / `tc_1280.tbl`) |
| **Wireless** | MT8590 CONSYS 2.4 GHz (BT 4.2 + 802.11 b/g/n shared antenna) | Same |

> Even though SoC, kernel ABI, `p1`–`p28` offsets, and `/system` driver paths match across both players, **audio volume/tone tables, battery discharge curves, and per-unit calibration partitions are device-specific** and must never be copied between models or units.
