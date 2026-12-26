# Troubleshooting

## Boot & Flashing Issues

| Symptom | Likely Cause | Fix |
|---|---|---|
| `bootui` shows `missing` next to Slot-A / Slot-B | No `rootfs-a.ext4` / `rootfs-b.ext4` found on `p27` (`/opt3/musicOS/`) | Copy a verified rootfs image into `/opt3/musicOS/rootfs-a.ext4` (see [First Installation](first-installation.md#step-4-—-build-install-rootfs-to-p27)) |
| Selecting a slot reboots back into Sony OS | Early boot hang triggered the WDT rescue flag (`boot.once=sony`) | Open **`Boot log`** in `bootui` to read the failure line, or pick the alternate A/B slot |
| `flash_tool` never detects Preloader (`0e8d:2000`) | Command started too late, missing udev rule, or `ModemManager` grabbed the port | Start `flash_tool` **before** plugging USB (1-second window), verify `/etc/udev/rules.d/99-walkman.rules`, remove SD card, and retry `Volume -` + `Play/Pause` |
| Kernel fails to see `p26`–`p29` after full restore | `firmware_area.img` built without `--skeleton`, zeroing EBR gaps | Rebuild `firmware_area.img` passing a valid skeleton image ([Full Backup](../backup-recovery/backup.md#_2-build-a-flashable-firmware-area-img)) |

<div class="shot-row">
  <figure>
    <img src="/images/bootui-menu.png" alt="bootui menu and inline boot log pane" />
    <figcaption>Check the bottom <code>boot log</code> preview or select <code>Boot log</code> in <code>bootui</code> whenever a slot fails to start.</figcaption>
  </figure>
</div>

## USB, Storage & Connectivity Issues

| Symptom | Likely Cause | Fix |
|---|---|---|
| Internal storage mounts **read-only** in runtime UMS | A running process still held an open file handle on `/contents` | Stop playback / Web sync and retry, or use standalone `UMS mode` in `bootui` |
| ADB stops responding after wake or cable replug | MTK USB gadget stalled after sleep | Unplug and replug the cable (`S92usb` auto-recovers OTG `0 → 1` when UMS/DAC is idle), or connect via [Wireless SSH](wifi-ssh.md) |
| Wi-Fi fails to connect to your network | 5 GHz SSID, pure WPA3-SAE, or 802.1X Enterprise | Connect to a 2.4 GHz Open or WPA/WPA2-PSK network |
| AirPlay finds no speakers | Different VLAN/subnet or AP client isolation enabled | Put Walkman and speaker on the same LAN segment with mDNS multicast allowed |
| Audio pops/dropouts in USB DAC mode | Buffer too tight for host USB scheduling | Open USB DAC gear settings and raise latency to `40 ms` or `80 ms` |

## Collecting a Diagnostic Bundle

Before reporting a bug, plug the Walkman in via ADB and run:

```bash
cd musicOS
./scripts/collect-debug-log.sh --tag short-issue-name
```

This collects `player.log`, `power.log`, `usb.log`, `rootfs.log`, `hang-*.log`, `dmesg`, `last_kmsg`, and Bluetooth/USB state into a single `.tgz` archive. You can also inspect recent logs directly on the device under `Settings → About → Advanced → Logs`.
