# The four AIs of Pulse AI, and the failover rule

Pulse AI runs four kinds of AI. Each has its own role and must not take over another's job.

| AI | Role | Where it runs |
| --- | --- | --- |
| AI Help | Helps visitors of Pulse AI itself (the floating help bot). | `ai-help-bot` |
| Business AI | Answers each business's own visitors in comments and DMs. Uses only that business's knowledge (always filtered by workspace/business), in a human, personal tone. | `inbound-ai-reply`, `dedicated-ai-reply`, `generate-reply` |
| Scanner AI | Reads a business's sites and sources and builds its knowledge: contacts, social links, history, services, products, location, how it works, goals, competitors. | `business-scan-extract`, the AI Scanner tick |
| LEAH | The user's own assistant for creating text, images, video, voice and connected work. | `leah-chat` |

## Rule 1 — Failover: when one AI stops, the next continues

If a provider is out of quota, down, or errors, the work moves on to the next provider; the user or visitor never sees a dead end.

- AI Help, Business AI and Scanner AI go through `ai-router`, which has multi-provider chains, reserve providers and provider health.
- LEAH tries its candidates in order (bring-your-own key, then platform providers) in `leah-chat`.
- A request whose outcome is unknown (`ProviderUnknownOutcomeError`) is not retried on another provider, so nobody is billed twice.

New code that calls an AI must go through one of these two paths. A direct call to a single provider with no fallback is a bug.

## Rule 2 — Isolation: one business never sees another's data

Every read of business knowledge is filtered by `workspace_id` (and `business_id` where the table has it). The Business AI never mentions another business. Files uploaded for a business live in the private `knowledge-documents` bucket under `<user id>/<workspace id>/...`.
