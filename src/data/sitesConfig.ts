// Types of sites-config.json (cms/sites-config.json in Storage). Missing keys come from
// sites-config.example.json, invalid values are replaced by sanitizeSitesConfig.

export interface SitesConfig {
  /** The on/off switch: while false the authoring routes and the public pages answer 404. */
  enabled: boolean
  /** Safety limit on the sites of one author. */
  maxSitesPerAuthor: number
  /** Bytes of the upload request (the whole request path must stay under about 10 MB). */
  maxUploadBytes: number
  /** Bytes of all unpacked files of one site. */
  maxTotalBytes: number
  /** Bytes of one unpacked file (never above maxTotalBytes). */
  maxFileBytes: number
  maxFiles: number
  /** Characters of one file path. */
  maxPathLength: number
  /** Characters of a site name. */
  maxNameLength: number
  /** Characters of a site title. */
  maxTitleLength: number
  /** Minutes a draft preview link stays valid. */
  previewMinutes: number
}

/** Numeric ranges enforced by sanitizeSitesConfig (mirrored in functions/src/siteValidation.ts). */
export const SITES_LIMITS = {
  maxSitesPerAuthor: { min: 1, max: 200 },
  maxUploadBytes: { min: 100_000, max: 7_000_000 },
  maxTotalBytes: { min: 100_000, max: 30_000_000 },
  maxFileBytes: { min: 10_000, max: 30_000_000 },
  maxFiles: { min: 1, max: 500 },
  maxPathLength: { min: 20, max: 250 },
  maxNameLength: { min: 3, max: 63 },
  maxTitleLength: { min: 10, max: 200 },
  previewMinutes: { min: 5, max: 120 },
} as const

/** What the authoring page gets from GET /api/sites/config. */
export interface SitesEditorConfig {
  maxSitesPerAuthor: number
  maxUploadBytes: number
  maxTotalBytes: number
  maxFileBytes: number
  maxFiles: number
  maxPathLength: number
  maxNameLength: number
  maxTitleLength: number
  previewMinutes: number
  /** Whether the caller is an admin (may list every author's sites). */
  isAdmin: boolean
}
