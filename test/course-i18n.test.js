// Course content i18n: every module/lesson has an English title and every
// ready lesson carries an `en` overlay aligned with its Vietnamese copy.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modules, modTitle, lesTitle } from '../src/course/index.js'
import { localizeLesson } from '../src/course/localize.js'
import { rich } from '../src/engine/sanitize.js'

const VI_DIACRITICS = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i
const ALLOWED_TAGS = new Set(['b', 'i', 'code', 'br', 'span'])

// Check inline HTML: only allowed tags, balanced, span only as class="term".
const checkHtml = (str, where) => {
  const stack = []
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g
  let m
  while ((m = re.exec(str))) {
    const [, closing, tag, attrs] = m
    assert.ok(ALLOWED_TAGS.has(tag.toLowerCase()), `${where}: tag <${tag}> not allowed`)
    if (closing) {
      assert.equal(attrs.trim(), '', `${where}: closing </${tag}> takes no attributes`)
      assert.equal(stack.pop(), tag, `${where}: unbalanced </${tag}>`)
    } else {
      if (tag === 'span') assert.equal(attrs.trim(), 'class="term"', `${where}: span must be class="term"`)
      else assert.equal(attrs.trim(), '', `${where}: <${tag}> takes no attributes`)
      if (tag !== 'br') stack.push(tag)
    }
  }
  assert.equal(stack.length, 0, `${where}: unclosed <${stack.join('>')}>`)
  // raw comparison operators like "tank < LL" are fine (rich() escapes them),
  // but nothing that looks like an unparsed tag may remain outside tags
  assert.equal(/<[a-zA-Z/!]/.test(str.replace(re, '')), false, `${where}: stray tag-like '<' outside a tag`)
}

const checkEnString = (str, where) => {
  assert.equal(typeof str, 'string', `${where}: string`)
  assert.ok(str.trim().length > 0, `${where}: non-empty`)
  assert.equal(VI_DIACRITICS.test(str), false, `${where}: no Vietnamese diacritics in EN copy`)
  checkHtml(str, where)
  assert.ok(rich(str).length > 0, `${where}: survives rich()`)
}

test('course map: modules and lessons expose EN titles and helpers switch language', () => {
  for (const m of modules) {
    assert.ok(m.title?.trim(), `${m.id}: VI title`)
    assert.ok(m.titleEn?.trim(), `${m.id}: EN title`)
    assert.equal(modTitle(m, 'vi'), m.title)
    assert.equal(modTitle(m, 'en'), m.titleEn)
    assert.equal(VI_DIACRITICS.test(m.titleEn), false, `${m.id}: EN title has no Vietnamese diacritics`)
    for (const l of m.lessons) {
      assert.ok(l.title?.trim(), `${l.id}: VI title`)
      assert.ok(l.titleEn?.trim(), `${l.id}: EN title`)
      assert.equal(lesTitle(l, 'vi'), l.title)
      assert.equal(lesTitle(l, 'en'), l.titleEn)
      assert.equal(VI_DIACRITICS.test(l.titleEn), false, `${l.id}: EN title has no Vietnamese diacritics`)
    }
  }
})

test('every ready lesson has a complete EN overlay aligned with VI', async () => {
  for (const m of modules) {
    for (const l of m.lessons) {
      if (!l.ready) continue
      const { default: L } = await import(`../src/course/lessons/${l.id}.js`)
      assert.ok(L.en, `${l.id}: has en overlay`)
      assert.equal(L.en.goals.length, L.goals.length, `${l.id}: en.goals length`)
      L.en.goals.forEach((g, i) => checkEnString(g, `${l.id} en.goals[${i}]`))
      assert.equal(L.en.steps.length, L.steps.length, `${l.id}: en.steps length`)
      L.en.steps.forEach((es, i) => {
        const vs = L.steps[i]
        const at = `${l.id} step ${i}`
        checkEnString(es.short, `${at} short`)
        checkEnString(es.title, `${at} title`)
        assert.ok(Array.isArray(es.body), `${at}: en body array`)
        assert.equal(es.body.length, vs.body.length, `${at}: en body paragraph count`)
        es.body.forEach((p, j) => checkEnString(p, `${at} body[${j}]`))
        assert.equal(!!es.callout, !!vs.callout, `${at}: callout presence parity`)
        if (vs.callout) checkEnString(es.callout.text, `${at} callout`)
      })
    }
  }
})

test('localizeLesson: EN swaps copy only, keeps world/scene/metrics/callout.kind', async () => {
  const { default: L } = await import('../src/course/lessons/scan-cycle.js')
  assert.equal(localizeLesson(L, 'vi'), L)
  const en = localizeLesson(L, 'en')
  assert.notEqual(en, L)
  assert.equal(en.steps.length, L.steps.length)
  for (const [i, S] of en.steps.entries()) {
    const V = L.steps[i]
    assert.equal(S.title, L.en.steps[i].title)
    assert.equal(S.short, L.en.steps[i].short)
    assert.deepEqual(S.body, L.en.steps[i].body)
    assert.equal(S.world, V.world)
    assert.equal(S.scene, V.scene)
    assert.equal(S.metrics, V.metrics)
    assert.equal(S.chapter, V.chapter)
    if (V.callout) {
      assert.equal(S.callout.kind, V.callout.kind)
      assert.equal(S.callout.text, L.en.steps[i].callout.text)
    }
  }
  for (const [i, g] of en.goals.entries()) {
    assert.equal(g.text, L.en.goals[i])
    assert.equal(g.step, L.goals[i].step)
  }
})

test('course lang helper: pick defaults to VI and switches with <html data-lang>', async () => {
  const { isEn, pick } = await import('../src/course/lang.js')
  assert.equal(isEn(), false)
  assert.equal(pick('Bình thường', 'Normal'), 'Bình thường')
  globalThis.document = { documentElement: { dataset: { lang: 'en' } } }
  try {
    assert.equal(isEn(), true)
    assert.equal(pick('Bình thường', 'Normal'), 'Normal')
  } finally {
    delete globalThis.document
  }
})
