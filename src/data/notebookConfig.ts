// Types of notebook-config.json (cms/notebook-config.json in Storage). Missing keys come from
// notebook-config.example.json, invalid values are replaced by sanitizeNotebookConfig.

export interface NotebookConfig {
  /** The on/off switch: while false the authoring routes and the public pages answer 404. */
  enabled: boolean
  /** Safety limit on drafts plus published notebooks of one author. */
  maxNotebooksPerAuthor: number
  maxCellsPerNotebook: number
  /** Bytes of the whole stored notebook. */
  maxNotebookBytes: number
  /** Characters of one cell's source. */
  maxCellSourceLength: number
  /** Bytes (UTF-8) of one output's text. */
  maxOutputTextBytes: number
  /** Decoded bytes of one image output. */
  maxImageBytes: number
  maxImagesPerCell: number
  /** Bytes of an imported .ipynb file (the whole request path must stay under 10 MB). */
  maxImportBytes: number
  /** Outputs kept per code cell; the rest are replaced by one notice. */
  maxOutputsPerCell: number
  maxTableRows: number
  maxTableColumns: number
  /** Characters of a notebook title. */
  maxTitleLength: number
  /** Characters of the description shown in the public list. */
  maxDescriptionLength: number
  /** Seconds one run may take before it is interrupted. */
  runTimeoutSeconds: number
  /** Kernels the local runner keeps alive at once. */
  maxKernels: number
}

/** Numeric ranges enforced by sanitizeNotebookConfig; `max` is a hard cap in code (mirrored in functions/src/notebookValidation.ts). */
export const NOTEBOOK_LIMITS = {
  maxNotebooksPerAuthor: { min: 1, max: 2000 },
  maxCellsPerNotebook: { min: 1, max: 1000 },
  maxNotebookBytes: { min: 1000, max: 20_000_000 },
  maxCellSourceLength: { min: 1, max: 500_000 },
  maxOutputTextBytes: { min: 100, max: 5_000_000 },
  maxImageBytes: { min: 1, max: 5_242_880 },
  maxImagesPerCell: { min: 0, max: 50 },
  maxImportBytes: { min: 10_000, max: 8_000_000 },
  maxOutputsPerCell: { min: 1, max: 1000 },
  maxTableRows: { min: 1, max: 5000 },
  maxTableColumns: { min: 1, max: 200 },
  maxTitleLength: { min: 1, max: 300 },
  maxDescriptionLength: { min: 20, max: 1000 },
  runTimeoutSeconds: { min: 1, max: 3600 },
  maxKernels: { min: 1, max: 10 },
} as const

/** What the workspace gets from GET /api/notebooks/config. */
export interface NotebookEditorConfig {
  maxCellsPerNotebook: number
  maxNotebookBytes: number
  maxCellSourceLength: number
  maxOutputTextBytes: number
  maxImageBytes: number
  maxImagesPerCell: number
  maxImportBytes?: number
  maxOutputsPerCell?: number
  maxTableRows: number
  maxTableColumns: number
  maxTitleLength: number
  maxDescriptionLength: number
  runTimeoutSeconds: number
  /** Whether the caller is an admin (may list every author's notebooks). */
  isAdmin: boolean
}

/** Header of a published notebook, the only shape the public endpoint returns. */
export interface NotebookHeader {
  id: string
  title: string
  description: string
  publishedAt: string
  /** Display name of the author (never an email). */
  authorName: string
}
