/**
 * _shared/workspace-access.ts
 *
 * The edge functions that use the service key bypass RLS, so each one must check
 * by hand that the caller may touch the workspace it asked for. Without this check
 * any signed-in user could read or change another business's data by passing its
 * workspace_id.
 *
 * Allowed: platform staff, the workspace owner, a workspace member, or an active,
 * unexpired access assignment (business_admin / manager / freelancer; the last is
 * read-only unless write is false).
 */
import { isPlatformStaff, loadCallerRoles } from "./platform-roles.ts";

const WRITE_ASSIGNMENT_ROLES = ["business_admin", "manager"];
const READ_ASSIGNMENT_ROLES = ["business_admin", "manager", "freelancer", "employee"];

export async function canAccessWorkspace(
  sb: any,
  userId: string,
  workspaceId: string,
  write: boolean,
): Promise<boolean> {
  // Legacy personal scope: the caller's own id is their own namespace.
  if (workspaceId === userId) return true;

  const roles = await loadCallerRoles(sb, userId);
  if (isPlatformStaff(roles)) return true;

  const { data: ws } = await sb.from("workspaces").select("owner_id").eq("id", workspaceId).maybeSingle();
  if (ws?.owner_id === userId) return true;

  const { data: member } = await sb.from("workspace_members").select("id")
    .eq("workspace_id", workspaceId).eq("user_id", userId).limit(1).maybeSingle();
  if (member) return true;

  const { data: rows } = await sb.from("workspace_access_assignments")
    .select("access_role, expires_at")
    .eq("workspace_id", workspaceId).eq("user_id", userId).eq("is_active", true);
  const now = Date.now();
  const allowed = write ? WRITE_ASSIGNMENT_ROLES : READ_ASSIGNMENT_ROLES;
  return (rows ?? []).some((r: { access_role: string; expires_at: string | null }) =>
    allowed.includes(r.access_role) && (!r.expires_at || new Date(r.expires_at).getTime() > now));
}
