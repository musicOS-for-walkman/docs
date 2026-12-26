# bootui 启动菜单与 UMS 模式

`bootui` 是运行在 `p8` initramfs 阶段的原生 EGL/fbdev 文本启动菜单与救援控制台，支持 **480×800（ZX300A）** 与 **480×854（WM1A）**。

## 菜单项与操作

开机后自动进入 10 秒倒计时，默认高亮上次选中的目标（记录在 `/contents/musicOS/boot.default`）：

| 菜单项 | 作用 |
|---|---|
| `musicOS Slot-A` | 启动 A 槽 rootfs（镜像缺失时显示 `(missing)`） |
| `musicOS Slot-B` | 启动 B 槽 rootfs |
| `Sony Walkman` | 写入 `boot.once=sony` 并重启交还原厂 `/init.real` |
| `Boot log` | 合并查看历史 `/contents/musicOS/boot.log` 与本次 `/tmp/boot.log` |
| `UMS mode` | 进入独立 USB 大容量存储模式（不启动任何系统） |
| `Shutdown` | 同步后执行关机 |

- **交互方式**：直接触屏点击，或用侧边 `音量+`/`音量-` 移动光标、`播放/暂停` 确认（任何操作都会取消 10 秒倒计时）。
- **HOLD 键说明**：HOLD 不再用于决定启动目标，仅作为普通硬件开关状态保留。
- **日志排障**：`bootui` 自身日志写入 `/contents/musicOS/bootui.log`（`/contents` 卸载期间回退到 `/tmp/bootui.log`）。

---

## 独立 UMS 模式（救援与大文件传输）

`UMS mode` 允许在**不启动 Sony 也不启动 musicOS** 的情况下，通过 USB Mass Storage 把设备存储暴露给电脑，适合灌装大量无损曲库或在系统故障时离线修复分区。

### 可导出设备与 LUN 映射

| 勾选项 | 对应块设备 | 默认权限 | 说明 |
|---|---|---|---|
| `Internal storage` | `mmcblk0p29`（`/contents`） | 可写（`ro=0`） | 仅暴露音乐存储分区 |
| `Whole eMMC` | `mmcblk0`（整块闪存） | **可写（红字警告）** | 主机写入立即生效、无任何保护；与 `Internal storage` 互斥 |
| `SD card` | `mmcblk1`（整张 SD 卡） | 可写（`ro=0`） | 导出外置 microSD 卡 |

默认全部不勾选，必须手动勾选后点击 `Enable USB LUN` 才会激活。

### 内置防呆与挂载安全机制

为了避免主机与设备同时挂载同一文件系统导致损坏，`bootui` 强制执行以下保护：

1. **导出前强制卸载**：
   - 导出 `p29` 前先 `umount /contents`，卸不掉直接拒绝激活并回滚。
   - 导出整块 eMMC 前额外强制卸载 `/opt3`（`p27`，槽位与配置所在），卸不掉同样拒绝激活。
2. **`/system` 只读提示**：`bootui` 进程自身映射了 `/system/lib` 下的 Mali EGL 库，因此整盘模式下 `/system` 无法卸载。界面会以红字常驻提示 `p19 /system stays mounted (ro): do not write it`——**切勿在主机侧修改 `p19`**。
3. **激活期锁定离开**：USB LUN 激活后，复选框冻结、`Back` 按钮禁用，防止带着未断开的 LUN 进入 `switch_root`。必须先在电脑端安全弹出磁盘，再点击 `Stop UMS mode`。
4. **退出后重挂校验**：`Stop` 会重新挂载 `/contents` 与 `/opt3` 并校验 `/proc/mounts`；若重挂失败，`Back` 会保持禁用，可再次点击 `Stop` 重试。
