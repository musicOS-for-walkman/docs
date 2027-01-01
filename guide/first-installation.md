# First Installation

This walkthrough takes a stock **NW-ZX300A** or **NW-WM1A** to a bootable dual-boot musicOS setup in one linear sequence. Follow the steps in order without skipping the backup.

::: tip Zero-CLI Browser Install (Chromium WebUSB)
If you prefer not to install `adb`, `zig`, or Python on your computer, you can enter stock `diag` mode on the Walkman and use the **[WebUSB Installer](../tools/web-installer.md)** directly in Chrome / Edge / Brave to back up partitions, patch & flash `p8`, and install `rootfs` to `p27` in one guided flow.
:::

```mermaid
flowchart LR
    S1["1. Host Tools & ADB"] --> S2["2. Full Backup & Drill"]
    S2 --> S3["3. Flash p8 (bootui)"]
    S3 --> S4["4. Install Rootfs to p27"]
    S4 --> S5["5. First Boot"]
```

## What You Need Before Starting

- **Supported player**: Sony **NW-ZX300A** or **NW-WM1A**, charged to **≥ 50%**, microSD card removed during initial flashing.
- **Reliable cable & port**: a firm WM-Port cable plugged directly into a host motherboard USB port (avoid unpowered hubs).
- **Linux host**: `adb`, `python3`, `flash_tool` + `DA.bin`, `cpio`, `gzip` (plus `make`, `zig`, and ~8 GB free disk space if building the full Buildroot rootfs from source instead of using a CI-built image).
- **udev permissions**: configured for Sony (`054c`) and MediaTek (`0e8d`) USB IDs (exact rules in [Host Setup & Tools](../modding/host-setup.md)).

---

## Step 1 — Enable Root ADB (Stock OS)

1. Confirm your host sees the Walkman over USB and that `adb shell id` returns `uid=0(root)`.
2. If you are on clean stock firmware without ADB enabled, enter Sony's built-in **diagnostic mode (`diag`)** via the Unit Information + HOLD key sequence, or enable `persist.sys.sony.icx.adb=1` (details and screenshots in [Enabling Root ADB](../modding/enable-adb.md)).
3. If your player previously ran Walkman One and you want a clean stock baseline first, revert in order (**StockRevert → Official Sony updater**; see [Stock Firmware & UPG](../modding/stock-firmware.md)).

---

## Step 2 — Full Backup & 5-Minute Recovery Drill

::: danger Mandatory checkpoint
Do not flash anything until `verify.sh` reports **0 problem(s)** and you have saved a copy off the computer. Per-unit calibration partitions (`pro_info`, `nvram`, `nvp`, `seccfg`, `boot0`) cannot be replaced from another Walkman.
:::

1. Dump all 28 firmware partitions and boot headers from stock Sony OS:
   ```bash
   cd musicOS/tools/recovery
   OUT=/path/to/my-walkman-backup ./backup.sh
   ./verify.sh /path/to/my-walkman-backup
   ```
2. Verify MediaTek Preloader access once while the device is healthy:
   - Run `flash_tool -d DA.bin -a 0x0 -l 0x400000 -D test_head.bin` on the host first (it waits for USB).
   - Power off the Walkman completely, hold **`Volume -` + `Play/Pause`**, and plug in USB.
   - Confirm the read succeeds and matches `disk_head.img`'s MD5.
3. Build a contiguous `firmware_area.img` for one-shot unbricking if ever needed (see [Full Backup & Verification](../backup-recovery/backup.md)).

---

## Step 3 — Build & Flash `p8` (`bootui`)

This replaces only the `p8` ramdisk so the Walkman boots into the `bootui` menu while leaving Sony's kernel, `/system`, and `/data` intact.

::: tip Browser `initrd` Patcher or Coding Agent
While the musicOS **rootfs** can now be downloaded prebuilt from CI (see Step 4), the **`initrd` (`p8` boot image)** repacks your player's own stock boot assets and cannot be distributed prebuilt:
- **Fastest option**: Use the **[Online `initrd` Patcher](../tools/p8-patcher.md)** right in your browser (runs 100% locally — your `bootimg.img` is never uploaded to any server) to generate `boot-initramfs-*-16m.img` without installing `zig` or `cpio`.
- **CLI / agent option**: Hand the local build scripts below (and flashing/checksum verification) to a **coding agent**.
:::

```bash
cd musicOS

# NW-ZX300A (480×800):
./scripts/fetch-device-assets.sh --p8 /path/to/my-walkman-backup/parts/bootimg.img
. .tmp/device-assets/env.sh
./initramfs/build.sh

# NW-WM1A (480×854) uses its own stock p8 and script:
# STOCK_BOOT=/path/to/wm1a-p8.img BASE_ROOT=/path/to/wm1a-rd ./scripts/build-initramfs-wm1a.sh
```

Flash `p8` via Preloader (start the command first, then hold `Volume -` + `Play/Pause` and plug in USB):

```bash
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F musicOS/initramfs/out/boot-initramfs-16m.img
```

Power on the device. You should now see the **`musicOS boot menu`**. Because no rootfs has been installed yet, Slot-A and Slot-B will show `missing` — this is expected.

<div class="shot-row">
  <figure>
    <img src="/images/bootui-menu.png" alt="bootui menu showing missing slots before rootfs install" />
    <figcaption>First boot after flashing <code>p8</code>: Slot-A and Slot-B show <code>missing</code> until you copy a rootfs image to <code>p27</code>.</figcaption>
  </figure>
</div>

---

## Step 4 — Download (or Build) & Install Rootfs to `p27`

### Option A — Download a Prebuilt CI Rootfs (Recommended)

You can skip building Buildroot from source by downloading a CI-built rootfs image (`rootfs-a.ext4.gz` / `rootfs-b.ext4.gz` and `.sha256` for **ZX300A** or **WM1A**) directly from:
- **[GitHub Releases](https://github.com/musicOS-for-walkman/musicOS/releases)** (tagged releases), or
- **[GitHub Actions (`rootfs.yml`)](https://github.com/musicOS-for-walkman/musicOS/actions/workflows/rootfs.yml)** (latest CI builds).

Verify the downloaded `.sha256` checksum, then decompress `rootfs-a.ext4.gz` (or push `.gz` and decompress on-device) for installation below. Note that CI only publishes the rootfs image — **`initrd` (`p8`)** in Step 3 still has to be handled locally (a coding agent can also automate flashing the downloaded rootfs and verifying checksums).

### Option B — Build the Rootfs from Source

If you prefer to compile the read-only Buildroot rootfs locally for your model:

```bash
cd musicOS
make -C tools/eq
./scripts/buildroot.sh        # ZX300A -> out/musicos/images/
# ./scripts/buildroot.sh wm1a # WM1A   -> out/musicos-wm1a/images/
```

Copy `rootfs-a.ext4` onto `p27` (`/opt3/musicOS/`) and mark Slot-A as default:

1. Mount or access `p27` (from stock ADB, or via `bootui` → `UMS mode` if preparing offline).
2. Place `rootfs-a.ext4` at `/opt3/musicOS/rootfs-a.ext4` (optionally also copy the same image to `rootfs-b.ext4` as a known-good fallback slot).
3. Write the default boot target and sync:
   ```bash
   echo a > /contents/musicOS/boot.default && sync
   ```

(Exact ADB slot-flashing and checksum commands are in [Building, Flashing & Rollback](../musicos/install.md).)

---

## Step 5 — First Boot & Next Steps

Reboot the Walkman. `bootui` now highlights `musicOS Slot-A` and boots automatically after 10 seconds (or tap it immediately).

Once inside musicOS:
1. Reinsert your microSD card and copy music into `/contents/Music` or `/contents_ext/MUSIC` → see [Music Library & Playback](music-library-playback.md).
2. Set your timezone under `Settings → Region & Time` (or enable Wi-Fi for automatic NTP sync).
3. Pair headphones, set up Wi-Fi/Web UI, or configure hardware PEQ using the remaining guides in this section.
