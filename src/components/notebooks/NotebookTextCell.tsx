import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Components } from 'react-markdown'

// A text cell: Markdown rendered to React elements. Raw HTML is skipped, links are limited to
// http, https and mailto, and images are dropped (a text cell never loads anything remote).
const SAFE_LINK = /^(https?:|mailto:)/i

const components: Components = {
  img: () => null,
  a: ({ href, children }) =>
    href && SAFE_LINK.test(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
}

export default function NotebookTextCell({ source }: { source: string }) {
  return (
    <div className="blog-prose notebook-text">
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {source}
      </Markdown>
    </div>
  )
}
