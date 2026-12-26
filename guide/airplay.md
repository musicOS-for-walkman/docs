# AirPlay

musicOS includes a built-in **AirPlay 2 Sender** (`musicos-airplayd`) that streams local library audio over Wi-Fi to receivers such as HomePod or Apple TV at 44.1 kHz ALAC.

## Streaming to an AirPlay Receiver

1. Connect the Walkman to the same Wi-Fi LAN as your AirPlay speaker ([Wi-Fi & SSH](wifi-ssh.md)).
2. Open **`Settings → AirPlay`** and toggle **AirPlay Sender** on.
3. Tap **Scan** to discover receivers advertising `_airplay._tcp.local.` via mDNS.
4. Select your speaker to establish a session. Playback audio routes exclusively to the receiver until you disconnect or switch AirPlay off.

<div class="shot-row">
  <figure>
    <img src="/images/settings-airplay.png" alt="AirPlay settings page" />
    <figcaption><code>Settings → AirPlay</code> toggle for launching the on-demand AirPlay 2 Sender.</figcaption>
  </figure>
</div>

## Requirements & Tips

- **Same subnet & mDNS**: your router/AP must allow client-to-client traffic and multicast mDNS (`224.0.0.251:5353`). Guest Wi-Fi with AP client isolation will block discovery.
- **HomePod access policy**: in the Apple Home app, ensure speaker access allows devices on the same network (HomeKit transient pairing is used; optional password prompts are supported).
- **Power management**: disabling AirPlay stops `musicos-airplayd` completely and releases its suspend lock so standby battery life is unaffected.
- **Hardware EQ**: because audio leaves the player digitally over Wi-Fi, onboard CXD3778GF hardware PEQ is bypassed during AirPlay sessions.
- **AirPlay Receiver**: receiving audio from an iPhone/Mac onto the Walkman is not yet supported.
