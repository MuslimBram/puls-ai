# The five AIs of Pulse AI, and the failover rule

Pulse AI runs five kinds of AI. Each has its own role and must not take over another's job. The role of each is written once, in `supabase/functions/_shared/ai-roles.ts`, and every function that calls a model starts its system instruction with `roleCharter(<role>)`, so the model knows who it is, what it never does and which AI handles the rest.

| AI | Role | Where it runs |
| --- | --- | --- |
| AI Help | Answers visitors' questions about Pulse AI itself, with the matching link. It is the assistant of Pulse AI, not of a shop that uses Pulse AI. | `ai-help-bot` |
| Business AI | Replies to a business's customers on its behalf. For inbound messages (WhatsApp, Telegram, email, website chat, Messenger) it uses that business's own knowledge, and respects the agent settings and the contact's consent (STOP opts out). Manual replies are written from the Inbox. Replying to public comments on posts is **not** implemented in `inbound-ai-reply` today. | `inbound-ai-reply`, `dedicated-ai-reply`, `generate-reply` |
| Scanner AI | Analyzes for the business; never replies to customers. Scans the added sources and configured competitors and produces recommendations, including what, where and when to post. A suggestion is stored as pending in `ai_suggested_actions`; the scanner itself never publishes (a person approves it through `ai-action-approve`). | `business-scan-extract`, `generate-ai-suggestions` (scanner) |
| LEAH | Generates text, photos, video and voice, and creates pages, documents, presentations, spreadsheets and sites. | `leah-chat` |
| Call Center AI | The voice receptionist of one business. Answers that business's inbound phone calls: greets, takes a message, books, qualifies the lead and hands over to a person when asked. Not a text chatbot, not AI Help, not LEAH, not the scanner. | `voice-ai-relay` (called from `twilio-inbound-call`) |

## Rule 1 — Failover: when one AI stops, the next continues

If a provider is out of quota, down, or errors, the work moves on to the next provider; the user or visitor never sees a dead end.

- AI Help, Business AI, Call Center AI and Scanner AI go through `ai-router`, which has multi-provider chains, reserve providers and provider health.
- LEAH tries its candidates in order (bring-your-own key, then platform providers) in `leah-chat`.
- A request whose outcome is unknown (`ProviderUnknownOutcomeError`) is not retried on another provider, so nobody is billed twice.

New code that calls an AI must go through one of these two paths. A direct call to a single provider with no fallback is a bug.

## Rule 2 — Isolation: one business never sees another's data

Every read of business knowledge is filtered by `workspace_id` (and `business_id` where the table has it). The Business AI never mentions another business. Files uploaded for a business live in the private `knowledge-documents` bucket under `<user id>/<workspace id>/...`.

## Rule 3 — One role per AI

When an AI is asked for something that belongs to another AI, it says in one sentence which AI handles it and stays in its own role. LEAH does not describe Pulse AI's products as a support desk (that is AI Help); AI Help does not write pages or documents (that is LEAH); the Business AI never presents itself as Pulse AI or LEAH; the Call Center AI speaks only on phone calls; the Scanner AI never talks to customers. A new AI call must start with `roleCharter(...)` for the role it plays.
