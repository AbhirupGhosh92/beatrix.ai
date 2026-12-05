import { inflateRawSync } from "node:zlib";
import { excerpt, normalizeSitePath, type UploadLimits } from "./siteFiles";

/**
 * Minimal, defensive zip reader for uploaded static sites (OpenSpec change static-sites, D5). It reads
 * the central directory only, never walks local headers, uses only node:zlib, and refuses anything it
 * cannot prove safe before inflating: zip64, encryption, methods other than stored and deflate,
 * symlinks, too many entries, declared sizes over the limits, and entries whose real size differs from
 * the declared one (inflation is capped at the declared size, so a lying header cannot expand past it).
 * Any bad entry refuses the whole archive; nothing partial is returned.
 */

export interface ZipEntry {
  path: string;
  size: number;
  data: Buffer;
}

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const EOCD_MIN = 22;

const bad = "The zip archive is damaged or incomplete.";

export function readZip(
  input: Uint8Array,
  limits: Pick<UploadLimits, "maxUploadBytes" | "maxTotalBytes" | "maxFileBytes" | "maxFiles" | "maxPathLength">,
): { entries: ZipEntry[] } | { error: string } {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length > limits.maxUploadBytes) {
    return { error: `The archive is ${buf.length} bytes; the limit is ${limits.maxUploadBytes} bytes (maxUploadBytes).` };
  }
  if (buf.length < EOCD_MIN) return { error: bad };

  let eocd = -1;
  const lowest = Math.max(0, buf.length - EOCD_MIN - 0xffff);
  for (let i = buf.length - EOCD_MIN; i >= lowest; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { error: bad };

  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIG) return { error: "zip64 archives are not supported." };
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return { error: "zip64 archives are not supported." };
  if (disk !== 0 || cdDisk !== 0) return { error: "Archives split over several files are not supported." };
  if (count > 2 * limits.maxFiles) {
    return { error: `The archive has ${count} entries; the limit is ${2 * limits.maxFiles} entries (twice maxFiles).` };
  }
  if (cdOffset + cdSize > eocd) return { error: bad };

  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let declaredTotal = 0;
  let pos = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (pos + 46 > eocd || buf.readUInt32LE(pos) !== CEN_SIG) return { error: bad };
    const madeBy = buf.readUInt16LE(pos + 4);
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const size = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const externalAttrs = buf.readUInt32LE(pos + 38);
    const localOffset = buf.readUInt32LE(pos + 42);
    const next = pos + 46 + nameLen + extraLen + commentLen;
    if (next > eocd) return { error: bad };
    const rawName = buf.toString(flags & 0x800 ? "utf8" : "latin1", pos + 46, pos + 46 + nameLen);
    pos = next;

    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      return { error: "zip64 archives are not supported." };
    }
    const label = excerpt(rawName);
    if (flags & 0x1 || flags & 0x40) return { error: `${label}: encrypted entries are not supported.` };
    if ((madeBy >> 8) === 3 && ((externalAttrs >>> 16) & 0o170000) === 0o120000) {
      return { error: `${label}: links are not allowed.` };
    }
    if (rawName.endsWith("/")) continue; // directory entry
    if (method !== 0 && method !== 8) return { error: `${label}: compression method ${method} is not supported.` };

    const path = normalizeSitePath(rawName, limits);
    if ("error" in path) return { error: path.error };
    if ("skip" in path) continue;

    if (size > limits.maxFileBytes) {
      return { error: `${label} expands to ${size} bytes; the limit is ${limits.maxFileBytes} bytes per file (maxFileBytes).` };
    }
    declaredTotal += size;
    if (declaredTotal > limits.maxTotalBytes) {
      return { error: `The archive expands to more than ${limits.maxTotalBytes} bytes (maxTotalBytes).` };
    }
    if (entries.length >= limits.maxFiles) {
      return { error: `The archive has more than ${limits.maxFiles} files (maxFiles).` };
    }
    const lower = path.path.toLowerCase();
    if (seen.has(lower)) return { error: `${label}: two files have the same path, ignoring upper and lower case.` };
    seen.add(lower);
    if (method === 0 && compSize !== size) return { error: `${label}: the stored size does not match the archive header.` };

    if (localOffset + 30 > cdOffset || buf.readUInt32LE(localOffset) !== LOC_SIG) return { error: bad };
    if (buf.readUInt16LE(localOffset + 6) & 0x1) return { error: `${label}: encrypted entries are not supported.` };
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const end = start + compSize;
    if (end > cdOffset) return { error: bad };
    const slice = buf.subarray(start, end);

    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(slice);
    } else {
      try {
        // Capped at the declared size (at least 1, the minimum zlib accepts): more output throws.
        data = inflateRawSync(slice, { maxOutputLength: Math.max(size, 1) });
      } catch {
        return { error: `${label}: the data does not match the size in the archive header.` };
      }
    }
    if (data.length !== size) return { error: `${label}: the data does not match the size in the archive header.` };
    entries.push({ path: path.path, size, data });
  }
  return { entries };
}
