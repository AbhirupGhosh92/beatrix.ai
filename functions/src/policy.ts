// Role and permission rules for the Cloud Functions. Mirrors src/lib/access.ts in the Next.js app
// (a separate package that cannot import it); keep the two in sync.

/** Lowest to highest. Every role holds the permissions of the roles below it. */
export const ROLE_HIERARCHY = ["reader", "user-base", "user-advanced", "admin"] as const;

/** Every role. `notebook-creator` sits outside the hierarchy: a reader plus `notebook:write`. */
export const ROLES = [...ROLE_HIERARCHY, "notebook-creator"] as const;
export type Role = (typeof ROLES)[number];

export type Permission =
  | "site:view"
  | "features:basic"
  | "features:advanced"
  | "cms:write"
  | "blog:write"
  | "notebook:write"
  | "sites:write";

const ROLE_GRANTS: Record<Role, readonly Permission[]> = {
  reader: ["site:view"],
  "user-base": ["features:basic"],
  "user-advanced": ["features:advanced"],
  admin: ["cms:write", "notebook:write", "sites:write"],
  "notebook-creator": ["site:view", "notebook:write", "sites:write"],
};

/** Context for permissions that depend on config. */
export interface PolicyContext {
  /** Roles that hold `blog:write` besides admin (blog-config.json `writeRoles`); default admin only. */
  blogWriteRoles?: readonly Role[];
}

/** `blog:write` is not in ROLE_GRANTS: admin always holds it, others only when listed in the config. */
export function can(role: Role | null | undefined, permission: Permission, ctx?: PolicyContext): boolean {
  if (!role) return false;
  if (permission === "blog:write") return role === "admin" || (ctx?.blogWriteRoles ?? ["admin"]).includes(role);
  const chain: readonly Role[] =
    role === "notebook-creator" ? [role] : ROLE_HIERARCHY.slice(0, ROLE_HIERARCHY.indexOf(role) + 1);
  return chain.some((r) => ROLE_GRANTS[r].includes(permission));
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * Role from an `allowed_emails/{email}` document, or null when the user has no access (no entry,
 * or `allowed: false`). A valid `role` wins; a legacy `admin: true` entry is an admin; anything
 * else, including an unknown role value, is a reader.
 */
export function resolveRole(entry: Record<string, unknown> | null | undefined): Role | null {
  if (!entry || entry.allowed === false) return null;
  if (isRole(entry.role)) return entry.role;
  if (entry.admin === true) return "admin";
  return "reader";
}
