import { NB_IMAGE_MIMES, base64Bytes, imageMatchesMime } from '../../lib/nbformat.ts'
import type { NbImageMime, NbOutput } from '../../lib/nbformat.ts'

// One cell output as React elements. Text is a text node in <pre>; the only non-text output is a raster
// image, drawn as a data: URL after its mime and magic bytes are checked again here. There is no HTML,
// SVG or script output, and stored text never reaches an attribute.
export default function OutputView({ output }: { output: NbOutput }) {
  switch (output.output_type) {
    case 'stream':
      return (
        <pre className="notebook-output" data-stream={output.name === 'stderr' ? 'stderr' : 'stdout'}>
          {output.text}
        </pre>
      )
    case 'error':
      return (
        <pre className="notebook-output notebook-error" role="alert">
          {`${output.ename}: ${output.evalue}${output.traceback.length ? `\n${output.traceback.join('\n')}` : ''}`}
        </pre>
      )
    case 'display_data':
    case 'execute_result': {
      const plain = output.data['text/plain']
      if (output.output_type === 'display_data' && output.metadata.beatrix?.notice === true) {
        return (
          <p className="notebook-output notebook-notice" role="note">
            {plain ?? ''}
          </p>
        )
      }
      const images: { mime: NbImageMime; data: string }[] = []
      for (const mime of NB_IMAGE_MIMES) {
        const data = output.data[mime]
        if (typeof data === 'string' && base64Bytes(data) !== null && imageMatchesMime(mime, data)) images.push({ mime, data })
      }
      if (images.length > 0) {
        return (
          <div className="flex flex-col gap-2">
            {images.map((image) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={image.mime} className="notebook-image" src={`data:${image.mime};base64,${image.data}`} alt="Notebook output" loading="lazy" />
            ))}
          </div>
        )
      }
      return plain === undefined ? null : <pre className="notebook-output notebook-result">{plain}</pre>
    }
    default:
      return null
  }
}
