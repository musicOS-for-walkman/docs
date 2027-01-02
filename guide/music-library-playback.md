# Music Library & Playback

## Adding Music

Place audio files in either root directory:

- **Internal storage (`p29`)**: `/contents/Music`
- **External microSD card**: `/contents_ext/MUSIC` (enable auto-mount under `Settings → Storage & Library` if needed)

Supported formats: **FLAC, ALAC, AAC-LC, MP3, WAV, OGG, Opus**.

- **Playlists**: drop standard `.m3u` files inside your music tree; refresh via `Library` or `Settings → Storage & Library`.
- **Ignoring folders**: create an empty `.musicos_rc` file inside any directory you want the scanner to skip (or manage the list under `Settings → Storage & Library → Ignored Folders`).
- **Bulk transfer**: for tens of gigabytes of lossless audio, use [USB Mass Storage](usb-dac-ums.md#usb-mass-storage-ums); for incremental sync over Wi-Fi, use [Web UI & MCP](web-ui-mcp.md).

## Home Screen, Queue & Hardware EQ

The default `musicos-shell` home screen pairs a top Now Playing card with a customizable tile grid (`Playlists`, `Library`, `Files`, `Bluetooth`, `Visualizer`, `Settings`, and more tiles such as `Sound`, `USB DAC`, `USB Storage`, and `API & MCP`).

- **Swipe / pull**: drag the Now Playing area to expand artwork or collapse it into a mini bar.
- **Volume & outputs**: tap the status-bar volume or press the side volume keys to open the volume overlay (`0..120` hardware DAC steps). Plugging in **4.4 mm BTL** or **3.5 mm SE** switches output automatically; unplugging pauses local playback.
- **Hardware 5-band PEQ**: open `Sound → Equalizer` to adjust the 5 parametric bands and preamp with a live response curve, save named per-headphone profiles, and apply changes directly to the CXD3778GF tone RAM.

<div class="shot-row">
  <figure>
    <img src="/images/home-compact.png" alt="musicOS home screen" />
    <figcaption>Default home screen with Now Playing controls and quick-launch tiles.</figcaption>
  </figure>
  <figure>
    <img src="/images/now-playing.png" alt="Now Playing queue" />
    <figcaption>Current playback queue with album thumbnails and active highlight.</figcaption>
  </figure>
  <figure>
    <img src="/images/eq-pro.png" alt="Hardware 5-band PEQ view" />
    <figcaption>Parametric 5-band hardware EQ with live response curve, band sliders, and headphone profiles.</figcaption>
  </figure>
</div>

## Switching to the Classic Frontend

musicOS also ships **`musicos-ui-classic`**, a minimal Click Wheel listening UI with a 4:3 upper LCD viewport and GLES2 3D Cover Flow.

- Switch frontends from Settings without interrupting playback.
- Both the virtual wheel and direct touch scrolling on the upper list work seamlessly.
- Because the Classic shell hides heavy system menus (Wi-Fi, Bluetooth, PEQ, UMS), choose **`Switch to musicOS`** in its menu whenever you need full settings.

<div class="shot-row">
  <figure>
    <img src="/images/classic-main.png" alt="Classic frontend main screen" />
    <figcaption><code>musicos-ui-classic</code> split-screen main menu with virtual Click Wheel.</figcaption>
  </figure>
</div>
