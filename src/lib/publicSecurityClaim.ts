/**
 * publicSecurityClaim — single authoritative source for public security wording.
 *
 * ╔══════════════════════════════════════════════════════════════════════╗
 * ║  NEVER claim: SOC 2 certified, ISO 27001 certified, GDPR certified, ║
 * ║  HIPAA compliant, or fully production-verified cross-workspace       ║
 * ║  isolation.                                                          ║
 * ╚══════════════════════════════════════════════════════════════════════╝
 *
 * Local/canonical runtime verification = PASS.
 * Remote production verification remains pending production
 * alignment/deployment.
 *
 * Import this module wherever public security claims need to appear.
 * Do NOT duplicate or paraphrase these strings in ad-hoc component copy.
 */

export const SECURITY_CLAIM = {
  /**
   * Short headline for badges, cards, hero sections.
   */
  headline: "Built for Business Security",

  /**
   * One-sentence summary suitable for marketing copy.
   * Does NOT claim certification or production-verified isolation.
   */
  summary:
    "Pulse AI is designed with role-based access controls, encrypted data in transit, and session security.",

  /**
   * Detailed multi-point list. Each item is independently true and evidenced.
   */
  points: [
    "Role-based access control (RBAC)",
    "Data encrypted in transit (TLS)",
    "Session security with automatic expiry",
    "Workspace-scoped data access enforced at the application layer",
  ] as const,

  /**
   * Legal-safe disclaimer. Must accompany any claim of compliance.
   * Local/canonical runtime verification = PASS.
   * Remote production verification remains pending production alignment/deployment.
   */
  disclaimer:
    "Local/canonical runtime verification: PASS. " +
    "Remote production cross-workspace isolation verification remains pending production alignment and deployment. " +
    "Pulse AI does not currently hold SOC 2, ISO 27001, GDPR, or HIPAA certifications.",

  /**
   * Short badge label. Use for trust badges, footers, header bars.
   * There is no external security review, so the badge uses the headline.
   */
  badgeLabel: "Built for Business Security",

  /**
   * Public tooltip text. The internal verification status in `disclaimer`
   * is for the team, not for visitors.
   */
  publicNote: "Pulse AI does not currently hold SOC 2, ISO 27001, GDPR, or HIPAA certifications.",
} as const;

/** Albanian wording of the same public claims. */
export const SECURITY_CLAIM_SQ = {
  badgeLabel: "Ndërtuar për sigurinë e biznesit",
  publicNote: "Pulse AI aktualisht nuk ka certifikime SOC 2, ISO 27001, GDPR apo HIPAA.",
  points: [
    "Qasje sipas roleve (RBAC)",
    "Të dhëna të enkriptuara gjatë transmetimit (TLS)",
    "Siguri e sesionit me skadim automatik",
    "Qasja në të dhëna e kufizuar sipas workspace-it në nivelin e aplikacionit",
  ],
} as const;

export type SecurityClaimKeys = keyof typeof SECURITY_CLAIM;
