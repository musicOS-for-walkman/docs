# Online `p8` Boot Image Patcher

Patch your Sony Walkman **NW-ZX300A** or **NW-WM1A** stock `p8` backup (`bootimg.img`) into a musicOS dual-boot `bootui` image directly in your browser — without installing `zig`, `cpio`, or Python.

::: tip Privacy & Security Guarantee: Runs 100% Locally in Your Browser
**This tool NEVER uploads your disk image (`p8` / `bootimg.img`) to any server.**
- Only the tiny open-source musicOS overlay (`init`, `boot.sh`, `bootui`, `bootshow`, ~65 KiB gzipped — zero proprietary Sony binaries) is fetched from this static site and verified against its SHA-256 manifest.
- All Android/MTK header parsing, `newc` CPIO ramdisk patching, gzip recompression, and 16 MiB image assembly execute strictly inside your browser's local memory using standard Web Streams (`DecompressionStream` / `CompressionStream`) and Web Crypto (`crypto.subtle`).
- You can disconnect from the internet after the page loads and check your browser's DevTools **Network** tab to confirm zero upload requests.
:::

<P8Patcher lang="en" />

---

## What This Patcher Modifies

The browser script performs the exact same deterministic operations as [`initramfs/build.sh`](https://github.com/musicOS-for-walkman/musicOS/blob/main/initramfs/build.sh) and [`initramfs/mkboot.py`](https://github.com/musicOS-for-walkman/musicOS/blob/main/initramfs/mkboot.py):

1. Preserves your stock Sony kernel (`ANDROID!` header + kernel payload) and the 512-byte **MTK `ROOTFS` header gap** verbatim.
2. Resolves SVR4 `newc` CPIO hardlink groups (e.g. `/init` ↔ `/sbin/ueventd`), renames stock `/init` to `/init.real` (`0700`, kept intact if re-patching an existing musicOS `p8`), and replaces `/sbin/ueventd` with a symlink `-> /init.real`.
3. Strips any legacy embedded blobs (`lcd.ko`, `wm_key.ko`, `libMali_linux.so`) — modern musicOS loads them from `/system` (`p19`) at boot.
4. Inserts the SHA-256-verified open-source musicOS overlay files (`/init`, `/boot.sh`, `/bootui`, `/bootshow`) for your chosen panel resolution (`480×800` for ZX300A, `480×854` for WM1A).
5. Repacks the `newc` CPIO + gzip ramdisk, updates the MTK `ROOTFS` and Android header sizes, validates the 16 MiB partition limit, and pads the download to exact `16,777,216` bytes (`boot-initramfs-*-16m.img`).

::: danger Always Back Up First
Never flash `p8` without first completing a verified full backup (`verify.sh` = `0 problem(s)`) and a Preloader readback drill. See [First Installation](../guide/first-installation.md) and [Full Backup & Verification](../backup-recovery/backup.md).
:::
