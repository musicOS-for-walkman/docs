# 蓝牙配对与收发

musicOS 同时支持 **蓝牙发射（A2DP Source）** 连接无线耳机/音箱，以及 **蓝牙接收（A2DP Sink）** 将手机音频经 Walkman 耳放输出。

## 配对蓝牙耳机或音箱（发射模式）

1. 让耳机或音箱进入配对模式。
2. 点击主页 **`蓝牙`**（或进入 `设置 → 蓝牙`）并打开蓝牙开关。
3. 点击底部 **`扫描附近的设备`**。
4. 在列表中点击目标设备完成配对与连接。连接成功后卡片会显示当前协商的编码与采样率（如 `LDAC`、`AAC` 或 `SBC`）。

<div class="shot-row">
  <figure>
    <img src="/images/bt-connected-zh.png" alt="蓝牙已连接耳机界面" />
    <figcaption>蓝牙页面：展示当前已连接设备、协商编码、已配对列表与扫描按钮。</figcaption>
  </figure>
</div>

## 编码与省电选项

在 `设置 → 蓝牙` 下还可进一步调整：

- **A2DP 编码**：可选 `自动`、`LDAC`、`SBC`，以及通过本地扩展包启用的可选编码（`aptX HD`、`aptX`、`AAC`）。`自动` 优先级会根据当前生效能力动态调整（全启用时为 `LDAC → aptX HD → aptX → AAC → SBC`）；使用 LDAC 时可选码率模式（`ABR` 自适应、`HQ` 990 kbps、`SQ` 660 kbps、`MQ` 330 kbps），耳机支持时可在线热切换。
- **自动关闭蓝牙**：空闲无连接达到设定时长后自动关闭蓝牙射频省电。
- **忘记设备**：进入设备详情即可清除配对记录。

> 硬件 5 段 PEQ 仅作用于本机 CXD3778GF DAC，蓝牙输出时自动旁路。

## 作为蓝牙接收器使用（A2DP Sink）

1. 前往 `设置 → 蓝牙 → 蓝牙接收` 并开启接收模式。
2. 在手机或电脑的蓝牙列表配对并连接 Walkman。
3. 外部音频将通过 Walkman 耳机口输出；若同时播放本机音乐，按音量键呼出三推子混音弹窗即可分别调节本地与蓝牙音量。

## 蓝牙编解码器与本地可选扩展包

### 内置编码与可选扩展包

为保证公开构建与 GitHub Releases 固件在开源许可和专利边界上的合规性，musicOS 将蓝牙编解码器拆分为**公开底包内置**与**用户本地自构建扩展包**两层：

| 编解码器 | 蓝牙发射（A2DP Source） | 蓝牙接收（A2DP Sink） | 获取方式 |
|---|---|---|---|
| **SBC** | 内置 | 内置 | 公开底包默认包含 |
| **LDAC** | 内置（上游 AOSP Apache-2.0 编码器 + ABR） | 可选（`--ldac-dec`） | 发射内置；接收需安装本地扩展包 |
| **AAC** | 可选（`--aac`） | 可选（`--aac`） | 本地扩展包（FDK-AAC 2.0.3） |
| **aptX / aptX HD** | 可选（`--aptx`） | 可选（`--aptx`） | 本地扩展包（`libfreeaptx` 0.2.2） |

> **个人自用提示**：项目官方不预编译、不分发上述可选编解码器二进制包。自行编译包含 Fraunhofer FDK-AAC 的扩展包仅限个人在自有设备上使用，切勿公开再分发链接了 FDK-AAC 与 GPL 库（如 BlueZ `libbluetooth`）的二进制产物。

### 自行编译扩展包

[musicOS 仓库](https://github.com/musicOS-for-walkman/musicOS) 提供了独立构建脚本 `scripts/build-codec-addon.sh`，会直接复用 GHCR 预构建的 Buildroot 基础镜像，仅编译你勾选的编码库与 BlueALSA 4.3.1，整个过程约 **30 秒**，无需从头构建完整系统镜像。

**方式一：Docker 快速构建（推荐）**

```sh
git clone https://github.com/musicOS-for-walkman/musicOS.git
cd musicOS

# 按需自由组合 --aac、--ldac-dec、--aptx
./scripts/build-codec-addon.sh --aac --ldac-dec --aptx --out ./bluealsa.tar.gz
```

**方式二：复用本地 Buildroot 构建目录（无需 Docker）**

```sh
./scripts/build-codec-addon.sh --aac --ldac-dec --aptx \
  --local-out out/musicos-wm1a --dl-dir build/dl --out ./bluealsa.tar.gz
```

生成的 `bluealsa.tar.gz`（约 1 MB）在同一 `BUILDROOT_VERSION` 下通用于 **NW-ZX300A** 与 **NW-WM1A**。

### 安装扩展包

#### 方式 A：通过 USB 大容量存储直接放入（无需 SSH）

1. 将 Walkman 连接电脑，在设备上进入 `设置 → USB 模式 → USB 大容量存储`。
2. 在内部存储盘符（对应设备 `/contents`）下创建 `musicOS/addons/` 目录，将编译好的压缩包复制并命名为：
   ```text
   musicOS/addons/bluealsa.tar.gz
   ```
3. 安全弹出磁盘并退出 USB 大容量存储（若在开机菜单 UMS 模式下拷入，则正常开机进入 musicOS）。
4. 出于安全考虑，设备**不会**在开机时静默安装扩展包。主界面检测到 `musicOS/addons/bluealsa.tar.gz` 后会弹出确认框，询问**继续安装**或**取消并删除**：
   - 选择**继续安装**后，设备会调用 `S41bluealsa apply-install` 校验压缩包安全性（体积 ≤ 8 MiB、禁止符号链接与路径穿越）及 `BUILDROOT_VERSION` ABI 版本，通过后原子安装到 `/opt3/musicOS/addons/bluealsa/`、将原文件重命名为 `bluealsa.tar.gz.installed` 并立即重启 `bluealsa` 生效（无需重启设备）。若校验失败，原文件会被重命名为 `bluealsa.tar.gz.rejected`，失败原因记录在同目录 `bluealsa.tar.gz.log` 中。
   - 选择**取消并删除**则中止安装并删除该 `bluealsa.tar.gz` 文件。

<div class="shot-row">
  <figure>
    <img src="/images/bt-addon-install-zh.png" alt="蓝牙编解码扩展包安装确认弹窗" />
    <figcaption>检测到 <code>musicOS/addons/bluealsa.tar.gz</code> 时在主界面弹出的安装确认框。</figcaption>
  </figure>
  <figure>
    <img src="/images/bt-addon-remove-zh.png" alt="蓝牙编解码扩展包卸载确认弹窗" />
    <figcaption>检测到 <code>musicOS/addons/bluealsa.remove</code> 时在主界面弹出的卸载确认框。</figcaption>
  </figure>
</div>

#### 方式 B：通过 SSH 直接安装（立即生效，无需重启）

```sh
ssh root@<walkman-ip> \
  'mkdir -p /opt3/musicOS/addons/bluealsa && gzip -dc | tar -xof - -C /opt3/musicOS/addons/bluealsa && /etc/init.d/S41bluealsa restart' \
  < ./bluealsa.tar.gz
```

### 查看状态、OTA 持久化与卸载

- **机内查看状态**：前往 **`设置 → 关于本机 → 蓝牙编解码器`**，可查看当前处于「内置」、「扩展包」（及具体已生效编码列表）或「已回退内置」状态；同时 `设置 → 蓝牙 → 蓝牙编码` 会自动同步显示新增的编码选项。
- **跨 A/B OTA 升级保留**：扩展包安装在独立可写分区 `/opt3/musicOS/addons/bluealsa/`，常规 rootfs 升级后会自动保留生效。若未来某次升级更新了 Buildroot ABI 版本或扩展包启动异常，`S41bluealsa` 会自动安全回退到内置 `bluealsa`（`SBC` + `LDAC` 发射），蓝牙不会失效；只需基于新版基础镜像重新编译一次扩展包覆盖安装即可。
- **卸载扩展包**：
  - 无需 SSH：在内部存储 `musicOS/addons/` 下新建空文件 `bluealsa.remove`，退出 USB 大容量存储（或开机进入主界面）后在弹窗中选择**继续卸载**即可立即生效（选择**取消并删除**则会保留扩展包并删除该标记文件）。
  - SSH 方式：`rm -rf /opt3/musicOS/addons/bluealsa && /etc/init.d/S41bluealsa restart`。
