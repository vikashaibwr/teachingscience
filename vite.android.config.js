import { defineConfig } from 'vite'

export default defineConfig({
  root: 'android-shell',
  publicDir: false,
  build: {
    outDir: '../android-web',
    emptyOutDir: true,
  },
})
