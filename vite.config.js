import { defineConfig } from 'vite'

// Vite's dev server injects styles as inline <style> tags (and uses a WebSocket
// for HMR), which the production CSP blocks. Production builds ship an external
// CSS file and keep the strict CSP from index.html / vercel.json; relax only
// while serving with `vite dev`.
const devCsp = {
  name: 'dev-csp-relax',
  apply: 'serve',
  transformIndexHtml(html) {
    return html
      .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
  },
}

export default defineConfig({
  base: '/',
  server: { port: 5175 },
  build: { target: 'es2022' },
  plugins: [devCsp],
})
