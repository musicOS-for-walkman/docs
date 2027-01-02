# 曲库与播放

## 导入音乐

将音频文件放到以下任意目录即可被扫描入库：

- **内部存储（`p29`）**：`/contents/Music`
- **外置 microSD 卡**：`/contents_ext/MUSIC`（可在 `设置 → 存储与音乐库` 开启自动挂载）

支持格式：**FLAC、ALAC、AAC-LC、MP3、WAV、OGG、Opus**。

- **播放列表**：在曲库目录放入标准 `.m3u` 文件，在曲库页或 `设置 → 存储与音乐库` 触发刷新。
- **忽略文件夹**：在不想扫描的目录内新建空文件 `.musicos_rc`（或在 `设置 → 存储与音乐库 → 已忽略的文件夹` 管理）。
- **大批量灌歌**：几十 GB 无损曲库推荐走 [USB 大容量存储](usb-dac-ums.md#usb-大容量存储-ums)；日常增量同步推荐走 [Web 管理台与 MCP](web-ui-mcp.md)。

## 主页、队列与硬件 EQ

默认前端 `musicos-shell` 的主页由上方播放卡和下方可自定义排序/隐藏的快捷入口网格（默认展示 `播放列表`、`音乐库`、`文件`、`蓝牙`、`可视化`、`设置`，下拉还有 `声音`、`USB DAC`、`USB 存储`、`API & MCP` 等入口）组成：

- **上下拉动**：在播放区上下滑动可切换大封面展开态或迷你控制栏。
- **音量与耳机口**：点状态栏音量或按侧边音量键呼出音量弹窗（`0..120` 硬件 DAC 步进）。插入 **4.4 mm BTL** 或 **3.5 mm SE** 自动切换路由与记忆增益，拔出自动暂停播放。
- **硬件 5 段 PEQ**：进入 `声音 → 均衡器`，可按频段调整频率、增益、Q 值与滤波器形状、按耳机保存多套档案，并直接写入 CXD3778GF 硬件 tone RAM。

<div class="shot-row">
  <figure>
    <img src="/images/home-compact-zh.png" alt="musicOS 默认主页" />
    <figcaption>默认主页：上方正在播放控制区 + 下方快捷入口网格。</figcaption>
  </figure>
  <figure>
    <img src="/images/now-playing-zh.png" alt="正在播放队列页" />
    <figcaption>当前播放队列列表，带专辑封面缩略图与当前曲目高亮。</figcaption>
  </figure>
  <figure>
    <img src="/images/eq-pro-zh.png" alt="硬件 5 段参数均衡器" />
    <figcaption>硬件 5 段参数 EQ：实时频响曲线、分频段调节与耳机档案切换。</figcaption>
  </figure>
</div>

## 切换到 Classic 风格前端

系统内置了极简听歌前端 **`musicos-ui-classic`**（上半区 4:3 视窗 + GLES2 3D Cover Flow，下半区虚拟 Click Wheel）：

- 可在设置中与默认前端**不断音热切换**。
- 既可用下半区转盘操控，也可直接在屏幕上触控滑动与点选列表。
- Classic 前端隐藏了 Wi-Fi、蓝牙、PEQ、UMS 等重硬件设置，需要调整时在菜单中选 **`Switch to musicOS`** 即可热切回默认壳。

<div class="shot-row">
  <figure>
    <img src="/images/classic-main.png" alt="Classic 前端主界面" />
    <figcaption><code>musicos-ui-classic</code> 上下双区分屏主菜单与虚拟 Click Wheel。</figcaption>
  </figure>
</div>
