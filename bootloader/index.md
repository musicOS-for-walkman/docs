# p8 Initramfs Boot Layer

musicOS adds dual-boot and rescue capabilities by replacing only the ramdisk inside `p8` (`bootimg`, 16 MiB). **It keeps Sony's stock Linux 3.10.26 kernel and never modifies `boot0`, `p7`, `p19`, or `p28`.**

## How It Works

1. **Minimal PID 1 selector**: stock `/init` is renamed to `/init.real` (with `/sbin/ueventd` kept pointing at `/init.real`). A lightweight shell `/init` and `/boot.sh` run first.
2. **Runtime loading of stock drivers & Mali**: the initramfs image contains **zero proprietary binaries**. At boot it mounts `p19` (`/system`) read-only and loads:
   - `/system/lib/modules/lcd.ko`
   - `/system/lib/modules/wm_key.ko eint_num_key_wake=6`
   - `/system/lib/libEGL.so` / `libGLESv2.so` → `libMali_linux.so`
3. **Anti-bootloop WDT rescue**: before `switch_root` into musicOS, the selector writes a one-shot flag `/contents/musicOS/boot.once=sony`. If the rootfs hangs early and triggers a hardware watchdog reset, the next boot hands control straight to stock Sony OS. `S00musicos` clears `boot.once` only after disabling the watchdog via `/proc/wdk`.
4. **Fail-safe fallback**: if slot images are missing, fail to mount, or lack `/sbin/init`, the selector cleans up mounts and runs `exec /init.real` rather than reboot-looping.

## Slot Resolution Order

When booting musicOS, `/boot.sh` reads `/contents/musicOS/boot.default` (`a` / `b` / `sony`):

1. Tries the default slot first, falls back to the alternate slot (`rootfs-a.ext4` / `rootfs-b.ext4`), then legacy `rootfs.ext4`.
2. For each slot, checks **`p27` (`/opt3/musicOS/`)** first and falls back to `/contents/musicOS/`.
3. Mounts the selected rootfs read-only via loop, bind-mounts `p27` read-write onto `/opt3` inside the new root, and runs `switch_root /newroot /sbin/init`.

::: warning Known stock chainload caveat
On a clean Sony 2.02 base, chainloading `/init.real` via `boot.once=sony` currently hits an open `appmgrservice` reboot issue after ~16 seconds (tracked in `docs/sony-selector.md` in the code repo). If you want to return to clean stock OS for daily use, flash back your backed-up `parts/bootimg.img`.
:::

## Building the `p8` Image

Host dependencies: `cpio`, `gzip`, `python3`, `make`, `zig`. Link-time EGL/GLES stubs are generated automatically by `scripts/gen-egl-stub.sh`.

### NW-ZX300A (480×800)

```bash
cd musicOS

# Extract stock p8 kernel and base ramdisk from a live device or backup
./scripts/fetch-device-assets.sh --p8 /path/to/backup/parts/bootimg.img
. .tmp/device-assets/env.sh

# Build p8 boot image
./initramfs/build.sh
```

Output: `initramfs/out/boot-initramfs-16m.img`.

### NW-WM1A (480×854)

WM1A shares the exact same partition offsets, but must be packed with WM1A's own stock `p8` and `PANEL_H=854`:

```bash
cd musicOS
STOCK_BOOT=/path/to/wm1a-p8-stock.img BASE_ROOT=/path/to/wm1a-rd-stock \
  ./scripts/build-initramfs-wm1a.sh
```

Output: `initramfs/out/wm1a/boot-initramfs-wm1a-16m.img`.

## Flashing & Rollback

Write only `p8` (`0x2180000`, length `0x1000000`) via [Preloader mode](../backup-recovery/recovery.md#2-preloader-mode-primary-unbrick-path):

```bash
# Flash musicOS p8 (substitute the wm1a output path for WM1A)
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F musicOS/initramfs/out/boot-initramfs-16m.img

# Revert to stock p8 at any time
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F <backup-dir>/parts/bootimg.img
```

> Routine musicOS updates do **not** require reflashing `p8`; reflash `p8` only when `initramfs` scripts or `bootui` itself change.
