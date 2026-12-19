// Strict allowlist sanitizer for lesson-authored rich text (DoD: no XSS).
// DOM-free tokenizer: only whitelisted tags survive, with a whitelisted class
// attribute; everything else — tags, attributes, entities in text — is escaped.
// Tags are stack-balanced: an unclosed tag is closed at the end, a stray closing
// tag is dropped, and crossing tags are closed in LIFO order so the output is
// always well-formed markup (no tag-splitting tricks).

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'code', 'span', 'br'])
const VOID_TAGS = new Set(['br'])
const ALLOWED_CLASSES = new Set(['term'])   // <span class="term">PLC</span>

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' }
const decode = s => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (full, e) => ENTITIES[full] ?? full)
export const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function rich(html) {
  let out = ''
  const stack = []
  const parts = String(html).split(/(<[^>]*>)/g)
  for (const part of parts) {
    if (!part) continue
    if (part.startsWith('<') && part.endsWith('>')) {
      // strict grammar: no whitespace between < and tag name, then optional attrs
      const m = part.match(/^<\/?([a-zA-Z][a-zA-Z0-9]*)(?:\s[^>]*)?>$/)
      if (!m) { out += esc(decode(part)); continue }   // not a real tag → literal text
      const tag = m[1].toLowerCase()
      if (!ALLOWED_TAGS.has(tag)) continue              // unknown tag → drop entirely
      const closing = part.startsWith('</')
      if (closing) {
        if (VOID_TAGS.has(tag)) continue                // </br> → drop
        const idx = stack.lastIndexOf(tag)
        if (idx === -1) continue                        // stray closing tag → drop
        while (stack.length > idx) out += `</${stack.pop()}>`
        continue
      }
      if (VOID_TAGS.has(tag)) { out += `<${tag}>`; continue }
      // opening tag: re-emit with only an allowlisted class attribute
      const cls = part.match(/class\s*=\s*["']([^"']*)["']/i)
      const safeCls = cls && cls[1].split(/\s+/).filter(c => ALLOWED_CLASSES.has(c.toLowerCase())).join(' ')
      out += safeCls ? `<${tag} class="${safeCls}">` : `<${tag}>`
      stack.push(tag)
    } else {
      out += esc(decode(part))                          // text: decode then escape once
    }
  }
  while (stack.length) out += `</${stack.pop()}>`      // close any remaining open tags
  return out
}
