// Security header parity + strictness: the meta CSP shipped in index.html and
// the header CSP served by Vercel must be identical and free of unsafe-inline.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const cspFromHtml = () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const m = html.match(/http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/)
  return { html, csp: m?.[1] ?? '' }
}
const cspFromVercel = () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  const headers = cfg.headers.find(h => h.source === '/(.*)')?.headers ?? []
  return Object.fromEntries(headers.map(h => [h.key, h.value]))
}

// frame-ancestors is ignored (and warns) in <meta>, so it lives only in the
// HTTP header; every other directive must match exactly.
const withoutFrameAncestors = csp => csp.split('; ').filter(d => !d.startsWith('frame-ancestors')).join('; ')

test('CSP: index.html meta policy equals vercel.json header policy (except frame-ancestors)', () => {
  const { csp } = cspFromHtml()
  assert.ok(csp.length > 20, 'meta CSP exists')
  const header = cspFromVercel()['Content-Security-Policy']
  assert.equal(csp, withoutFrameAncestors(header))
  assert.ok(header.includes("frame-ancestors 'none'"), 'header keeps frame-ancestors')
})

test('CSP: strict directives present, no unsafe-inline / data: escape hatches', () => {
  const { csp } = cspFromHtml()
  const header = cspFromVercel()['Content-Security-Policy']
  for (const d of [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    "form-action 'none'", "frame-src 'none'", "worker-src 'none'",
  ]) assert.ok(header.split('; ').includes(d), `has directive ${d}`)
  assert.ok(!csp.includes('unsafe-inline'), 'no unsafe-inline')
  assert.ok(!csp.includes('data:'), 'no data: in img-src')
})

test('Dev server relaxes inline styles only, production CSP stays strict', async () => {
  const { default: config } = await import('../vite.config.js')
  const plugin = config.plugins.find(p => p?.name === 'dev-csp-relax')
  assert.ok(plugin, 'dev CSP plugin present in vite.config.js')
  assert.equal(plugin.apply, 'serve', 'plugin only runs for the dev server')
  const { csp } = cspFromHtml()
  const out = plugin.transformIndexHtml(`<meta content="${csp}">`)
  assert.ok(out.includes("style-src 'self' 'unsafe-inline'"), 'dev allows Vite inline styles')
  assert.ok(!out.includes("script-src 'self' 'unsafe-inline'"), 'dev does not relax scripts')
  assert.equal(out.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"), `<meta content="${csp}">`)
  assert.ok(!csp.includes('unsafe-inline'), 'source index.html stays strict for production build')
})

test('HTML: no inline scripts and security headers declared in vercel.json', () => {
  const { html } = cspFromHtml()
  for (const script of html.match(/<script\b[^>]*>/g) ?? [])
    assert.ok(/\bsrc=/.test(script), `script tag must be external: ${script}`)
  const h = cspFromVercel()
  for (const k of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy',
    'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy'])
    assert.ok(h[k], `vercel.json header ${k}`)
  assert.equal(h['X-Frame-Options'], 'DENY')
})
