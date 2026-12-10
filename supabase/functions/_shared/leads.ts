/**
 * _shared/leads.ts
 *
 * FAZA 3 — the one way an edge function creates a row in `leads`.
 *
 * ── Why this module exists ───────────────────────────────────────────────────
 * REPORT 57 §11 found five lead writers that could not create a lead against
 * the production table at all: `telegram-webhook` inserted `name`, `channel`,
 * `score` and `metadata` (no such columns); `public-api` and `mcp` inserted
 * `name`, `email`, `phone`, `source`, `notes` (no such columns) and `mcp` sent no
 * `workspace_id` (NOT NULL); `meta-webhook` and `whatsapp-webhook` upserted
 * `ON CONFLICT (workspace_id, contact_identifier)` — a unique index that has
 * never existed, in the repo or in production — and omitted `user_id`,
 * `message_content` and `source_name`, all NOT NULL without a default.
 *
 * Each writer had invented its own idea of the table. This module carries the
 * real one, and nothing else: the columns below exist in production with the
 * nullability stated, verified 2026-09-15. No column is invented, no constraint
 * is invented, and the `leads` model is not changed to suit the callers.
 *
 * ── Contact de-duplication ───────────────────────────────────────────────────
 * `findOrCreateLead` returns the existing lead of the same
 * (workspace_id, contact_identifier) before it inserts. That is a lookup, not
 * a unique index: production has none, 30 of 31 rows carry a NULL
 * contact_identifier, and four other writers (email-poll, sms-webhook,
 * webchat-ingest, webhook-ingest) legitimately create one lead per message.
 * Two messages from the same new contact arriving in the same instant can
 * therefore still produce two rows — the same thing those four writers do
 * today — which is recorded, not hidden.
 *
 * ── Quota ────────────────────────────────────────────────────────────────────
 * The Faza 2 trigger `trg_leads_enforce_monthly_limit` refuses the insert with
 * SQLSTATE 23514 (check_violation) once the workspace owner's plan is at its
 * monthly limit. `leads` carries no CHECK constraint, so on this table 23514 is
 * that refusal and nothing else. It is surfaced as `status: "refused"` — a
 * result, never an exception — so a webhook can keep the message it already
 * stored and answer its provider normally. A returning contact is found before
 * any insert is attempted and is therefore never refused.
 */

/** Columns a writer may set. Every name is a real column of public.leads. */
export interface LeadInsert {
  /** NOT NULL. The account the lead belongs to (the channel owner, the API key owner, the signed-in user). */
  readonly user_id: string;
  /** NOT NULL. The workspace the lead belongs to — the unit of RLS and of the monthly limit. */
  readonly workspace_id: string;
  /** NOT NULL. The message that produced the lead ("" when there is none, e.g. an API-created lead without notes). */
  readonly message_content: string;
  /** NOT NULL. The sender as a human reads it: display name, phone number or email. */
  readonly source_name: string;
  /** NOT NULL (DB default 'telegram'; always set explicitly here). */
  readonly source_type: string;
  /** NOT NULL, DB default 'new'. */
  readonly status?: string;
  /** Nullable. The stable identity of the contact inside the workspace, used for de-duplication. */
  readonly contact_identifier?: string | null;
  /** Nullable. */
  readonly channel_type?: string | null;
  /** Nullable FK → conversation_threads. */
  readonly thread_id?: string | null;
  /** Nullable FK → inbox_messages. */
  readonly inbox_message_id?: string | null;
  /** NOT NULL, DB default now(). ISO timestamp. */
  readonly message_date?: string;
  /** Nullable. */
  readonly detected_keyword?: string | null;
  /** Nullable, DB default 0. */
  readonly intent_score?: number | null;
  /** Nullable. */
  readonly suggested_reply?: string | null;
}

export type LeadOutcome =
  | { readonly status: "created"; readonly leadId: string }
  | { readonly status: "existing"; readonly leadId: string }
  | { readonly status: "refused"; readonly leadId: null; readonly message: string }
  | { readonly status: "failed"; readonly leadId: null; readonly message: string; readonly code: string | null };

/** SQLSTATE the Faza 2 trigger raises: `USING ERRCODE = 'check_violation'`. */
export const LEAD_QUOTA_SQLSTATE = "23514";

type PostgrestErrorShape = { code?: string | null; message?: string | null } | null | undefined;

function outcomeFromError(error: PostgrestErrorShape): LeadOutcome {
  const code = error?.code ?? null;
  const message = error?.message ?? "lead insert failed";
  if (code === LEAD_QUOTA_SQLSTATE) return { status: "refused", leadId: null, message };
  return { status: "failed", leadId: null, message, code };
}

/**
 * The most recent lead of this contact in this workspace, or null.
 * Workspace-scoped by construction: the identifier is never looked up across workspaces.
 */
export async function findLeadByContact(
  sb: any,
  workspaceId: string,
  contactIdentifier: string,
): Promise<string | null> {
  const { data, error } = await sb
    .from("leads")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("contact_identifier", contactIdentifier)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`lead lookup failed: ${error.message}`);
  return data?.id ?? null;
}

/** Insert one lead. Never throws for a quota refusal or a database error: it reports them. */
export async function createLead(sb: any, row: LeadInsert): Promise<LeadOutcome> {
  const { data, error } = await sb
    .from("leads")
    .insert({
      user_id: row.user_id,
      workspace_id: row.workspace_id,
      message_content: row.message_content,
      source_name: row.source_name,
      source_type: row.source_type,
      status: row.status ?? "new",
      contact_identifier: row.contact_identifier ?? null,
      channel_type: row.channel_type ?? null,
      thread_id: row.thread_id ?? null,
      inbox_message_id: row.inbox_message_id ?? null,
      message_date: row.message_date ?? new Date().toISOString(),
      detected_keyword: row.detected_keyword ?? null,
      intent_score: row.intent_score ?? 0,
      suggested_reply: row.suggested_reply ?? null,
    })
    .select("id")
    .single();
  if (error) return outcomeFromError(error);
  if (!data?.id) return { status: "failed", leadId: null, message: "lead insert returned no id", code: null };
  return { status: "created", leadId: data.id };
}

/**
 * Return the workspace's existing lead for this contact, or create one.
 * Without a contact_identifier there is nothing to match on, so it creates.
 */
export async function findOrCreateLead(sb: any, row: LeadInsert): Promise<LeadOutcome> {
  if (row.contact_identifier) {
    const existing = await findLeadByContact(sb, row.workspace_id, row.contact_identifier);
    if (existing) return { status: "existing", leadId: existing };
  }
  return createLead(sb, row);
}
