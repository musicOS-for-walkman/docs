# 激活 Root ADB

获取原厂系统的 Root ADB 是执行在线备份（`backup.sh`）最省事的方式。

## 原厂系统的 ADB 机制

NW-ZX300A 与 NW-WM1A 的原厂 `p8` ramdisk 里**本来就内置了 `adbd`**，且 `default.prop` 配置为：

```ini
ro.secure=0
ro.debuggable=1
persist.sys.usb.config=adb
```

也就是说，只要 ADB 通道打开，`adb shell` 默认就是 `uid=0 (root)`，且 SELinux 关闭，不需要额外提权漏洞。

平时插电脑看不到 ADB，是因为 Sony UI 启动后会按设置把 USB gadget 切换为大容量存储模式（`054c:0bc0`）。

## 开启方式

### 方式一：通过系统自带的 `diag` 诊断测试模式（推荐）

纯净原厂系统本身就内置了带 **Root ADB** 的诊断测试模式，**无需电脑端专用工具，也无需刷入任何 UPG 开启包**，仅靠机身按键组合即可进入：

1. 设备正常开机进入原厂 Sony 系统。
2. 点击屏幕右下角**菜单**（工具箱图标）→ **设置**，向下滚动进入 **设备信息**（英文界面为 **Settings → Other → Unit Information**）。
3. 停留在**设备信息**界面，将机身侧面的物理 **HOLD** 开关拨到**开启（锁定）**状态。
4. 按严格顺序依次按下机身侧面按键：
   - **`Vol+` × 5** → **`Vol-` × 5** → **`Prev（上一曲）` × 3** → **`Play/Pause（播放/暂停）` × 1** → **`Next（下一曲）` × 3**
5. 将物理 **HOLD** 开关拨回**关闭（解锁）**状态。
6. 设备会自动重启并进入测试模式，此时已开启 **Root ADB**；插上 USB 线即可通过 `adb devices` / `adb shell id` 验证连接。

<div class="shot-row">
  <figure>
    <img src="/images/stock-diag-menu-zh.png" alt="原厂右下角菜单中点击设置" />
    <figcaption>1. 点击右下角菜单图标，选择<strong>设置</strong>。</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-settings.png" alt="原厂设置底部进入设备信息（Unit Information）" />
    <figcaption>2. 滚动到底部，点击<strong>设备信息</strong>（<code>Unit Information</code>）。</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-unit-info.png" alt="原厂设备信息界面" />
    <figcaption>3. 在<strong>设备信息</strong>页打开 <strong>HOLD</strong>，依次按下组合键后关闭 <strong>HOLD</strong> 触发重启。</figcaption>
  </figure>
  <figure>
    <img src="/images/stock-diag-home.png" alt="重启后进入的 Diagnosis APP 首页" />
    <figcaption>4. 自动重启后进入 <strong>Diagnosis APP</strong> 首页，此时已可通过 USB 连接 Root ADB。</figcaption>
  </figure>
</div>

::: tip 可选：在正常原厂系统中持久化开启 ADB
进入测试模式拿到 Root ADB 后，可直接执行 `backup.sh` 备份全机。如果也希望重启回正常原厂系统后继续保留 ADB，只需在测试模式里执行一次 `/system/vendor/sony/bin/AdbEnabler`（见下方方式二）。
:::

#### `diag` 菜单基本操作与正常退出方法

进入 `Diagnosis APP` 后，通过机身侧面实体键操作：

- **音量键（`Vol+` / `Vol-`）**：上下移动高亮选项。
- **播放键（`Play/Pause`）**：确认 / 进入当前选项。
- **上下曲键（`Prev` / `Next`）**：修改当前选项的值。
- **开关一次 `HOLD`**：返回上级菜单。

举例来说，想要退出 `diag` 模式并正常重启回原厂系统：

1. 使用音量键将高亮选项切换到 **`Reboot`**，按播放键确认。
2. 选择 **`Reboot (normal)`** 并确认。
3. 此时屏幕会显示 **`[WAIT]`**。
4. 按**下一曲键（`Next`）**将选项切换为 **`[OK]`**。
5. 再按**播放键（`Play/Pause`）**确认，设备就会自动重启回到正常原厂系统。

### 方式二：原厂自带的持久化开关（`AdbEnabler`）

Sony 系统分区里自带两个切换脚本：

```bash
/system/vendor/sony/bin/AdbEnabler    # 设置 persist.sys.sony.icx.adb=1
/system/vendor/sony/bin/AdbDisabler   # 设置 persist.sys.sony.icx.adb=0
```

属性保存在 `/data/property/persist.sys.sony.icx.adb` 中，**完全可逆，不需要修改 `/system/build.prop`，也不需要刷定制内核**。开启并重启后，设备 USB ID 变为 `054c:0b8b`（ADB），同时保留完整原厂 UI、看门狗和服务。

### 不同固件起点的实操路径

| 设备当前状态 | 获取 ADB 的方式 |
|---|---|
| 已刷第三方 CFW（如 Walkman One）或 `userdebug` 固件 | 通常已默认开启 Root ADB，插线执行 `adb devices` 即可确认 |
| 纯净原厂固件（如 WM1A 3.02 / ZX300A 2.02） | **最省事**：按上方**方式一**在设备信息页配合 HOLD 组合键直接进入原厂 `diag` 测试模式（零额外工具）。也可通过社区工具（如基于 `scsitool` / UPG 的 ADB 开启包或 LLUSBDAC 安装器）写入 `persist.sys.sony.icx.adb=1`，或直接走 [Preloader 模式](../backup-recovery/recovery.md#_2-preloader-模式-主力救砖通道)备份分区 |

## 验证连接

插上 USB 线后在主机执行：

```bash
adb devices
adb shell id
adb shell getprop ro.product.model
```

看到 `uid=0(root)` 即说明就绪，可以继续进行[全机备份](../backup-recovery/backup.md)。

## 原厂 ADB 环境的已知限制

在原厂系统下跑命令行工具时，注意以下几个实测限制（均已在 musicOS 提供的 `backup.sh` / `restore.sh` 中规避，手工敲命令时切勿踩坑）：

- **`adb pull` 有 4 GiB 上限**：老版 sync 协议使用 32 位长度字段，拉取 ≥ 4 GiB 文件会静默截断，不能直接拉整块 `p29`（`/contents`）。
- **`adb exec-out` 不可用**：会直接报 `error: closed`；`adb forward` 转发速率仅约 125 KB/s。
- **默认 `dd` 是受限的 toolbox 版本**：不识别 `bs=1M`（会当成 1 字节），且 `seek` 超过 2 GiB 会失败；涉及大偏移必须改用 `busybox dd`。
- **缺少常用 GNU 选项**：原厂没有 `sha256sum`，`rm` 不支持 `-f`（需用 `busybox rm -f`）。
