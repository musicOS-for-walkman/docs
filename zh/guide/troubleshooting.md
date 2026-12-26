# 常见问题排查

## 启动与刷机问题

| 现象 | 常见原因 | 解决方法 |
|---|---|---|
| `bootui` 中 Slot-A / Slot-B 显示 `missing` | `p27`（`/opt3/musicOS/`）下还没有 `rootfs-a.ext4` / `rootfs-b.ext4` | 将校验通过的镜像写入 `/opt3/musicOS/rootfs-a.ext4`（见[首次安装指南](first-installation.md#第四步-构建并将-rootfs-写入-p27)） |
| 选了 musicOS 槽位却自动重启回了 Sony | 早期启动挂死触发了 WDT 救援标记（`boot.once=sony`） | 在 `bootui` 进入 **`Boot log`** 查看具体报错行，或切换另一个 A/B 槽位 |
| `flash_tool` 抓不到 Preloader（`0e8d:2000`） | 命令启动晚于插线、缺 udev 规则或 `ModemManager` 抢占接口 | **先运行 `flash_tool` 再插线**（窗口仅 1 秒），核对 `/etc/udev/rules.d/99-walkman.rules`，取出 SD 卡后重试 `音量-` + `播放/暂停` |
| 整段恢复后内核看不到 `p26`–`p29` | 合成 `firmware_area.img` 时漏传 `--skeleton`，EBR 空隙被清零 | 传入同布局基座镜像重新合成（见[全机备份](../backup-recovery/backup.md#_2-合成整段救砖镜像-firmware-area-img)） |

<div class="shot-row">
  <figure>
    <img src="/images/bootui-menu.png" alt="bootui 菜单与底部日志区" />
    <figcaption>遇到启动失败时，优先查看 <code>bootui</code> 底部日志预览或进入 <code>Boot log</code> 完整排查。</figcaption>
  </figure>
</div>

## USB、存储与无线问题

| 现象 | 常见原因 | 解决方法 |
|---|---|---|
| 运行时 UMS 导出内部存储变成**只读** | 仍有后台进程持有 `/contents` 下的文件句柄 | 停止播放/Web 同步后重试，或改用 `bootui` 独立 `UMS mode` |
| 唤醒或重插线后 ADB 无响应 | 休眠后 MTK USB gadget 状态卡住 | 拔插一次 USB 线（`S92usb` 在空闲时自动重置 OTG `0 → 1`），或改用[无线 SSH](wifi-ssh.md) |
| Wi-Fi 连不上路由器 | 连到了 5 GHz、纯 WPA3-SAE 或 802.1X 企业网 | 改连 2.4 GHz 开放网络或 WPA/WPA2-PSK |
| AirPlay 搜不到 HomePod / 音箱 | 跨 VLAN/子网或开启了 AP 客户端隔离 | 将 Walkman 与音箱放在同一局域网段并放行 mDNS 组播 |
| USB DAC 播放有轻微爆音/断续 | 主机 USB 调度抖动超过当前缓冲 | 点击 USB DAC 页右上角齿轮，将延迟调大到 `40 ms` 或 `80 ms` |

## 收集完整排障日志包

提交 Issue 前，可通过 ADB 一键收集日志：

```bash
cd musicOS
./scripts/collect-debug-log.sh --tag short-issue-name
```

脚本会打包 `player.log`、`power.log`、`usb.log`、`rootfs.log`、`hang-*.log`、`dmesg`、`last_kmsg` 以及蓝牙/USB 状态快照；也可直接在设备上的 `设置 → 关于本机 → 高级设置 → 日志` 浏览近期日志。
