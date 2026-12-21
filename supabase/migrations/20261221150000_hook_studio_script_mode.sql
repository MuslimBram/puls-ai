-- Hook Studio: allow the new "script" mode (hook -> full 5-part script).
ALTER TABLE public.hook_studio_generations DROP CONSTRAINT IF EXISTS hook_studio_generations_mode_check;
ALTER TABLE public.hook_studio_generations
  ADD CONSTRAINT hook_studio_generations_mode_check CHECK (mode = ANY (ARRAY['hooks','calendar','competitor','script']));
