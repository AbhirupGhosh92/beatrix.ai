import { IMAGE_MIMES, imageMatchesMime } from '../../lib/notebookDoc.ts'
import type { Output } from '../../lib/notebookDoc.ts'

// One cell output as React elements. Everything is text (<pre>, table cells); the only non-text output
// is a raster image, drawn as a data: URL after its mime and magic bytes are checked again here.
// There is no HTML, SVG or script output, and stored text never reaches an attribute.
const MIME_ALLOWED = new Set<string>(IMAGE_MIMES)

export default function OutputView({ output }: { output: Output }) {
  switch (output.type) {
    case 'stream':
      return (
        <pre className="notebook-output" data-stream={output.name === 'stderr' ? 'stderr' : 'stdout'}>
          {output.text}
        </pre>
      )
    case 'result':
      return <pre className="notebook-output notebook-result">{output.text}</pre>
    case 'error':
      return (
        <pre className="notebook-output notebook-error" role="alert">
          {`${output.name}: ${output.message}${output.traceback ? `\n${output.traceback}` : ''}`}
        </pre>
      )
    case 'notice':
      return <pre className="notebook-output notebook-notice">{output.text}</pre>
    case 'table':
      return (
        <div className="notebook-table-wrap">
          <table className="notebook-table">
            <thead>
              <tr>
                {output.columns.map((column, i) => (
                  <th key={i} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {output.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {output.truncated && <p className="text-meta">Rows were cut.</p>}
        </div>
      )
    case 'image':
      if (!MIME_ALLOWED.has(output.mime) || !imageMatchesMime(output.mime, output.dataBase64)) return null
      // eslint-disable-next-line @next/next/no-img-element
      return <img className="notebook-image" src={`data:${output.mime};base64,${output.dataBase64}`} alt="Notebook output" loading="lazy" />
    default:
      return null
  }
}
