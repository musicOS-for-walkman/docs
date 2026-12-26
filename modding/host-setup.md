# Host Setup & Tools

Prepare your host tools before dumping or flashing partitions. Examples below assume Linux (Arch / Debian / Ubuntu).

## 1. Required Tools

| Tool | Purpose | Source |
|---|---|---|
| `adb` (`android-tools`) | Online backup, slot flashing, and log collection | Distro package manager |
| `python3` | Backup verification, `firmware_area.img` assembly, initramfs packing | Preinstalled |
| `flash_tool` + `DA.bin` | **Primary low-level tool**: raw read/write in Preloader mode | [mediatek_flash_tool](https://github.com/unknown321/mediatek_flash_tool) (`DA.bin` from [wbrt](https://github.com/unknown321/wbrt)) |
| `mtkclient` (**v1.63 only**) | Alternative flasher (includes MT8590 BROM payload) | [bkerler/mtkclient](https://github.com/bkerler/mtkclient) |
| `scsitool` | Trigger stock UPG update mode without ADB | [Rockbox SonyNWDestTool](https://www.rockbox.org/wiki/SonyNWDestTool.html) |

::: warning Version note on `mtkclient`
`mtkclient` 2.0.x is known to hit `USB Overflow` errors on sibling MT8590 Walkman models (A40/A50). Use the native Linux `mediatek_flash_tool` CLI as your primary Preloader tool, or pin `mtkclient` to `1.63`.
:::

## 2. Linux udev Rules

MediaTek Preloader (`0e8d:2000`) enumerates as a root-only USB device for **roughly 1 second** on connection. Set up udev permissions beforehand and always launch the flash command *before* plugging in the cable.

Create `/etc/udev/rules.d/99-walkman.rules`:

```ini
# Sony Walkman ADB / UMS / UAC
SUBSYSTEM=="usb", ATTR{idVendor}=="054c", MODE="0666", TAG+="uaccess"
# MediaTek Preloader (0e8d:2000) & BROM (0e8d:0003)
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", MODE="0666", TAG+="uaccess"
```

Reload udev:

```bash
sudo udevadm control --reload-rules
sudo udevadm trigger
```

If `ModemManager` is running on your host, exclude vendor `0e8d` (or stop it temporarily) so it does not grab the Preloader interface during handshake.

## 3. Physical Precautions

- **Use a solid WM-Port cable plugged directly into a motherboard USB port**: full `firmware_area.img` restores take 20–25 minutes; a loose cable mid-write is the #1 cause of corrupt dumps or failed flashes.
- **Charge above 50%** before Preloader operations.
- **Remove the microSD card** during backups and Preloader flashing.
