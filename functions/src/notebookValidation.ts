import { DEFAULT_NOTEBOOK_LIMITS, type NotebookLimits } from "./notebookDoc";

// Notebook input rules. The limits come from notebook-config.json through the Next.js server; they
// are re-validated here (a bad or missing value falls back to the default, never to "unlimited") and
// capped by fixed maxima in code. The ranges mirror NOTEBOOK_LIMITS in src/data/notebookConfig.ts.

export interface NotebookConfig extends NotebookLimits {
  maxNotebooksPerAuthor: number;
  maxImportBytes: number;
  maxOutputsPerCell: number;
  maxTitleLength: number;
  maxDescriptionLength: number;
  runTimeoutSeconds: number;
  maxKernels: number;
}

export const NOTEBOOK_DEFAULTS: NotebookConfig = {
  ...DEFAULT_NOTEBOOK_LIMITS,
  maxNotebooksPerAuthor: 100,
  maxImportBytes: 5_000_000,
  maxOutputsPerCell: 100,
  maxTitleLength: 120,
  maxDescriptionLength: 200,
  runTimeoutSeconds: 120,
  maxKernels: 2,
};

/** Accepted range of every numeric key (the upper bound is a hard cap in code). */
export const NOTEBOOK_RANGES: Record<keyof NotebookConfig, { min: number; max: number }> = {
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
};

/** Reads the forwarded config; an invalid or missing key falls back to its default. */
export function readNotebookConfig(value: unknown): NotebookConfig {
  const c = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out: NotebookConfig = { ...NOTEBOOK_DEFAULTS };
  for (const key of Object.keys(NOTEBOOK_RANGES) as (keyof NotebookConfig)[]) {
    const v = c[key];
    const { min, max } = NOTEBOOK_RANGES[key];
    if (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max) out[key] = v;
  }
  return out;
}
