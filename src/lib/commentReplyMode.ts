// What the business chose for comments, kept in ai_agent_configs.enabled_agents.comment_replies.
export type CommentReplyMode = "off" | "public" | "dm" | "both";

/** Reads the comment mode out of ai_agent_configs.enabled_agents; anything unknown means off. */
export function commentModeOf(enabledAgents: unknown): CommentReplyMode {
  const value = (enabledAgents && typeof enabledAgents === "object" ? (enabledAgents as Record<string, unknown>).comment_replies : null);
  return value === "public" || value === "dm" || value === "both" ? value : "off";
}

/** Keeps every other key of enabled_agents and sets only the comment mode. */
export function withCommentMode(enabledAgents: unknown, mode: CommentReplyMode): Record<string, unknown> {
  const base = enabledAgents && typeof enabledAgents === "object" && !Array.isArray(enabledAgents) ? { ...(enabledAgents as Record<string, unknown>) } : {};
  base.comment_replies = mode;
  return base;
}
