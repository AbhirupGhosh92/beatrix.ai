// Hosted-site input limits. They come from sites-config.json through the Next.js server and are
// re-validated here (a bad or missing value falls back to the default, never to "unlimited") and
// capped by fixed maxima in code. The ranges mirror SITES_LIMITS in src/data/sitesConfig.ts and the
// rules mirror sanitizeSitesConfig in src/lib/sitesConfigSanitize.ts.

export interface SitesConfig {
  maxSitesPerAuthor: number;
  maxUploadBytes: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  maxFiles: number;
  maxPathLength: number;
  maxNameLength: number;
  maxTitleLength: number;
  previewMinutes: number;
}

export const SITES_DEFAULTS: SitesConfig = {
  maxSitesPerAuthor: 20,
  maxUploadBytes: 6_000_000,
  maxTotalBytes: 20_000_000,
  maxFileBytes: 5_000_000,
  maxFiles: 200,
  maxPathLength: 150,
  maxNameLength: 40,
  maxTitleLength: 80,
  previewMinutes: 30,
};

/** Accepted range of every numeric key (the upper bound is a hard cap in code). */
export const SITES_RANGES: Record<keyof SitesConfig, { min: number; max: number }> = {
  maxSitesPerAuthor: { min: 1, max: 200 },
  maxUploadBytes: { min: 100_000, max: 7_000_000 },
  maxTotalBytes: { min: 100_000, max: 30_000_000 },
  maxFileBytes: { min: 10_000, max: 30_000_000 },
  maxFiles: { min: 1, max: 500 },
  maxPathLength: { min: 20, max: 250 },
  maxNameLength: { min: 3, max: 63 },
  maxTitleLength: { min: 10, max: 200 },
  previewMinutes: { min: 5, max: 120 },
};

/** Reads the forwarded config; an invalid or missing key falls back to its default. */
export function readSitesConfig(value: unknown): SitesConfig {
  const c = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out: SitesConfig = { ...SITES_DEFAULTS };
  for (const key of Object.keys(SITES_RANGES) as (keyof SitesConfig)[]) {
    const v = c[key];
    const { min, max } = SITES_RANGES[key];
    if (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max) out[key] = v;
  }
  if (out.maxFileBytes > out.maxTotalBytes) {
    out.maxFileBytes = Math.min(SITES_DEFAULTS.maxFileBytes, out.maxTotalBytes);
  }
  return out;
}
