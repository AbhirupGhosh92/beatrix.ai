import { NextRequest, NextResponse } from 'next/server'
import type { Role } from '../../../../lib/access.ts'
import type { NotebookEditorConfig } from '../../../../data/notebookConfig.ts'
import { getNotebookConfig } from '../../../../middleware/notebookConfigService.ts'
import { NO_STORE, failure, sessionCookie, unauthorized } from '../../../../middleware/routeHelpers.ts'
import { verifySession } from '../../../../middleware/sessionService.ts'

// replaced by can() in architect integration
const mayWriteNotebooks = (role: Role | null): boolean => (role as string | null) === 'admin' || (role as string | null) === 'notebook-creator'

/** The limits the workspace shows and checks early (the function enforces them again). */
export async function GET(request: NextRequest) {
  try {
    const cookie = sessionCookie(request)
    if (!cookie) return unauthorized('Sign-in required.')
    const session = await verifySession(cookie)
    if (!session) return unauthorized('Sign-in required.')
    const config = await getNotebookConfig()
    if (!config.enabled) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
    if (!mayWriteNotebooks(session.role)) {
      return NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE })
    }
    const body: NotebookEditorConfig = {
      maxCellsPerNotebook: config.maxCellsPerNotebook,
      maxNotebookBytes: config.maxNotebookBytes,
      maxCellSourceLength: config.maxCellSourceLength,
      maxOutputTextBytes: config.maxOutputTextBytes,
      maxImageBytes: config.maxImageBytes,
      maxImagesPerCell: config.maxImagesPerCell,
      maxTableRows: config.maxTableRows,
      maxTableColumns: config.maxTableColumns,
      maxTitleLength: config.maxTitleLength,
      maxDescriptionLength: config.maxDescriptionLength,
      runTimeoutSeconds: config.runTimeoutSeconds,
      isAdmin: session.role === 'admin',
    }
    return NextResponse.json(body, { headers: NO_STORE })
  } catch (err) {
    return failure(err, 'notebook config')
  }
}
