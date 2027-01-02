# USB 声卡与大容量存储

受限于 Linux 3.10 的 `android_usb` 机制，**ADB**、**USB DAC** 与 **USB 大容量存储（UMS）** 互斥，按场景切换使用。

## USB DAC 模式

把 Walkman 当作电脑或手机的 UAC2 PCM 便携解码耳放：

1. 插好 USB 线，进入 **`设置 → USB 模式 → USB DAC`**（或从菜单入口打开）。
2. 在电脑或手机的声音输出列表选择 Walkman（`UAC2_Gadget`）。
3. 屏幕会实时展示输入采样率、位深、左右声道波形、电平表与欠载次数。
4. 点击右上角齿轮可切换缓冲延迟（**10 / 20 / 40 / 80 / 160 ms**）——若主机高负载下出现爆音，调大延迟即可。

<div class="shot-row">
  <figure>
    <img src="/images/usbdac-streaming-zh.png" alt="USB DAC 播放状态与实时波形" />
    <figcaption>USB DAC 工作界面：96 kHz / 24-bit PCM、实时波形、电平表与欠载计数。</figcaption>
  </figure>
</div>

- **蓝牙转推与混音**：连接蓝牙耳机时，USB DAC 音频可直接转推蓝牙输出；若同时在放机内歌曲，按音量键呼出三推子混音弹窗即可独立调比例。

---

## USB 大容量存储（UMS）

musicOS 提供**两种**把 Walkman 当 U 盘挂载的方式：

### 1. 运行时 UMS（日常拷歌）
- 连接电脑后进入 **`设置 → USB 模式 → USB 大容量存储`**。
- **LUN0** 导出 microSD 卡（可写）；**LUN1** 导出内部存储 `p29`（`/contents`，卸载成功后可写，若仍有进程占用自动回退只读）。
- **拷贝完成后务必先在电脑端安全弹出磁盘**，再点设备上的 **关闭 Mass Storage**，系统会自动重挂并刷新曲库。

### 2. `bootui` 独立 UMS（大批量灌库或离线修复）
- 开机在 `bootui` 菜单选 **`UMS mode`**，不启动任何系统。
- 勾选 **`Internal storage (p29)`** 和/或 **`SD card (mmcblk1)`**，点击 **`Enable USB LUN`**。
- 非底层救砖**切勿勾选 `Whole eMMC (raw mmcblk0)`**（主机写入立即生效且无保护，期间 `p19 /system` 保持只读挂载）。

<div class="shot-row">
  <figure>
    <img src="/images/bootui-ums.png" alt="bootui 独立 UMS 模式界面" />
    <figcaption><code>bootui</code> 独立 <code>UMS mode</code>：勾选需导出的 LUN 后点击 <code>Enable USB LUN</code>。</figcaption>
  </figure>
</div>
