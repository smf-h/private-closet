import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // 相对路径同时适用于 GitHub Pages 的仓库子目录和根域名。
  base: './',
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    includeAssets: ['icon.svg', 'apple-touch-icon.png'],
    manifest: {
      id: './', name: '私享衣橱', short_name: '私享衣橱', lang: 'zh-CN',
      description: '记下喜欢的自己，只属于你的本地电子衣橱。',
      start_url: './', scope: './', display: 'standalone',
      theme_color: '#faf8f5', background_color: '#faf8f5',
      icons: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    workbox: {
      // 连同按需加载的 HEIC 解码器一并缓存，首次使用 HEIC 也可以离线。
      globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
      maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      cleanupOutdatedCaches: true,
      clientsClaim: true,
      navigateFallback: 'index.html',
    },
  })],
})
