# 连接与网络服务

## 1. USB 模式（DAC / 大容量存储 / ADB）

受限于 Linux 3.10 的 `android_usb` gadget 架构，以下模式**互斥**（切换入口：`设置 → USB 模式`）：

| 模式 | 内核 function | 用途与说明 |
|---|---|---|
| **ADB（默认）** | `adb` | 调试与刷槽；仅限 USB，不开放无认证网络端口 |
| **USB DAC** | `audio_func` | 作为电脑/手机的 UAC2 PCM 声卡使用，缓冲延迟 10–160 ms 可调；连接蓝牙耳机时可自动转推蓝牙输出 |
| **USB 大容量存储（MSC）** | `mass_storage,adb` | LUN0 导出外置 SD 卡（可写），LUN1 导出内部存储 `p29`（先卸载 `/contents`，成功则可写，若仍有进程占用自动回退只读）；全程保留 ADB 且带 15 秒心跳保护，拔线或异常退出自动重挂 |

---

## 2. 蓝牙收发（BlueZ + BlueALSA）

通过 `S34wmt`（CONSYS 底座）+ `S35bt`（模块化 `bluetooth.ko` + GPL `hci_stp.ko`）暴露标准 Linux `hci0`，上层运行 **BlueZ 5.79 + BlueALSA 4.3.1**：

- **双向支持**：同时支持 **A2DP Source**（发射至蓝牙耳机/音箱）与 **A2DP Sink**（接收手机音频经 Walkman 耳放输出）。
- **编码支持**：公开底包内置 **SBC**（收发）与上游 AOSP **LDAC 编码器 + ABR**（发射，带 L2CAP MTU 895 补丁）；可选 **AAC**、**LDAC 接收解码** 与 **aptX / aptX HD** 可通过 `/opt3/musicOS/addons/bluealsa/` 本地扩展包启用并跨 OTA 保留（详见[蓝牙编解码器与本地可选扩展包](/zh/guide/bluetooth-pairing#蓝牙编解码器与本地可选扩展包)）。
- **真实蓝牙地址**：启动时以 `ro,noload` 只读读取原厂 `p28/BT_Addr`，保持与原厂一致的物理 MAC，不污染原厂分区。

---

## 3. 内置 CONSYS 2.4 GHz Wi-Fi 与无线 SSH

ZX300A 与 WM1A 均已通过树外三模块（`cfg80211.ko`、`mtk_wmt_wifi_soc.ko`、`wlan_mt.ko`）启用原生 2.4 GHz 802.11 b/g/n：

- **默认不上电**：开机预载模块但关闭射频，需在设置页手动开启；关闭或系统休眠（未勾选「休眠时保持 Wi-Fi」）时自动下电 `/dev/wmtWifi`。
- **固定 MAC**：从只读 `BT_Addr` 派生确定性 LAA MAC，重启后路由器 DHCP 租约不漂移。
- **加密范围**：支持 **Open** 与 **WPA/WPA2-PSK**（含 WPA2/WPA3 混合模式）；不支持纯 WPA3-SAE 与 802.1X 企业网。
- **实测带宽**：下行（写设备）约 **13 Mbps（~1.6 MB/s）**、上行约 **27 Mbps**，适合日常同步与控制；首次灌装数十 GB 曲库仍建议走 UMS。
- **Dropbear 无线 SSH**：默认关闭，可在设置页开启；强制**仅公钥登录**（禁用密码登录），`authorized_keys` 与 host key 持久化在 `/opt3/musicOS/data/ssh/`。

---

## 4. Web 管理台、REST API 与 MCP（`musicos-webd`）

由独立降权 Rust 守护进程 `musicos-webd`（以非 root 用户 `musicos-web` + `gid=3003` 运行）提供 React Web 管理台、曲库/PEQ/设备配置 REST API 与无状态 `/mcp` 端点。

### 三档运行模式
- **`Off`（默认）**：进程不运行。
- **`LAN`（可信局域网）**：监听 `wlan0:8080` 并通过 Avahi 广播 `_walkman._tcp`（支持 `walkman-<id>.local`、IPv4 与二维码访问）。
- **`Tunnel`（仅本机回环）**：仅监听 `127.0.0.1:8080`，不广播 mDNS，专供不可信 Wi-Fi 下配合 SSH 端口转发（`ssh -L 8080:127.0.0.1:8080`）加密访问。

### 安全与认证边界
- **全站强制认证**：除最小化 `/api/v1/status` 与配对入口外，所有读/写 API 与 `/mcp` 均需有效凭据。
- **配对与权限分离**：浏览器通过设备端 8 位一次性码 / 二维码配对（`HttpOnly` + `SameSite=Strict` Cookie + CSRF 校验）；外部脚本或 AI Agent 使用带作用域的 Bearer Token（`wmk_...`），高安全模式下签发需在设备屏幕二次确认，且 Agent Token 永不具备 `manage` 权限。
- **纯 HTTP 说明**：未内置自签 TLS，请在可信私网下使用 `LAN` 模式，公共网络请切至 `Tunnel` 模式。

---

## 5. AirPlay 2 音频（`musicos-airplayd`）

- **Sender（已可用）**：独立纯 C 守护进程 `musicos-airplayd` 由 `musicosd` 按需拉起，支持 mDNS 发现局域网接收端（已在 HomePod 真机验证），以 44.1 kHz ALAC 加密实时发射本地曲库音频；关闭后自动退出释放资源与休眠锁。
- **Receiver**：暂未支持。AirPlay 视频与屏幕镜像不在目标范围内。
