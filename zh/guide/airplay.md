# AirPlay 投送

musicOS 内置纯 C **AirPlay 2 发射端**（`musicos-airplayd`），可通过 Wi-Fi 将本地曲库以 44.1 kHz ALAC 实时加密投送到 HomePod、Apple TV 等接收端。

## 投送到 AirPlay 扬声器

1. 先让 Walkman 连上与接收端相同的 Wi-Fi 局域网（见[Wi-Fi 与无线 SSH](wifi-ssh.md)）。
2. 进入 **`设置 → AirPlay`** 并打开 **AirPlay 发射** 开关。
3. 点击扫描，等待发现局域网内广播 `_airplay._tcp.local.` 的设备。
4. 选择目标扬声器建立连接。连接期间播放音频将独占路由到接收端，断开或关闭开关后恢复本机耳机输出。

<div class="shot-row">
  <figure>
    <img src="/images/settings-airplay-zh.png" alt="AirPlay 设置页面" />
    <figcaption><code>设置 → AirPlay</code>：按需启停 AirPlay 2 发射服务。</figcaption>
  </figure>
</div>

## 使用条件与注意事项

- **同网段与 mDNS 组播**：路由器/AP 须允许客户端互访并放行 mDNS 组播（`224.0.0.251:5353`），开启了 AP 客户端隔离的访客网络会导致搜不到设备。
- **HomePod 访问策略**：在 Apple「家庭」App 中需允许同一网络内的设备访问扬声器（支持 HomeKit transient pairing 及可选访问密码）。
- **省电回收**：关闭开关会彻底退出 `musicos-airplayd` 并释放休眠锁，不影响待机续航。
- **硬件 EQ 旁路**：音频经数字链路发往接收端，投送期间本机 CXD3778GF 硬件 EQ 不生效。
- **AirPlay 接收端**：从 iPhone/Mac 反向投送到 Walkman 暂未支持。
