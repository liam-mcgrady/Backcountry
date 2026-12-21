// Minimal markdown → HTML for lesson text (our own content), with KaTeX math.
import katex from 'katex'
import 'katex/dist/katex.min.css'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function inline(text: string) {
  // Pull out math first so its symbols aren't treated as markdown.
  const math: string[] = []
  let s = text.replace(/\$([^$]+)\$/g, (_, m) => {
    math.push(katex.renderToString(m, { throwOnError: false }))
    return `\u0000${math.length - 1}\u0000`
  })
  s = esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => math[Number(i)])
}

export function renderMarkdown(src: string): string {
  const blocks = src.trim().split(/\n\s*\n/)
  return blocks.map((b): string => {
    const t = b.trim()
    if (t.startsWith('$$') && t.endsWith('$$')) {
      return `<div class="math">${katex.renderToString(t.slice(2, -2), { displayMode: true, throwOnError: false })}</div>`
    }
    if (t.startsWith('## ')) {
      const [head, ...rest] = t.split('\n')
      return `<h4>${inline(head.slice(3))}</h4>` + (rest.length ? renderMarkdown(rest.join('\n')) : '')
    }
    if (t.startsWith('> ')) return `<div class="callout">${inline(t.replace(/^> ?/gm, ''))}</div>`
    if (t.startsWith('- ')) {
      return `<ul>${t.split(/\n(?=- )/).map((li) => `<li>${inline(li.slice(2).replace(/\n/g, ' '))}</li>`).join('')}</ul>`
    }
    return `<p>${inline(t.replace(/\n/g, ' '))}</p>`
  }).join('')
}
