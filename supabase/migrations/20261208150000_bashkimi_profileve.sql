-- Bashkimi i profileve: nje person per çdo klient, i lidhur me te gjitha kanalet e tij.
--
-- Tabelat ndjekin skemen e _shared/identity-graph.ts (canonical_persons,
-- identity_nodes, identity_links). Migrimi i vjeter 20260822140000 nuk u
-- aplikua kurre sepse prek social_engagement_events, qe nuk ekziston; ketu
-- jane vetem pjeset qe nuk varen prej saj.
--
-- Rregullat e lidhjes automatike (pa AI, pa emra):
--   * çdo kontakt hyres krijon nje nyje "provider_actor" (kanali + identifikuesi);
--   * WhatsApp/SMS: identifikuesi eshte numer telefoni -> nyje "phone";
--   * email, ose email i shkruar ne chat-in e faqes -> nyje "email";
--   * dy kanale bashkohen VETEM kur ndajne te njejtin telefon ose email;
--   * Telegram, Messenger etj. mbeten veç, derisa pronari t'i bashkoje.
-- Leja (contact_consent) mbetet per çdo kanal dhe nuk preket ketu.

-- 1. Tabelat -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.canonical_persons (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  display_label text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_canonical_persons_workspace
  ON public.canonical_persons (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.identity_nodes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  node_type        text        NOT NULL CHECK (node_type IN
                     ('provider_actor','email','phone','pseudonymous_token','crm_contact')),
  provider         text,
  provider_scope   text,
  external_id      text        NOT NULL,
  normalized_value text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_identity_node_per_workspace
    UNIQUE NULLS NOT DISTINCT (workspace_id, node_type, provider, provider_scope, normalized_value),
  CONSTRAINT chk_provider_actor_has_provider
    CHECK (node_type <> 'provider_actor' OR (provider IS NOT NULL AND provider_scope IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_identity_nodes_lookup
  ON public.identity_nodes (workspace_id, node_type, provider, normalized_value);

CREATE TABLE IF NOT EXISTS public.identity_links (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  canonical_person_id    uuid        NOT NULL REFERENCES public.canonical_persons(id) ON DELETE CASCADE,
  identity_node_id       uuid        NOT NULL REFERENCES public.identity_nodes(id) ON DELETE CASCADE,
  linkage_type           text        NOT NULL CHECK (linkage_type IN
                           ('authenticated_account','verified_email','verified_phone',
                            'crm_match','provider_verified','explicit_confirmation')),
  verified_identifier    text        NOT NULL,
  source_system          text        NOT NULL,
  verification_timestamp timestamptz NOT NULL,
  confidence             text        NOT NULL DEFAULT 'deterministic'
                           CHECK (confidence IN ('deterministic','probabilistic')),
  is_revoked             boolean     NOT NULL DEFAULT false,
  revoked_at             timestamptz,
  revocation_reason      text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
-- Nje nyje i perket ne çdo moment vetem nje personi.
CREATE UNIQUE INDEX IF NOT EXISTS uq_identity_link_active_node
  ON public.identity_links (workspace_id, identity_node_id) WHERE is_revoked = false;
CREATE INDEX IF NOT EXISTS idx_identity_links_person
  ON public.identity_links (canonical_person_id, is_revoked);

-- 2. Leximi: vetem pronari dhe anetaret e workspace-it -------------------------

ALTER TABLE public.canonical_persons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_nodes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_links    ENABLE ROW LEVEL SECURITY;

CREATE POLICY canonical_persons_read ON public.canonical_persons FOR SELECT TO authenticated
  USING (public.is_workspace_member(auth.uid(), workspace_id)
         OR EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = workspace_id AND w.owner_id = auth.uid()));
CREATE POLICY identity_nodes_read ON public.identity_nodes FOR SELECT TO authenticated
  USING (public.is_workspace_member(auth.uid(), workspace_id)
         OR EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = workspace_id AND w.owner_id = auth.uid()));
CREATE POLICY identity_links_read ON public.identity_links FOR SELECT TO authenticated
  USING (public.is_workspace_member(auth.uid(), workspace_id)
         OR EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = workspace_id AND w.owner_id = auth.uid()));
-- Shkrimi behet vetem nga funksionet me poshte (SECURITY DEFINER) ose service_role.

-- 3. Siguria: personi, nyja dhe lidhja ne te njejtin workspace -----------------

CREATE OR REPLACE FUNCTION public.enforce_identity_link_workspace_isolation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT workspace_id FROM canonical_persons WHERE id = NEW.canonical_person_id) IS DISTINCT FROM NEW.workspace_id
     OR (SELECT workspace_id FROM identity_nodes WHERE id = NEW.identity_node_id) IS DISTINCT FROM NEW.workspace_id THEN
    RAISE EXCEPTION 'identity_link: workspace mismatch';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_identity_link_workspace_isolation
  BEFORE INSERT OR UPDATE ON public.identity_links
  FOR EACH ROW EXECUTE FUNCTION public.enforce_identity_link_workspace_isolation();

-- 4. Normalizimi ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pulse_norm_phone(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d ~ '^[0-9]{8,15}$' THEN d END
  FROM (SELECT regexp_replace(regexp_replace(coalesce(p,''), '[^0-9+]', '', 'g'), '^(\+|00)', '') AS d) s
$$;

CREATE OR REPLACE FUNCTION public.pulse_norm_email(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN e ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' THEN e END
  FROM (SELECT lower(trim(coalesce(p,''))) AS e) s
$$;

-- 5. Nyje + lidhje ---------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pulse_identity_node(
  p_ws uuid, p_type text, p_provider text, p_value text, p_raw text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO identity_nodes (workspace_id, node_type, provider, provider_scope, external_id, normalized_value)
  VALUES (p_ws, p_type, p_provider, CASE WHEN p_provider IS NOT NULL THEN 'pulse' END, p_raw, p_value)
  ON CONFLICT ON CONSTRAINT uq_identity_node_per_workspace DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM identity_nodes
     WHERE workspace_id = p_ws AND node_type = p_type
       AND provider IS NOT DISTINCT FROM p_provider
       AND provider_scope IS NOT DISTINCT FROM (CASE WHEN p_provider IS NOT NULL THEN 'pulse' END)
       AND normalized_value = p_value;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.pulse_identity_person_of(p_ws uuid, p_node uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT canonical_person_id FROM identity_links
   WHERE workspace_id = p_ws AND identity_node_id = p_node AND is_revoked = false LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.pulse_identity_link(
  p_ws uuid, p_person uuid, p_node uuid, p_type text, p_ident text, p_source text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO identity_links (workspace_id, canonical_person_id, identity_node_id, linkage_type,
                              verified_identifier, source_system, verification_timestamp)
  VALUES (p_ws, p_person, p_node, p_type, p_ident, p_source, now())
  ON CONFLICT (workspace_id, identity_node_id) WHERE is_revoked = false DO NOTHING;
END $$;

-- Thirret per çdo kontakt hyres. Kthen personin.
CREATE OR REPLACE FUNCTION public.pulse_identity_attach(
  p_ws uuid, p_channel text, p_identifier text, p_name text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ident  text := nullif(trim(coalesce(p_identifier,'')), '');
  v_actor  uuid; v_strong uuid; v_person uuid; v_strong_person uuid;
  v_kind   text; v_value text; v_ltype text;
BEGIN
  IF p_ws IS NULL OR p_channel IS NULL OR v_ident IS NULL THEN RETURN NULL; END IF;

  v_actor := pulse_identity_node(p_ws, 'provider_actor', p_channel, lower(v_ident), v_ident);

  -- Vetem keto kanale japin telefon/email te sigurt.
  IF p_channel IN ('whatsapp','sms') THEN
    v_kind := 'phone'; v_value := pulse_norm_phone(v_ident); v_ltype := 'provider_verified';
  ELSIF p_channel = 'email' THEN
    v_kind := 'email'; v_value := pulse_norm_email(v_ident); v_ltype := 'provider_verified';
  ELSIF p_channel = 'website_chat' THEN
    -- Email-i qe klienti shkruan vete ne chat.
    v_kind := 'email'; v_value := pulse_norm_email(v_ident); v_ltype := 'explicit_confirmation';
  END IF;
  IF v_value IS NOT NULL THEN
    v_strong := pulse_identity_node(p_ws, v_kind, NULL, v_value, v_ident);
    v_strong_person := pulse_identity_person_of(p_ws, v_strong);
  END IF;

  v_person := coalesce(pulse_identity_person_of(p_ws, v_actor), v_strong_person);
  IF v_person IS NULL THEN
    INSERT INTO canonical_persons (workspace_id, display_label)
    VALUES (p_ws, nullif(trim(coalesce(p_name,'')), '')) RETURNING id INTO v_person;
  ELSIF p_name IS NOT NULL AND trim(p_name) <> '' THEN
    UPDATE canonical_persons SET display_label = coalesce(display_label, trim(p_name)), updated_at = now()
     WHERE id = v_person AND display_label IS NULL;
  END IF;

  PERFORM pulse_identity_link(p_ws, v_person, v_actor, 'provider_verified', v_ident, p_channel);
  IF v_strong IS NOT NULL AND v_strong_person IS NULL THEN
    PERFORM pulse_identity_link(p_ws, v_person, v_strong, v_ltype, v_value, p_channel);
  END IF;
  RETURN v_person;
END $$;

-- 6. Trigger mbi mesazhet hyrese (asnje funksion Supabase nuk ndryshon) ----------

CREATE OR REPLACE FUNCTION public.trg_inbox_identity_attach()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.direction = 'inbound' THEN
    BEGIN
      PERFORM pulse_identity_attach(NEW.workspace_id, NEW.channel_type, NEW.sender_identifier, NEW.sender_name);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'pulse_identity_attach: %', SQLERRM;  -- mesazhi ruhet gjithsesi
    END;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_inbox_identity_attach
  AFTER INSERT ON public.inbox_messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_inbox_identity_attach();

-- 7. Butonat e CRM-se: Bashko / Ndaj (vetem pronari ose anetaret) --------------

CREATE OR REPLACE FUNCTION public.pulse_can_manage_workspace(p_ws uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.is_workspace_member(auth.uid(), p_ws)
    OR EXISTS (SELECT 1 FROM workspaces WHERE id = p_ws AND owner_id = auth.uid()))
$$;

-- Bashko personin p_from te p_into. Lidhjet e vjetra mbeten si histori (te revokuara).
CREATE OR REPLACE FUNCTION public.merge_canonical_persons(p_into uuid, p_from uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ws uuid; r record;
BEGIN
  SELECT workspace_id INTO v_ws FROM canonical_persons WHERE id = p_into;
  IF v_ws IS NULL OR p_into = p_from
     OR (SELECT workspace_id FROM canonical_persons WHERE id = p_from) IS DISTINCT FROM v_ws THEN
    RAISE EXCEPTION 'merge: invalid persons';
  END IF;
  IF NOT pulse_can_manage_workspace(v_ws) THEN RAISE EXCEPTION 'Forbidden'; END IF;

  FOR r IN SELECT * FROM identity_links
            WHERE canonical_person_id = p_from AND is_revoked = false LOOP
    UPDATE identity_links SET is_revoked = true, revoked_at = now(),
           revocation_reason = 'merged_into:' || p_into WHERE id = r.id;
    INSERT INTO identity_links (workspace_id, canonical_person_id, identity_node_id, linkage_type,
                                verified_identifier, source_system, verification_timestamp)
    VALUES (v_ws, p_into, r.identity_node_id, 'explicit_confirmation', r.verified_identifier,
            'owner:' || auth.uid(), now());
  END LOOP;
  UPDATE canonical_persons SET display_label = coalesce(display_label,
           (SELECT display_label FROM canonical_persons WHERE id = p_from)), updated_at = now()
   WHERE id = p_into;
  RETURN p_into;
END $$;

-- Ndaj nje kanal (nyje) nga personi: behet person me vete.
CREATE OR REPLACE FUNCTION public.split_identity_node(p_node uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ws uuid; v_link identity_links%ROWTYPE; v_new uuid;
BEGIN
  SELECT workspace_id INTO v_ws FROM identity_nodes WHERE id = p_node;
  IF v_ws IS NULL THEN RAISE EXCEPTION 'split: node not found'; END IF;
  IF NOT pulse_can_manage_workspace(v_ws) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT * INTO v_link FROM identity_links
   WHERE identity_node_id = p_node AND is_revoked = false;
  IF v_link.id IS NULL THEN RAISE EXCEPTION 'split: node not linked'; END IF;

  UPDATE identity_links SET is_revoked = true, revoked_at = now(),
         revocation_reason = 'split_by:' || auth.uid() WHERE id = v_link.id;
  INSERT INTO canonical_persons (workspace_id) VALUES (v_ws) RETURNING id INTO v_new;
  INSERT INTO identity_links (workspace_id, canonical_person_id, identity_node_id, linkage_type,
                              verified_identifier, source_system, verification_timestamp)
  VALUES (v_ws, v_new, p_node, 'explicit_confirmation', v_link.verified_identifier,
          'owner:' || auth.uid(), now());
  RETURN v_new;
END $$;

REVOKE ALL ON FUNCTION public.pulse_identity_node(uuid,text,text,text,text)      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pulse_identity_person_of(uuid,uuid)               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pulse_identity_link(uuid,uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pulse_identity_attach(uuid,text,text,text)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_inbox_identity_attach()                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_canonical_persons(uuid,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.split_identity_node(uuid)          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_canonical_persons(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.split_identity_node(uuid)          TO authenticated;

-- 8. Pamja per CRM-ne: një rresht për çdo kanal të personit -----------------------

CREATE OR REPLACE VIEW public.person_channels
WITH (security_invoker = true) AS
SELECT p.workspace_id,
       p.id               AS person_id,
       p.display_label,
       n.id               AS node_id,
       coalesce(n.provider, n.node_type) AS channel,
       n.node_type,
       n.external_id      AS identifier,
       l.linkage_type,
       l.source_system,
       l.created_at       AS linked_at
FROM public.canonical_persons p
JOIN public.identity_links l ON l.canonical_person_id = p.id AND l.is_revoked = false
JOIN public.identity_nodes n ON n.id = l.identity_node_id;

GRANT SELECT ON public.person_channels TO authenticated;

-- 9. Kontaktet ekzistuese ------------------------------------------------------------

SELECT public.pulse_identity_attach(m.workspace_id, m.channel_type, m.sender_identifier, m.sender_name)
FROM (SELECT DISTINCT ON (workspace_id, channel_type, sender_identifier)
             workspace_id, channel_type, sender_identifier, sender_name
        FROM public.inbox_messages
       WHERE direction = 'inbound' AND coalesce(sender_identifier,'') <> ''
       ORDER BY workspace_id, channel_type, sender_identifier, message_timestamp DESC) m;
