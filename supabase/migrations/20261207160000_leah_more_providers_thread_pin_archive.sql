-- More AI providers for workspace keys (all OpenAI-compatible APIs).
alter table public.leah_workspace_provider_bindings drop constraint if exists leah_workspace_provider_bindings_provider_check;
alter table public.leah_workspace_provider_bindings add constraint leah_workspace_provider_bindings_provider_check
  check (provider = any (array['openai','anthropic','gemini','deepseek','kimi','zai','groq','cerebras','openrouter','mistral','xai','fireworks']));
alter table public.leah_provider_validation_events drop constraint if exists leah_provider_validation_events_provider_check;
alter table public.leah_provider_validation_events add constraint leah_provider_validation_events_provider_check
  check (provider = any (array['openai','anthropic','gemini','deepseek','kimi','zai','groq','cerebras','openrouter','mistral','xai','fireworks']));

-- Conversations can be pinned to the top or archived out of the list.
alter table public.leah_work_threads add column if not exists pinned_at timestamptz;
alter table public.leah_work_threads add column if not exists archived_at timestamptz;
