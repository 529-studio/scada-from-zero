// The hero pump rotor is an asymmetric 3-blade path, so `transform-origin:
// center` (fill-box bbox centre) is above the hub and the fan wobbles while
// spinning. It must rotate around the hub circle's coordinates.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')

test('hero pump rotor rotates around the hub, not the blade bbox centre', () => {
  const rotor = main.match(/<g class="ha-rotor">[\s\S]*?<\/g>/)?.[0] ?? ''
  const hub = rotor.match(/<circle[^>]*cx="(\d+)"[^>]*cy="(\d+)"/)
  assert.ok(hub, 'rotor hub circle exists in hero art')
  const rule = css.match(/\.hero-art \.ha-rotor\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(rule, /transform-box:\s*view-box/, 'origin uses SVG view-box coordinates')
  assert.ok(
    rule.includes(`transform-origin: ${hub[1]}px ${hub[2]}px`),
    `transform-origin matches hub (${hub[1]}, ${hub[2]})`,
  )
})
