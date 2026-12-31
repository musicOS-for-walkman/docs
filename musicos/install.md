# Building, Flashing & Rollback

musicOS ships as a **128 MiB read-only ext4** rootfs built on pinned **Buildroot 2026.02.3 LTS + glibc**, supporting **independent A/B slot upgrades and instant rollback**.

## 1. Obtaining or Building Rootfs Images

::: tip Download Prebuilt CI Rootfs (Local `initrd` Still Required)
You can skip compiling Buildroot locally by downloading a CI-built rootfs (`rootfs-a/b.ext4.gz` and `.sha256` for `zx300a` or `wm1a`) directly from [GitHub Releases](https://github.com/musicOS-for-walkman/musicOS/releases) or [GitHub Actions (`rootfs.yml`)](https://github.com/musicOS-for-walkman/musicOS/actions/workflows/rootfs.yml).

However, building and flashing the device-specific **`initrd` (`p8` boot image)** (and optional Bluetooth codec add-ons) still has to be handled locally from your own stock backup — you can patch `initrd` directly in your browser using the **[Online `initrd` Patcher](../tools/p8-patcher.md)** (100% local, zero server upload), or hand the local build/flash workflow to a **coding agent**.
:::

The first source build downloads Buildroot sources and dependencies (SHA-256 verified, ~5–8 GB disk space) and fetches LVGL 9.6.

### Full A/B Build

```bash
cd musicOS

# NW-ZX300A (480×800, outputs to out/musicos/)
make -C tools/eq
./scripts/buildroot.sh

# NW-WM1A (480×854, outputs to out/musicos-wm1a/ — isolated from ZX300A)
make -C tools/eq
./scripts/buildroot.sh wm1a
```

`buildroot.sh` builds and verifies the full split stack (`musicosd`, `musicos-airplayd`, `musicos-launcher`, `musicos-shell`, `musicos-ctl`), `musicos-ui-classic`, and Rust `musicos-webd`. `post-build.sh` fails closed if any required binary is missing.

### Verify Artifacts

```bash
# Example for ZX300A (use out/musicos-wm1a/images for WM1A)
(cd out/musicos/images && sha256sum -c rootfs-a.ext4.sha256 rootfs-b.ext4.sha256)

# Confirm ext4 features stay 3.10-compatible (must NOT contain 64bit / metadata_csum / orphan_file)
dumpe2fs -h out/musicos/images/rootfs.ext2 2>/dev/null | grep 'Filesystem features'
```

### Incremental Development Builds

```bash
# Desktop SDL3 simulator build
make -C player host

# Fast rebuild of the player package inside an existing Buildroot tree
make -C out/musicos musicos-player-rebuild MUSICOS_DEVICE=zx300a
```

> After changing `br2-external/configs/musicos_defconfig`, run `./scripts/buildroot.sh reconfigure` so `.config` picks up the changes.

---

## 2. Flashing an A/B Slot

Slot images live on **`p27` (`/opt3/musicOS/rootfs-{a,b}.ext4`)**, while `/contents/musicOS/boot.default` selects the default slot.

Always write the new image into the **inactive slot** first (e.g., flash Slot B while running Slot A), verify its checksum, then switch the default slot:

```bash
# Example: flash Slot B for WM1A (use out/musicos/images/ for ZX300A)
adb push out/musicos-wm1a/images/rootfs-b.ext4.gz /contents/musicOS/

adb shell '
  gunzip -c /contents/musicOS/rootfs-b.ext4.gz > /opt3/musicOS/rootfs-b.ext4.new &&
  sha256sum /opt3/musicOS/rootfs-b.ext4.new &&
  mv -f /opt3/musicOS/rootfs-b.ext4 /opt3/musicOS/rootfs-b.ext4.prev 2>/dev/null || true
  mv /opt3/musicOS/rootfs-b.ext4.new /opt3/musicOS/rootfs-b.ext4 &&
  rm -f /contents/musicOS/rootfs-b.ext4.gz &&
  sync
'

# After confirming the sha256 matches rootfs-b.ext4.sha256:
adb shell 'echo b > /contents/musicOS/boot.default && sync && musicos-shutdown reboot'
```

> Stock Sony OS lacks `sha256sum` and `rm -f`. If flashing from stock OS, boot into an existing musicOS slot first or decompress on the host and verify with `md5sum`.

---

## 3. Rollback & Diagnostics

### Roll Back
- **Interactive**: pick the other slot directly in `bootui` on boot.
- **Over ADB**:
  ```bash
  adb shell 'mv /opt3/musicOS/rootfs-b.ext4.prev /opt3/musicOS/rootfs-b.ext4 && echo a > /contents/musicOS/boot.default && sync'
  ```

### Collect Debug Bundle

```bash
./scripts/collect-debug-log.sh --tag <issue-name>
```

Pulls `player.log`, `power.log`, `usb.log`, `rootfs.log`, `hang-*.log`, `dmesg`, `last_kmsg`, `wakeup_sources`, and Bluetooth/USB state into one tarball.
