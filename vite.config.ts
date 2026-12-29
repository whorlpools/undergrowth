import { defineConfig } from 'vite'
export default defineConfig({ base: './', build: { target: ['es2022', 'safari15', 'chrome107', 'firefox113'], chunkSizeWarningLimit: 1500, assetsInlineLimit: 0, rolldownOptions: { output: { codeSplitting: false, entryFileNames: 'assets/game-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } } } })
