# Bluetooth Pairing

musicOS supports both **Bluetooth Transmit (A2DP Source)** to headphones/speakers and **Bluetooth Receive (A2DP Sink)** from a phone or computer.

## Pairing Headphones or Speakers (A2DP Source)

1. Put your headphones or speaker into pairing mode.
2. Open **`Bluetooth`** from the home screen (or `Settings → Bluetooth`) and switch Bluetooth **On**.
3. Tap **Scan for nearby devices** at the bottom of the screen.
4. Tap your device in the list to pair and connect. Once connected, the active card displays the negotiated codec and sample rate (e.g., `LDAC`, `AAC`, or `SBC`).

<div class="shot-row">
  <figure>
    <img src="/images/bt-connected.png" alt="Bluetooth settings showing connected headphones" />
    <figcaption>Bluetooth page showing active connection, negotiated codec, paired devices, and scan button.</figcaption>
  </figure>
</div>

## Codec & Power Options

Inside `Settings → Bluetooth`, you can tune:

- **A2DP Codec**: choose `Auto`, `LDAC`, `AAC`, or `SBC`. When using LDAC, select quality mode (`ABR` adaptive, `HQ` 990 kbps, `SQ` 660 kbps, or `MQ` 330 kbps). Changes hot-switch on an active link when supported by the headset.
- **Auto-Off Timer**: automatically powers off the Bluetooth adapter after a configurable idle timeout with no active connection.
- **Forgetting a device**: open the device entry and select Forget to clear its pairing record.

> Hardware 5-band PEQ operates on the Walkman's onboard DAC and is automatically bypassed while streaming over Bluetooth.

## Using Walkman as a Bluetooth Receiver (A2DP Sink)

1. Open `Settings → Bluetooth → Bluetooth Receiver` and enable Sink mode.
2. On your phone or PC, pair with and connect to the Walkman as an audio output device.
3. Audio streams through the Walkman's CXD3778GF DAC and headphone outputs. If local playback is also active, press a volume key to open the three-fader mixer and balance local vs. Bluetooth audio.
