# Wi-Fi 与无线 SSH

NW-ZX300A 与 NW-WM1A 均已启用机内 **2.4 GHz 802.11 b/g/n** Wi-Fi，为省电默认关闭。

## 连接 Wi-Fi

1. 进入 **`设置 → Wi-Fi`**，打开 **Wi-Fi** 开关。
2. 等待数秒完成 2.4 GHz 扫描后点击目标 SSID。
3. 使用屏幕键盘输入密码。凭据以 PBKDF2 哈希（`0600` 权限）保存在 `/opt3/musicOS/data/wifi/wpa_supplicant.conf`。
4. 连接成功后页面显示 IPv4 地址、信号强度以及固定的派生 MAC（由只读 `BT_Addr` 派生，路由器固定分配 IP 不漂移）。

<div class="shot-row">
  <figure>
    <img src="/images/settings-wifi-zh.png" alt="Wi-Fi 设置页面" />
    <figcaption><code>设置 → Wi-Fi</code>：2.4 GHz 开关与「休眠时保持 Wi-Fi」选项。</figcaption>
  </figure>
</div>

### 网络兼容与实用提示

- **支持**：2.4 GHz **开放网络** 与 **WPA / WPA2-PSK**（含 WPA2/WPA3 混合模式）。
- **不支持**：5 GHz 频段、纯 WPA3-SAE 与 802.1X 企业网。
- **休眠时保持 Wi-Fi**：开启后在亮/熄屏期间阻止进入深度休眠，防止后台 SSH、Web 管理台或文件同步中断；日常纯听歌建议关闭。
- **实测速率**：写入设备约 13 Mbps（~1.6 MB/s）、读取约 27 Mbps，适合日常同步与控制；首次大批量导歌建议用 [UMS](usb-dac-ums.md#usb-大容量存储-ums)。

---

## 开启无线 SSH（仅公钥登录）

系统内置 Dropbear SSH，**永久禁用密码登录**。

1. 先通过 USB ADB 把你的 SSH 公钥放进设备一次：
   ```bash
   adb shell 'mkdir -p /opt3/musicOS/data/ssh && chmod 700 /opt3/musicOS/data/ssh'
   adb push ~/.ssh/id_ed25519.pub /opt3/musicOS/data/ssh/authorized_keys
   adb shell 'chmod 600 /opt3/musicOS/data/ssh/authorized_keys'
   ```
2. 在 `设置 → Wi-Fi` 里打开 **无线 SSH** 开关。
3. 在电脑上按屏幕显示的 IP（或 `.local` mDNS 域名）登录：
   ```bash
   ssh root@<walkman-ip>
   ```

主机密钥与 `authorized_keys` 持久化在 `p27`，升级或切换 rootfs 槽位不会丢失。
