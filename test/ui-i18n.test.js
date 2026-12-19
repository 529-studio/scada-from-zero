// UI i18n: vi and en must expose the same key tree with non-empty strings.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vi from '../src/i18n/vi.js'
import en from '../src/i18n/en.js'

const flat = (obj, prefix = '', out = {}) => {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out)
    else out[key] = v
  }
  return out
}

test('ui i18n: vi and en share the exact same key tree', () => {
  const fv = flat(vi), fe = flat(en)
  assert.deepEqual(Object.keys(fv).sort(), Object.keys(fe).sort())
})

test('ui i18n: every leaf is a non-empty string or function in both languages', () => {
  const fv = flat(vi), fe = flat(en)
  for (const k of Object.keys(fv)) {
    for (const [lang, val] of [['vi', fv[k]], ['en', fe[k]]]) {
      if (typeof val === 'function') continue
      assert.equal(typeof val, 'string', `${lang}.${k} should be a string`)
      assert.ok(val.trim().length > 0, `${lang}.${k} must not be empty`)
    }
  }
  assert.equal(typeof vi.hero.sub, 'string')
  assert.equal(typeof en.hero.sub, 'string')
})

test('ui i18n: refreshed UI keys exist in both languages', () => {
  const keys = [
    'brand', 'brandSub', 'navLearn', 'navSandbox', 'menuTitle', 'sidebarTitle',
    'langTitle', 'themeTitle', 'mapLead', 'courseProgress', 'lessonSummary',
    'goalsTitle', 'changesTitle', 'minutes', 'beginner', 'previewLabel',
    'stepNavTitle', 'modulesWord', 'lessonsWord', 'sandboxWord', 'explored',
  ]
  for (const k of keys) {
    assert.ok(typeof vi[k] === 'string' && vi[k].length > 0, `vi.${k}`)
    assert.ok(typeof en[k] === 'string' && en[k].length > 0, `en.${k}`)
  }
  for (const k of ['controls', 'tips', 'status'])
    assert.ok(typeof vi.sb[k] === 'string' && typeof en.sb[k] === 'string', `sb.${k}`)
  for (const k of ['kicker', 'title', 'sub', 'ctaMap'])
    assert.ok(typeof vi.hero[k] === 'string' && typeof en.hero[k] === 'string', `hero.${k}`)
})
