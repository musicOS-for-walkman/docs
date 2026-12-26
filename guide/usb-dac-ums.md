# USB DAC & UMS

Because USB functions on Linux 3.10 are mutually exclusive, switch between **ADB**, **USB DAC**, and **USB Mass Storage (UMS)** depending on what you need.

## USB DAC Mode

Turn the Walkman into a UAC2 PCM headphone DAC/amp for your PC, Mac, or phone:

1. Connect the USB cable and open **`Settings → USB Mode → USB DAC`** (or launch USB DAC from the menu).
2. Select the Walkman (`UAC2_Gadget`) as your host audio output device.
3. The screen shows the incoming sample rate, bit depth, real-time L/R waveform, level meters, and underrun count.
4. Tap the gear icon in the top right to adjust buffer latency (**10 / 20 / 40 / 80 / 160 ms**) — increase it if you hear dropouts on busy hosts.

<div class="shot-row">
  <figure>
    <img src="/images/usbdac-streaming.png" alt="USB DAC streaming screen with waveform" />
    <figcaption>Active USB DAC session showing 96 kHz / 24-bit PCM, live waveform, level meters, and session counters.</figcaption>
  </figure>
</div>

- **Bluetooth bridge & mixing**: if a Bluetooth headset is connected, USB DAC audio can forward out over Bluetooth; if local tracks play simultaneously, press a volume key to balance local and USB levels with the three-fader mixer.

---

## USB Mass Storage (UMS)

musicOS provides **two** ways to mount your Walkman as a USB drive:

### 1. Runtime UMS (Daily Music Copying)
- Open **`Settings → USB Mode → USB Mass Storage`** while connected to a PC.
- **LUN0** exports the microSD card (writable). **LUN1** exports internal storage `p29` (`/contents`) — cleanly unmounted for writable access, falling back to read-only if a process still holds a file open.
- **Always eject both drives safely on your computer first**, then tap **Stop Mass Storage** on the Walkman. The SD card and library automatically remount and rescan.

### 2. Standalone `bootui` UMS (Offline Bulk Copy & Repair)
- Power on the Walkman and select **`UMS mode`** in the `bootui` menu — no OS boots at all.
- Check **`Internal storage (p29)`** and/or **`SD card (mmcblk1)`**, then select **`Enable USB LUN`**.
- Avoid **`Whole eMMC (raw mmcblk0)`** unless performing low-level partition recovery (writes take effect immediately with no safeguard, and `p19 /system` remains mounted read-only).

<div class="shot-row">
  <figure>
    <img src="/images/bootui-ums.png" alt="bootui standalone UMS mode screen" />
    <figcaption>Standalone <code>UMS mode</code> in <code>bootui</code>: select LUNs and press <code>Enable USB LUN</code>.</figcaption>
  </figure>
</div>
