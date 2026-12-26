# Enabling Root ADB

Having root ADB in the stock OS is the easiest way to run the online backup scripts (`backup.sh`).

## How Stock ADB Works

Both NW-ZX300A and NW-WM1A already ship `adbd` inside the stock `p8` ramdisk with:

```ini
ro.secure=0
ro.debuggable=1
persist.sys.usb.config=adb
```

Once enabled, `adb shell` drops straight into `uid=0 (root)` with SELinux disabled — no exploit is needed. You do not see ADB out of the box only because Sony's UI switches the USB gadget to Mass Storage (`054c:0bc0`) after boot.

## Enabling It

Sony includes two built-in toggle binaries on `/system`:

```bash
/system/vendor/sony/bin/AdbEnabler    # sets persist.sys.sony.icx.adb=1
/system/vendor/sony/bin/AdbDisabler   # sets persist.sys.sony.icx.adb=0
```

This property is persisted in `/data/property/persist.sys.sony.icx.adb`. It is **fully reversible** and requires neither editing `/system/build.prop` nor flashing a custom kernel. After rebooting, the device enumerates as `054c:0b8b` (ADB) while keeping stock UI, WDT, and services intact.

| Starting State | How to Get Root ADB |
|---|---|
| Custom firmware (e.g., Walkman One) or `userdebug` build | Usually already enabled; plug in and check `adb devices` |
| Clean stock firmware (e.g., WM1A 3.02 / ZX300A 2.02) | Community ADB enabler packages (via `scsitool` / UPG or LLUSBDAC installer) set the exact same `persist.sys.sony.icx.adb=1` property; alternatively, dump partitions directly via [Preloader mode](../backup-recovery/recovery.md#_2-preloader-mode-primary-unbrick-path) without enabling stock ADB |

## Verify Access

```bash
adb devices
adb shell id
adb shell getprop ro.product.model
```

Once `id` reports `uid=0(root)`, proceed to [Full Backup & Verification](../backup-recovery/backup.md).

## Stock ADB Caveats

If you run manual commands under stock Sony ADB (already handled for you inside `backup.sh` / `restore.sh`), watch out for these verified quirks:

- **`adb pull` truncates at 4 GiB**: the legacy sync protocol uses a 32-bit size field; never pull the entire `p29` (`/contents`) partition as a single file.
- **`adb exec-out` fails** with `error: closed`; `adb forward` tops out around ~125 KB/s.
- **Stock `dd` is toolbox `dd`**: it does not understand `bs=1M` (treats it as 1 byte) and fails past 2 GiB offsets. Use `busybox dd` for large offsets.
- **Missing GNU flags**: stock lacks `sha256sum`, and `rm` does not accept `-f` (use `busybox rm -f`).
