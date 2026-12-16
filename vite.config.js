import { defineConfig } from 'vite'

export default defineConfig({
  base: '/scada-from-zero/',
  server: { port: 5175 },
  build: { target: 'es2022' },
})
