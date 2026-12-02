import type { NbNotebook } from '../../lib/nbformat.ts'
import NotebookTextCell from './NotebookTextCell.tsx'
import OutputView from './OutputView.tsx'

// Read-only notebook: Markdown cells as Markdown, raw and code cells as text, code cells with their
// saved outputs. A server compatible component (no hooks, no client code), used by the public page and
// the workspace.
interface Props {
  notebook: NbNotebook
  /** Show the `In [n]` execution counts next to code cells. */
  showRunInfo?: boolean
}

export default function NotebookContent({ notebook, showRunInfo = false }: Props) {
  const language = notebook.metadata.kernelspec?.display_name ?? notebook.metadata.language_info?.name
  return (
    <div className="notebook-content flex flex-col gap-6">
      {language && <p className="text-meta notebook-language">{language}</p>}
      {notebook.cells.map((cell) => {
        if (cell.cell_type === 'markdown') {
          return (
            <section key={cell.id} className="notebook-cell">
              <NotebookTextCell source={cell.source} />
            </section>
          )
        }
        if (cell.cell_type === 'raw') {
          return (
            <section key={cell.id} className="notebook-cell">
              <pre className="notebook-output notebook-raw">{cell.source}</pre>
            </section>
          )
        }
        return (
          <section key={cell.id} className="notebook-cell notebook-code-cell flex flex-col gap-2">
            {showRunInfo && <p className="text-meta">{`In [${cell.execution_count ?? ' '}]`}</p>}
            <pre className="notebook-source">
              <code>{cell.source}</code>
            </pre>
            {cell.outputs.map((output, i) => (
              <OutputView key={i} output={output} />
            ))}
          </section>
        )
      })}
    </div>
  )
}
