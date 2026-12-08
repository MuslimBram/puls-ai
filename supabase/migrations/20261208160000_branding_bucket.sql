-- Logot e Branding-ut: bucket publik "branding".
-- Lexohet nga kushdo (logoja shfaqet në faqe dhe email).
-- Shkruan vetëm pronari ose anëtarët e workspace-it, brenda dosjes <workspace_id>/.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('branding', 'branding', true, 5242880,
        ARRAY['image/png','image/jpeg','image/webp','image/svg+xml','image/x-icon','image/vnd.microsoft.icon','image/gif'])
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.can_write_branding_object(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ws uuid;
BEGIN
  BEGIN
    v_ws := (storage.foldername(p_name))[1]::uuid;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;
  RETURN auth.uid() IS NOT NULL AND (
    public.is_workspace_member(auth.uid(), v_ws)
    OR EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_ws AND owner_id = auth.uid()));
END $$;
REVOKE ALL ON FUNCTION public.can_write_branding_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_branding_object(text) TO authenticated;

CREATE POLICY branding_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'branding' AND public.can_write_branding_object(name));
CREATE POLICY branding_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'branding' AND public.can_write_branding_object(name));
CREATE POLICY branding_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'branding' AND public.can_write_branding_object(name))
  WITH CHECK (bucket_id = 'branding' AND public.can_write_branding_object(name));
CREATE POLICY branding_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'branding' AND public.can_write_branding_object(name));
