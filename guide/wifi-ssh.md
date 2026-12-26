# Wi-Fi & SSH

Both NW-ZX300A and NW-WM1A include onboard **2.4 GHz 802.11 b/g/n** Wi-Fi, off by default to save battery.

## Connecting to Wi-Fi

1. Go to **`Settings → Wi-Fi`** and toggle **Wi-Fi** on.
2. Wait a few seconds for the 2.4 GHz scan to populate and tap your SSID.
3. Enter the passphrase on the on-screen keyboard. Credentials are stored as a PBKDF2 hash (`0600`) under `/opt3/musicOS/data/wifi/wpa_supplicant.conf`.
4. Once connected, the page displays your IPv4 address, signal strength, and the device's stable MAC address (derived from `BT_Addr` so router DHCP reservations stay fixed).

<div class="shot-row">
  <figure>
    <img src="/images/settings-wifi.png" alt="Wi-Fi settings page" />
    <figcaption><code>Settings → Wi-Fi</code> with 2.4 GHz radio toggle and the Keep Wi-Fi Awake option.</figcaption>
  </figure>
</div>

### Supported Networks & Practical Notes

- **Supported**: 2.4 GHz **Open** and **WPA / WPA2-PSK** (including WPA2/WPA3 mixed mode).
- **Not supported**: 5 GHz bands, pure WPA3-SAE, and 802.1X Enterprise networks.
- **Keep Wi-Fi Awake**: enables a suspend inhibitor while Wi-Fi is on so background SSH, Web UI, or sync sessions do not drop when the screen turns off. Leave it off for maximum battery life.
- **Throughput**: expect ~13 Mbps (~1.6 MB/s) writing to the Walkman and ~27 Mbps reading — ideal for daily sync, SSH, and AirPlay; use [UMS](usb-dac-ums.md#usb-mass-storage-ums) for huge initial library imports.

---

## Enabling Wireless SSH (Public Key Only)

musicOS ships Dropbear SSH with **password authentication permanently disabled**.

1. Copy your public key onto the Walkman once over USB ADB:
   ```bash
   adb shell 'mkdir -p /opt3/musicOS/data/ssh && chmod 700 /opt3/musicOS/data/ssh'
   adb push ~/.ssh/id_ed25519.pub /opt3/musicOS/data/ssh/authorized_keys
   adb shell 'chmod 600 /opt3/musicOS/data/ssh/authorized_keys'
   ```
2. Toggle **Wireless SSH** on inside `Settings → Wi-Fi`.
3. Connect from your computer using the IP shown on screen (or its `.local` mDNS hostname):
   ```bash
   ssh root@<walkman-ip>
   ```

Host keys and `authorized_keys` persist on `p27` across rootfs slot upgrades.
