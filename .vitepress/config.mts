import { join } from 'node:path'
import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'
import { fetchDemo } from '../scripts/fetch-demo.mjs'
import { fetchP8Overlay } from '../scripts/fetch-p8-overlay.mjs'

const enSidebar = [
  {
    text: 'Overview & Support',
    items: [
      { text: 'Project Overview', link: '/overview/' },
      { text: 'Device & Feature Matrix', link: '/overview/device-support' },
      { text: 'FAQ & Licensing', link: '/overview/faq' },
    ],
  },
  {
    text: 'User Guide',
    items: [
      { text: 'First Installation', link: '/guide/first-installation' },
      { text: 'WebUSB Installer', link: '/tools/web-installer' },
      { text: 'Music Library & Playback', link: '/guide/music-library-playback' },
      { text: 'Sound Effects & DSP', link: '/guide/sound-effects-dsp' },
      { text: 'Bluetooth Pairing', link: '/guide/bluetooth-pairing' },
      { text: 'Wi-Fi & SSH', link: '/guide/wifi-ssh' },
      { text: 'AirPlay', link: '/guide/airplay' },
      { text: 'USB DAC & UMS', link: '/guide/usb-dac-ums' },
      { text: 'Web UI & MCP', link: '/guide/web-ui-mcp' },
      { text: 'Power & Battery', link: '/guide/power-battery' },
      { text: 'Troubleshooting', link: '/guide/troubleshooting' },
    ],
  },
  {
    text: 'Modding & Preparation',
    items: [
      { text: 'Host Setup & Tools', link: '/modding/host-setup' },
      { text: 'Enabling Root ADB', link: '/modding/enable-adb' },
      { text: 'Stock Firmware & UPG', link: '/modding/stock-firmware' },
    ],
  },
  {
    text: 'Backup & Recovery',
    items: [
      { text: 'Full Backup & Verification', link: '/backup-recovery/backup' },
      { text: 'Recovery & Unbricking', link: '/backup-recovery/recovery' },
    ],
  },
  {
    text: 'Bootloader & Dual Boot',
    items: [
      { text: 'p8 Initramfs Boot Layer', link: '/bootloader/' },
      { text: 'bootui Menu & UMS Mode', link: '/bootloader/bootui' },
      { text: 'Online initrd Patcher', link: '/tools/p8-patcher' },
    ],
  },
  {
    text: 'musicOS',
    items: [
      { text: 'Building, Flashing & Rollback', link: '/musicos/install' },
      { text: 'Playback, Frontends & Audio', link: '/musicos/playback-audio' },
      { text: 'Audio Pipeline & Routing', link: '/musicos/audio-pipeline' },
      { text: 'Connectivity & Network', link: '/musicos/connectivity' },
      { text: 'Power & Storage Layout', link: '/musicos/power-storage' },
      { text: 'Architecture & IPC', link: '/musicos/architecture-ipc' },
      { text: 'Building a Custom UI', link: '/musicos/custom-ui' },
      { text: 'Building a DSP Provider', link: '/musicos/custom-dsp' },
    ],
  },
  {
    text: 'Hardware Reference',
    items: [
      { text: 'SoC, Boot Chain & Devices', link: '/hardware/platform-and-bootchain' },
      { text: 'Partitions, EBR & Boot Logo', link: '/hardware/partitions' },
      { text: 'Subsystems & 3.10 Limits', link: '/hardware/subsystems' },
    ],
  },
]

const zhSidebar = [
  {
    text: '总览与支持状态',
    items: [
      { text: '项目简介与架构', link: '/zh/overview/' },
      { text: '设备与功能支持矩阵', link: '/zh/overview/device-support' },
      { text: '常见问题与许可边界', link: '/zh/overview/faq' },
    ],
  },
  {
    text: '使用指南（User Guide）',
    items: [
      { text: '首次安装指南', link: '/zh/guide/first-installation' },
      { text: 'WebUSB 在线安装器', link: '/zh/tools/web-installer' },
      { text: '曲库与播放', link: '/zh/guide/music-library-playback' },
      { text: '音效与 DSP', link: '/zh/guide/sound-effects-dsp' },
      { text: '蓝牙配对与收发', link: '/zh/guide/bluetooth-pairing' },
      { text: 'Wi-Fi 与无线 SSH', link: '/zh/guide/wifi-ssh' },
      { text: 'AirPlay 投送', link: '/zh/guide/airplay' },
      { text: 'USB 声卡与大容量存储', link: '/zh/guide/usb-dac-ums' },
      { text: 'Web 管理台与 MCP', link: '/zh/guide/web-ui-mcp' },
      { text: '电源与电池', link: '/zh/guide/power-battery' },
      { text: '常见问题排查', link: '/zh/guide/troubleshooting' },
    ],
  },
  {
    text: '前置准备（Mod 指南）',
    items: [
      { text: '主机环境与工具', link: '/zh/modding/host-setup' },
      { text: '激活 Root ADB', link: '/zh/modding/enable-adb' },
      { text: '原厂固件与 UPG 通道', link: '/zh/modding/stock-firmware' },
    ],
  },
  {
    text: '备份与救砖',
    items: [
      { text: '全机备份与校验', link: '/zh/backup-recovery/backup' },
      { text: '变砖分级与恢复', link: '/zh/backup-recovery/recovery' },
    ],
  },
  {
    text: '引导与双启动',
    items: [
      { text: 'p8 initramfs 引导层', link: '/zh/bootloader/' },
      { text: 'bootui 菜单与 UMS 模式', link: '/zh/bootloader/bootui' },
      { text: '在线 initrd 补丁工具', link: '/zh/tools/p8-patcher' },
    ],
  },
  {
    text: 'musicOS',
    items: [
      { text: '构建、刷槽与回滚', link: '/zh/musicos/install' },
      { text: '播放、前端与硬件音频', link: '/zh/musicos/playback-audio' },
      { text: '音频路由与信号链', link: '/zh/musicos/audio-pipeline' },
      { text: '连接与网络服务', link: '/zh/musicos/connectivity' },
      { text: '电源管理与存储布局', link: '/zh/musicos/power-storage' },
      { text: '系统架构与前后端通信', link: '/zh/musicos/architecture-ipc' },
      { text: '自制 UI 前端指南', link: '/zh/musicos/custom-ui' },
      { text: '开发 DSP 音效插件', link: '/zh/musicos/custom-dsp' },
    ],
  },
  {
    text: '硬件参考百科',
    items: [
      { text: 'SoC、启动链与机型对比', link: '/zh/hardware/platform-and-bootchain' },
      { text: '分区表、EBR 空隙与 Logo', link: '/zh/hardware/partitions' },
      { text: '硬件子系统与内核约束', link: '/zh/hardware/subsystems' },
    ],
  },
]

const config = withMermaid(defineConfig({
  title: 'Walkman Linux / musicOS',
  description: 'Hardware documentation, recovery guides, bootui, and musicOS for Sony MT8590 Walkman players',
  cleanUrls: true,
  srcExclude: ['README.md'],
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    ['link', { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' }],
    ['meta', { property: 'og:image', content: 'https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: 'https://media.musicos.ntzyz.io/DSC03657/musicos-walkman-hero-16x9.jpg' }],
  ],

  themeConfig: {
    outline: { level: [2, 3] },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/musicOS-for-walkman' },
    ],
    search: {
      provider: 'local',
      options: {
        locales: {
          zh: {
            translations: {
              button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
              modal: {
                noResultsText: '未找到相关结果',
                resetButtonTitle: '清除查询',
                footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
              },
            },
          },
        },
      },
    },
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      themeConfig: {
        nav: [
          { text: 'User Guide', link: '/guide/first-installation' },
          { text: 'Live Demo', link: '/demo/', target: '_blank', rel: 'external' },
          { text: 'Support Matrix', link: '/overview/device-support' },
          { text: 'Backup & Recovery', link: '/backup-recovery/backup' },
          { text: 'musicOS', link: '/musicos/install' },
          { text: 'Hardware', link: '/hardware/platform-and-bootchain' },
        ],
        sidebar: enSidebar,
      },
    },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'Walkman Linux / musicOS',
      description: 'Sony MT8590 Walkman 硬件文档、备份救砖、bootui 与 musicOS 开源系统指南',
      themeConfig: {
        nav: [
          { text: '使用指南', link: '/zh/guide/first-installation' },
          { text: '在线体验', link: '/demo/?lang=zh', target: '_blank', rel: 'external' },
          { text: '支持矩阵', link: '/zh/overview/device-support' },
          { text: '备份与救砖', link: '/zh/backup-recovery/backup' },
          { text: 'musicOS', link: '/zh/musicos/install' },
          { text: '硬件参考', link: '/zh/hardware/platform-and-bootchain' },
        ],
        sidebar: zhSidebar,
        outline: { label: '本页目录', level: [2, 3] },
        docFooter: { prev: '上一页', next: '下一页' },
        returnToTopLabel: '回到顶部',
        sidebarMenuLabel: '菜单',
        darkModeSwitchLabel: '主题',
      },
    },
  },

  mermaid: {
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
    },
  },

  async buildEnd(siteConfig) {
    await fetchDemo(join(siteConfig.outDir, 'demo'))
    await fetchP8Overlay(join(siteConfig.outDir, 'p8-overlay'))
  },
}))

// Under pnpm strict node_modules, vitepress-plugin-mermaid's bare optimizeDeps
// entries fail to resolve, leaving CJS deps like dayjs unbundled in dev mode.
if (config.vite?.optimizeDeps) {
  config.vite.optimizeDeps.include = [
    'mermaid',
    'mermaid > @braintree/sanitize-url',
    'mermaid > dayjs',
    'mermaid > cytoscape',
    'mermaid > cytoscape-cose-bilkent',
  ]
}

export default config
