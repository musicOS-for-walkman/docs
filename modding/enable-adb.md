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

## Method 1 — Built-in Diagnostic Mode (`diag` Menu, Recommended)

Stock Sony firmware includes a hidden diagnostic / test mode that boots directly with **Root ADB** active — no extra PC tools, `scsitool`, or custom firmware packages are required.

1. Boot the Walkman normally into the stock Sony OS.
2. Tap the **Menu** (toolbox) icon at the bottom-right → **Settings**, then scroll down to **Other** and open **Unit Information**.
3. On the **Unit Information** screen, slide the physical **HOLD** switch **ON**.
4. Press the side hardware buttons in exact order:
   - **`Vol+` × 5** → **`Vol-` × 5** → **`Prev` × 3** → **`Play/Pause` × 1** → **`Next` × 3**
5. Slide the **HOLD** switch **OFF**.
6. The Walkman automatically reboots into diagnostic / test mode with **Root ADB** enabled. Plug in USB and verify access with `adb devices` and `adb shell id`.

<div class="shot-row">
  <figure>
    <img src="/images/stock-diag-menu.png" alt="Stock bottom-right menu with Settings highlighted" />
    <figcaption>1. Tap the bottom-right toolbox menu and open <strong>Settings</strong>.</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-settings.png" alt="Stock Settings scrolled to Unit Information" />
    <figcaption>2. Scroll down to <strong>Other</strong> and tap <strong>Unit Information</strong>.</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-unit-info.png" alt="Stock Unit Information screen" />
    <figcaption>3. On <strong>Unit Information</strong>, switch <strong>HOLD ON</strong>, press the key combo, then switch <strong>HOLD OFF</strong>.</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-home.png" alt="Diagnosis APP home screen after reboot" />
    <figcaption>4. After rebooting, the <strong>Diagnosis APP</strong> screen appears with Root ADB active over USB.</figcaption>
  </figure>
</div>

::: tip Optional: Keep ADB Enabled in Normal Stock OS
Once you have a Root ADB shell inside diagnostic mode, you can run `backup.sh` immediately. If you also want ADB to remain available after rebooting back into normal stock OS, run `/system/vendor/sony/bin/AdbEnabler` (see Method 2 below).
:::

### Navigating the `diag` Menu (and Exiting Normally)

The diagnostic menu is controlled with the side hardware buttons:

- **`Vol+` / `Vol-`**: Move the highlight up / down through menu items.
- **`Play/Pause`**: Confirm / enter the selected item.
- **`Prev` / `Next`**: Change the value of the current option.
- **Toggle `HOLD` ON → OFF once**: Return to the parent menu.

For example, to exit `diag` mode and reboot normally back into stock OS:

1. Move the highlight to **`Reboot`** and press **`Play/Pause`** to confirm.
2. Select **`Reboot (normal)`** and confirm.
3. The screen displays **`[WAIT]`**.
4. Press **`Next`** to switch the selection to **`[OK]`**.
5. Press **`Play/Pause`** again to confirm — the Walkman will automatically reboot into normal stock OS.

## Method 2 — Built-in Persistent Toggle (`AdbEnabler`)

Sony includes two built-in toggle binaries on `/system`:

```bash
/system/vendor/sony/bin/AdbEnabler    # sets persist.sys.sony.icx.adb=1
/system/vendor/sony/bin/AdbDisabler   # sets persist.sys.sony.icx.adb=0
```

This property is persisted in `/data/property/persist.sys.sony.icx.adb`. It is **fully reversible** and requires neither editing `/system/build.prop` nor flashing a custom kernel. After rebooting, the device enumerates as `054c:0b8b` (ADB) while keeping stock UI, WDT, and services intact.

## Choosing a Path by Starting State

| Starting State | How to Get Root ADB |
|---|---|
| Custom firmware (e.g., Walkman One) or `userdebug` build | Usually already enabled; plug in and check `adb devices` |
| Clean stock firmware (e.g., WM1A 3.02 / ZX300A 2.02) | **Easiest**: enter the built-in **diagnostic mode (`diag`)** using the Unit Information + HOLD key combo above (no extra tools required). Alternatively, community ADB enabler packages (via `scsitool` / UPG or LLUSBDAC installer) set `persist.sys.sony.icx.adb=1`, or you can dump partitions directly via [Preloader mode](../backup-recovery/recovery.md#_2-preloader-mode-primary-unbrick-path) |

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
