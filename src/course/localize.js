// Lesson localization: lessons ship Vietnamese copy plus an `en` overlay
// ({ goals: [string...], steps: [{ short, title, body, callout: { text } }] }
// aligned by index). Non-copy fields (world/scene/metrics/run/chapter/
// callout.kind) always come from the Vietnamese source object.
export function localizeLesson(L, lang) {
  if (lang !== 'en' || !L.en) return L
  const e = L.en
  return {
    ...L,
    goals: L.goals.map((g, i) => ({ ...g, text: e.goals?.[i] ?? g.text })),
    steps: L.steps.map((S, i) => {
      const es = e.steps?.[i] ?? {}
      const out = { ...S, short: es.short ?? S.short, title: es.title ?? S.title, body: es.body ?? S.body }
      if (S.callout) out.callout = { ...S.callout, text: es.callout?.text ?? S.callout.text }
      if (S.changes) out.changes = es.changes ?? S.changes
      return out
    }),
  }
}
