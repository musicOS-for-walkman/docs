# 首次安装指南

本文面向第一次上手 **NW-ZX300A** 或 **NW-WM1A** 的用户，按从零到首次进入 musicOS 的线性顺序串起全部必要步骤，不必在各技术章节间来回跳转。请严格按顺序执行，切勿跳过备份。

::: tip 零命令行安装（Chromium WebUSB）
如果不想在电脑上安装 `adb`、`zig` 或 Python，可直接在 Walkman 上进入原厂 `diag` 模式后打开 **[WebUSB 在线安装器](../tools/web-installer.md)**（Chrome / Edge / Brave），在浏览器中一站式完成备份抓取、`p8` 补丁刷写与 `p27` Rootfs 写入。
:::

```mermaid
flowchart LR
    S1["1. 主机工具与 ADB"] --> S2["2. 全机备份与演练"]
    S2 --> S3["3. 刷入 p8（bootui）"]
    S3 --> S4["4. 写入 p27 Rootfs"]
    S4 --> S5["5. 首次启动"]
```

## 动手前准备清单

- **支持的机型**：Sony **NW-ZX300A** 或 **NW-WM1A**，电量 **≥ 50%**，初次刷写前先取出 microSD 卡。
- **可靠的线缆与接口**：状态良好的 WM-Port 数据线，直连电脑主板 USB 口（避免松动延长线或无供电 Hub）。
- **Linux 主机工具**：`adb`、`python3`、`flash_tool` + `DA.bin`、`cpio`、`gzip`（若不使用 CI 预构建镜像而是本地从源码完整编译 Buildroot rootfs，另需 `make`、`zig` 及约 8 GB 可用磁盘空间）。
- **udev 权限**：已为 Sony（`054c`）与 MediaTek（`0e8d`）配置免 root 读写规则（规则原文见[主机环境与工具](../modding/host-setup.md)）。

---

## 第一步：确认原厂 Root ADB 可用

1. 插上 USB 线，在主机执行 `adb shell id`，确认返回 `uid=0(root)`。
2. 如果设备当前是未开启 ADB 的纯净原厂系统，可以直接通过原厂自带的 **`diag` 诊断测试模式**（设备信息页 + HOLD 按键组合）进入 Root ADB，或开启持久化属性 `persist.sys.sony.icx.adb=1`（详细步骤与截图见[激活 Root ADB](../modding/enable-adb.md)）。
3. 如果设备此前刷过 Walkman One 且希望先退回纯净原厂再开始，请按顺序执行 **StockRevert → Sony 官方更新器**（详见[原厂固件与 UPG 通道](../modding/stock-firmware.md)）。

---

## 第二步：全机备份 + 5 分钟救砖演练

::: danger 必过检查点
在 `verify.sh` 输出 **0 problem(s)** 且将备份拷贝到电脑之外的存储介质前，**严禁刷写任何分区**。单机校准分区（`pro_info`、`nvram`、`nvp`、`seccfg`、`boot0`）无法从其他机器补救。
:::

1. 在原厂系统下抓取全部 28 个固件分区与引导头：
   ```bash
   cd musicOS/tools/recovery
   OUT=/path/to/my-walkman-backup ./backup.sh
   ./verify.sh /path/to/my-walkman-backup
   ```
2. 趁机器健康时实测一次 Preloader 通道：
   - 先在主机敲好等待命令：`flash_tool -d DA.bin -a 0x0 -l 0x400000 -D test_head.bin`；
   - Walkman 彻底关机，按住 **`音量-` + `播放/暂停`** 不放并插入 USB；
   - 确认读取成功，且 MD5 与备份里的 `disk_head.img` 一致。
3. 如需整段一键救砖镜像，按[全机备份与校验](../backup-recovery/backup.md)合成 `firmware_area.img`。

---

## 第三步：构建并刷入 `p8`（`bootui`）

此步只替换 `p8` 的 ramdisk 以获得 `bootui` 启动菜单，保留原厂内核、`/system` 与 `/data`。

::: tip 使用浏览器本地补丁工具或交给 Coding Agent
虽然第四步的 **rootfs 系统镜像**现在可以直接下载 CI 预构建产物，但 **`initrd`（`p8` 引导镜像）** 需要基于你本机备份的原厂 `bootimg.img` 重新解包合成，无法直接分发通用预构建包：
- **最省事的方式**：直接使用 **[在线 `initrd` 补丁工具](../tools/p8-patcher.md)**（100% 在浏览器本地内存处理，绝不上传你的固件镜像到任何服务器），无需安装 `zig` 或 `cpio` 即可生成 `boot-initramfs-*-16m.img`。
- **命令行 / Agent 方式**：也可以直接交给 **coding agent** 按下方仓库脚本完成原厂资产提取、`initrd` 构建、校验与刷写。
:::

```bash
cd musicOS

# NW-ZX300A（480×800）：
./scripts/fetch-device-assets.sh --p8 /path/to/my-walkman-backup/parts/bootimg.img
. .tmp/device-assets/env.sh
./initramfs/build.sh

# NW-WM1A（480×854）请使用 WM1A 自己的原厂 p8 与专用脚本：
# STOCK_BOOT=/path/to/wm1a-p8.img BASE_ROOT=/path/to/wm1a-rd ./scripts/build-initramfs-wm1a.sh
```

通过 Preloader 刷写 `p8`（先运行命令，再按住 `音量-` + `播放/暂停` 插线）：

```bash
flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R \
  -F musicOS/initramfs/out/boot-initramfs-16m.img
```

开机后即可看到 **`musicOS boot menu`**。此时尚未写入系统镜像，Slot-A 与 Slot-B 显示 `missing` 属于正常现象。

<div class="shot-row">
  <figure>
    <img src="/images/bootui-menu.png" alt="首次刷入 p8 后的 bootui 菜单界面" />
    <figcaption>刷入 <code>p8</code> 后首次开机画面：写入 <code>p27</code> 槽位镜像前，Slot-A / Slot-B 会显示 <code>missing</code>。</figcaption>
  </figure>
</div>

---

## 第四步：下载（或构建）并将 Rootfs 写入 `p27`

### 方式一：直接下载 CI 构建的 Rootfs（推荐）

不必在本地从头编译 Buildroot，可直接下载对应机型（**ZX300A** 或 **WM1A**）的 CI 预构建 rootfs（`rootfs-a.ext4.gz` / `rootfs-b.ext4.gz` 与 `.sha256`）：
- **[GitHub Releases](https://github.com/musicOS-for-walkman/musicOS/releases)**（正式发布版本）；或
- **[GitHub Actions（`rootfs.yml`）](https://github.com/musicOS-for-walkman/musicOS/actions/workflows/rootfs.yml)**（最新 CI 构建产物）。

核对 `.sha256` 后解压得到 `rootfs-a.ext4`（或推送 `.gz` 到设备端解压）即可用于下方写槽。注意 CI 目前只提供 rootfs 镜像，第三步的 **`initrd`（`p8`）** 仍需本地处理（也可一并交由 coding agent 自动完成 `initrd` 处理、rootfs 刷槽与校验）。

### 方式二：本地从源码构建 Rootfs

如需自行编译只读 Buildroot 系统镜像：

```bash
cd musicOS
make -C tools/eq
./scripts/buildroot.sh        # ZX300A -> out/musicos/images/
# ./scripts/buildroot.sh wm1a # WM1A   -> out/musicos-wm1a/images/
```

将生成的 `rootfs-a.ext4` 放入 `p27`（`/opt3/musicOS/`）并设为默认槽位：

1. 通过 ADB（或离线方式）将镜像放到 `/opt3/musicOS/rootfs-a.ext4`（建议同时复制一份到 `rootfs-b.ext4` 作为已知可用的备用槽）。
2. 写入默认启动目标并落盘：
   ```bash
   echo a > /contents/musicOS/boot.default && sync
   ```

（完整的双槽刷写与 SHA-256 校验命令见[构建、刷槽与回滚](../musicos/install.md)。）

---

## 第五步：首次启动与后续配置

重启设备，`bootui` 会自动高亮 `musicOS Slot-A` 并在 10 秒倒计时后进入系统（也可直接点击立即启动）。

进入系统后建议顺手完成：
1. 插回 microSD 卡，把音乐放入 `/contents/Music` 或 `/contents_ext/MUSIC` → 见[曲库与播放](music-library-playback.md)。
2. 前往 `设置 → 区域与时间` 设定时区（或连上 Wi-Fi 自动 NTP 对时）。
3. 按需阅读本指南其余页面，配对蓝牙耳机、开启 Wi-Fi / Web 管理台或配置硬件 5 段 EQ。
