import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import P8Patcher from './P8Patcher.vue'
import WebInstaller from './WebInstaller.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('P8Patcher', P8Patcher)
    app.component('WebInstaller', WebInstaller)
  },
} satisfies Theme
