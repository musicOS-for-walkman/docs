# Power Management & Storage

## 1. Display, CPU & Suspend

### Display & Keys
- **State machine**: `ACTIVE → DIM → SCREEN_OFF` (timeouts configurable in Settings).
- **Panel power cut**: `SCREEN_OFF` fades backlight out over 180 ms and issues `MTKFB_POWEROFF`. Touch input is ignored while off; side playback/volume keys **act silently without waking the screen**. Only a short press of the Power button wakes the display.
- **Power long-press (1.5 s)**: opens the power-off / reboot dialog.

### CPU Frequency Policy
- **Screen-on performance modes**: `perf_mode=0` (default) locks CPU at `1300 MHz` while the screen is on for steady 60 fps UI; `perf_mode=1` locks only during touch interaction + 600 ms tail; `perf_mode=2` defers to the kernel governor.
- **Screen-off playback**: never suspends the system while playing; instead offlines `cpu1` and caps `cpu0` at `747.5 MHz`. If ALSA xruns occur, it steps up automatically (`747.5 → 1040 → 1300 MHz → cpu1 online`).

### Deep Suspend (`autosleep=mem`) & Idle Power-Off
- **Suspend conditions**: screen off, not playing, on battery, and zero active suspend inhibitors (e.g., Wi-Fi `keep_awake`, AirPlay, or Web transfer leases) for 10 seconds triggers kernel `autosleep=mem`.
  - **Disabled by default (`auto_suspend=0`)**: kept off out of the box due to intermittent Mali `eglTerminate` hangs across repeated suspend/resume cycles.
- **12-hour idle shutdown**: tracked with `CLOCK_BOOTTIME` (optional "count during playback"), backed by a persistent `/dev/alarm` fd so it can wake from sleep to power off.

### Dual-Layer Low-Battery Cutoff & Clean Shutdown
- **Layer 1 (`musicosd`)**: warns at `10%`, initiates a 10-second shutdown countdown at `3%` or `3.40 V`.
- **Layer 2 (independent `S89battd`)**: even if the player crashes, three consecutive readings at `1%` or `3.35 V` force a clean shutdown to prevent over-discharge.
- **Unified shutdown**: all power-off/reboot paths invoke `/usr/bin/musicos-shutdown` (12-second hard cap), stopping services, syncing, unmounting writable filesystems, and remounting `/contents` read-only before cutting power.

---

## 2. Storage & Persistence Layout

musicOS separates stock partitions, OS state, and user media so runtime processes hold **zero open references to `p29`**:

| Partition | Mount Point | Policy | Contents |
|---|---|---|---|
| `p19` (`android`) | `/system` | **Always read-only** | Stock modules, Mali EGL, DAC/tone tables, Wi-Fi/BT firmware |
| `p28` (`usrdata`) | `/run/p28` (temp) | **Never write** (`ro,noload`) | Read-only source for stock `BT_Addr` at boot |
| `p27` (`option3`, ~1 GiB ext4) | `/opt3` | `rw` | **A/B rootfs slots** (`/opt3/musicOS/rootfs-{a,b}.ext4`) & **all persistent state** (`/opt3/musicOS/data/`) |
| `p29` (`contents`, vfat) | `/contents` | `rw` (unmountable for UMS) | User music (`/contents/Music`), boot flags (`boot.default`), debug scratch (`data.ext4`) |
| `mmcblk1p1` (microSD, exFAT/FAT) | `/contents_ext` | `rw` (auto-mount optional) | External music library (`/contents_ext/MUSIC`) |

### Persistent State (`/opt3/musicOS/data/`)

All user configuration and caches live here and **survive A/B rootfs upgrades**:

- Databases: `library.db`, `loudness.db`
- Audio & EQ: `audio.conf`, `volume.conf`, `volume_cal_*.conf`, `eq/`, `dac/ovt.bin`
- UI & system config: `display.conf`, `theme.conf`, `font.conf`, `font.otf`, `power.conf`, `storage.conf`, `usbdac.conf`, `session.*`
- Wireless & credentials: `bluetooth/`, `wifi/{prefs.json,wpa_supplicant.conf}`, `ssh/`, `web/`

> Moving fonts, logs, databases, and runtime caches off `p29` is what lets runtime UMS cleanly unmount `/contents` and expose internal storage **writable** to a host PC.
