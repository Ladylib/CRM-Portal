import type { Role } from "@/generated/prisma/enums";

/**
 * Role → permission matrix. Single source of truth for role-level checks.
 * Record-level scoping (e.g. a client only seeing their own clients) is enforced separately
 * by scoped queries in each service.
 */
export const PERMISSIONS = [
  "client:read", // list/view client records (non-sensitive fields)
  "client:write", // create/edit clients, relationships, tags, notes
  "client:writeContact", // edit contact details only
  "client:readSensitive", // decrypted tax IDs, documents
  "engagement:read",
  "engagement:write",
  "engagement:signoff", // preparer / reviewer sign-off
  "billing:read",
  "billing:write",
  "users:manage",
  "settings:manage", // jurisdictions, tags, document categories
  "audit:read",
  "portal:access", // client portal (always scoped to linked clients)
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const STAFF_COMMON: Permission[] = ["client:read", "engagement:read"];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  PARTNER: new Set<Permission>([
    ...STAFF_COMMON,
    "client:write",
    "client:writeContact",
    "client:readSensitive",
    "engagement:write",
    "engagement:signoff",
    "billing:read",
    "billing:write",
    "users:manage",
    "settings:manage",
    "audit:read",
  ]),
  PREPARER: new Set<Permission>([
    ...STAFF_COMMON,
    "client:write",
    "client:writeContact",
    "client:readSensitive",
    "engagement:write",
    "engagement:signoff",
    "billing:read",
  ]),
  ADMIN: new Set<Permission>([
    ...STAFF_COMMON,
    "client:writeContact",
    "billing:read",
    "billing:write",
    "users:manage",
    "settings:manage",
    "audit:read",
  ]),
  CLIENT: new Set<Permission>(["portal:access"]),
};

export const STAFF_ROLES = ["PARTNER", "PREPARER", "ADMIN"] as const satisfies readonly Role[];

export function isStaffRole(role: Role): boolean {
  return role !== "CLIENT";
}

export function roleHas(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
