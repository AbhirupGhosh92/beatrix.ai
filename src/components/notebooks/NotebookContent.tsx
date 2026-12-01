import type { Notebook } from '../../lib/notebookDoc.ts'
import NotebookTextCell from './NotebookTextCell.tsx'
import OutputView from './OutputView.tsx'

// Read-only notebook: text cells as Markdown, code cells as text with their saved outputs. A server
// compatible component (no hooks, no client code), used by the public page and later the workspace.
interface Props {
  notebook: Notebook
  /** Show the `In [n]` execution counts next to code cells. */
  showRunInfo?: boolean
}

export default function NotebookContent({ notebook, showRunInfo = false }: Props) {
  return (
    <div className="notebook-content flex flex-col gap-6">
      {notebook.cells.map((cell) =>
        cell.type === 'text' ? (
          <section key={cell.id} className="notebook-cell">
            <NotebookTextCell source={cell.source} />
          </section>
        ) : (
          <section key={cell.id} className="notebook-cell notebook-code-cell flex flex-col gap-2">
            {showRunInfo && <p className="text-meta">{`In [${cell.executionCount ?? ' '}]`}</p>}
            <pre className="notebook-source">
              <code>{cell.source}</code>
            </pre>
            {cell.outputs.map((output, i) => (
              <OutputView key={i} output={output} />
            ))}
          </section>
        ),
      )}
    </div>
  )
}
