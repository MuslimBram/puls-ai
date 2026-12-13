-- AI Scanner suggestions are written in the workspace owner's name (user_id = owner).
-- With only "user_id = auth.uid()", other members of the workspace could not see or
-- mark them. Let members of the same workspace read and update them. Insert and
-- delete stay with the row's own user.
DROP POLICY IF EXISTS "Workspace members read ai actions" ON public.ai_suggested_actions;
CREATE POLICY "Workspace members read ai actions"
  ON public.ai_suggested_actions
  FOR SELECT
  TO authenticated
  USING (workspace_id IS NOT NULL AND public.has_workspace_access(workspace_id));

DROP POLICY IF EXISTS "Workspace members update ai actions" ON public.ai_suggested_actions;
CREATE POLICY "Workspace members update ai actions"
  ON public.ai_suggested_actions
  FOR UPDATE
  TO authenticated
  USING (workspace_id IS NOT NULL AND public.has_workspace_access(workspace_id))
  WITH CHECK (workspace_id IS NOT NULL AND public.has_workspace_access(workspace_id));
