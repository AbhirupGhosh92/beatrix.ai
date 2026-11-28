import { Node } from '@tiptap/react'
import { embedProvider } from '../../lib/blogDoc.ts'

// The editor's embed node: an atom block with one attribute, `src` (the validated https address the
// reader's iframe will load, see src/lib/blogDoc.ts). The editor never loads the third-party page: it
// shows a placeholder card (provider label, host, "Embedded in the post"). A card whose host is not on
// the list shows a warning, because the server refuses to save it.

const SVG_NS = 'http://www.w3.org/2000/svg'
// lucide "link" icon paths.
const LINK_PATHS = ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71']

export const EMBED_CARD_TEXT = 'Embedded in the post'
export const EMBED_BLOCKED_TEXT = 'Not allowed, remove it to save'

interface EmbedOptions {
  /** The hosts the author may embed from, read when a card is drawn (never frozen at mount). */
  allowedHosts: () => readonly string[]
}

/** The words of a card: provider label, host of the address and whether the host is allowed. */
function describe(src: unknown, hosts: readonly string[]) {
  const info = typeof src === 'string' ? embedProvider(src) : null
  let host = ''
  if (typeof src === 'string') {
    try {
      host = new URL(src).hostname
    } catch {
      host = ''
    }
  }
  return { label: info?.label ?? 'Embed', host, allowed: info !== null && hosts.includes(info.primaryHost) }
}

const span = (doc: Document, className: string, text: string) => {
  const el = doc.createElement('span')
  el.className = className
  el.textContent = text
  return el
}

export const createEmbed = () =>
  Node.create<EmbedOptions>({
    name: 'embed',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    addOptions() {
      return { allowedHosts: () => [] }
    },
    addAttributes() {
      return { src: { default: null } }
    },
    parseHTML() {
      // Only our own marker, and only an address that is a valid embed address.
      return [
        {
          tag: 'div[data-embed-src]',
          getAttrs: (el) => {
            const src = (el as HTMLElement).getAttribute('data-embed-src')
            return src !== null && embedProvider(src) !== null ? { src } : false
          },
        },
      ]
    },
    renderHTML({ node }) {
      const { label, host, allowed } = describe(node.attrs.src, this.options.allowedHosts())
      return [
        'div',
        { 'data-embed-src': String(node.attrs.src ?? ''), class: allowed ? 'editor-embed' : 'editor-embed editor-embed--blocked' },
        ['span', { class: 'editor-embed-label' }, label],
        ['span', { class: 'editor-embed-host' }, host],
        ['span', { class: 'editor-embed-note' }, allowed ? EMBED_CARD_TEXT : EMBED_BLOCKED_TEXT],
      ]
    },
    addNodeView() {
      return ({ node }) => {
        const { label, host, allowed } = describe(node.attrs.src, this.options.allowedHosts())
        const dom = document.createElement('div')
        dom.className = allowed ? 'editor-embed' : 'editor-embed editor-embed--blocked'
        dom.setAttribute('data-embed-src', String(node.attrs.src ?? ''))
        dom.contentEditable = 'false'
        const icon = document.createElementNS(SVG_NS, 'svg')
        icon.setAttribute('viewBox', '0 0 24 24')
        icon.setAttribute('width', '18')
        icon.setAttribute('height', '18')
        icon.setAttribute('fill', 'none')
        icon.setAttribute('stroke', 'currentColor')
        icon.setAttribute('stroke-width', '2')
        icon.setAttribute('stroke-linecap', 'round')
        icon.setAttribute('stroke-linejoin', 'round')
        icon.setAttribute('aria-hidden', 'true')
        icon.setAttribute('class', 'editor-embed-icon')
        for (const d of LINK_PATHS) {
          const path = document.createElementNS(SVG_NS, 'path')
          path.setAttribute('d', d)
          icon.appendChild(path)
        }
        dom.appendChild(icon)
        dom.appendChild(span(document, 'editor-embed-label', label))
        dom.appendChild(span(document, 'editor-embed-host', host))
        dom.appendChild(span(document, 'editor-embed-note', allowed ? EMBED_CARD_TEXT : EMBED_BLOCKED_TEXT))
        return { dom }
      }
    },
  })
