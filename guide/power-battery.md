# Power & Battery

## Everyday Controls

- **Short-press Power**: turns the screen off immediately (panel power is cut after a 180 ms backlight fade) or wakes the screen back up.
- **Blind operation while screen is off**: touchscreen input is ignored to prevent pocket taps, while side **Play/Pause, Next, Previous, and Volume** keys work silently without lighting up the display.
- **Long-press Power (1.5 s)**: opens the **Power Off / Reboot / Cancel** dialog.
- **Force power off (hardware hang)**: hold Power for ~8–10 seconds until the device cuts power.

<div class="shot-row">
  <figure>
    <img src="/images/settings-power.png" alt="Power settings page" />
    <figcaption><code>Settings → Power</code>: auto shutdown, low-battery threshold, experimental auto-suspend, and battery percentage toggle.</figcaption>
  </figure>
  <figure>
    <img src="/images/power-dialog.png" alt="Power Off and Reboot dialog" />
    <figcaption>Power dialog triggered by holding the Power button for 1.5 seconds.</figcaption>
  </figure>
</div>

## Settings (`Settings → Power Management`)

- **Idle Shutdown** *(default 12 hours)*: automatically powers off after the selected period with no user input.
- **Count During Playback**: when enabled, the idle timer keeps counting even while music is playing (acts as a sleep timer).
- **Low-Battery Shutdown**: warns at **10%** and starts a 10-second clean shutdown countdown at **3%** (or `3.40 V`). Independently, the background `musicos-battd` daemon forces a clean shutdown at **1%** (`3.35 V`) even if the player UI crashes.
- **Auto-Suspend After Pause** *(experimental, off by default)*: enters kernel `mem` suspend 10 seconds after screen-off when paused on battery. Keep it off unless testing, as stock Mali `eglTerminate` can intermittently hang across repeated suspend/resume cycles.

## CPU Scaling While Playing Screen-Off

While playing music with the screen off, musicOS never suspends the SoC; instead it offlines the second CPU core and caps CPU frequency at `747.5 MHz` (automatically stepping up if an audio underrun occurs). For UI smoothness while the screen is on, adjust the three performance modes under `Settings → Display`.
