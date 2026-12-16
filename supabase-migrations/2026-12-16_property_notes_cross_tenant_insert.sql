-- ----------------------------------------------------------------------------
-- property_notes: close cross-tenant note insertion (security fix, 16 Dec 2026).
-- Gated production change.
--
-- WHAT:
--   property_notes_insert: the author check and the property-access check are
--     now BOTH required (were joined by OR).
--   property_notes_update: WITH CHECK now requires the author branch to also
--     have access to the (new) property_id. USING is unchanged.
--   property_notes_select and property_notes_delete are NOT touched.
--
-- WHY (exploit): the insert check was
--     (user_id = caller OR has_property_access(property_id)) AND user_email = caller's email
--   so any signed-in user who set user_id to themselves could insert a note
--   against ANY property_id, including another company's property; the note
--   then showed in that company's notes timeline. The update check let a
--   note's author change property_id the same way. Reported externally
--   15 Dec 2026; the only cross-tenant row in production is the reporter's
--   own demonstration between two test accounts (11 Dec 2026).
--
-- CLIENT BEHAVIOUR CHANGE: none. createNote (src/lib/api/properties.js) always
--   sends the caller's own id and email for a property the caller has open.
--   Any member (viewers included) may still add notes, as before.
--
-- Idempotent: DROP POLICY IF EXISTS + CREATE POLICY.
--
-- ROLLBACK (restores the live policy text verified 16 Dec 2026):
--   DROP POLICY IF EXISTS property_notes_insert ON public.property_notes;
--   CREATE POLICY property_notes_insert ON public.property_notes
--     FOR INSERT TO public
--     WITH CHECK (((user_id = (SELECT auth.uid())) OR has_property_access(property_id))
--       AND ((user_email = (SELECT auth.email())) OR is_developer()));
--   DROP POLICY IF EXISTS property_notes_update ON public.property_notes;
--   CREATE POLICY property_notes_update ON public.property_notes
--     FOR UPDATE TO public
--     USING (is_developer() OR (user_id = (SELECT auth.uid())) OR has_property_permission(property_id, 'write'))
--     WITH CHECK (is_developer() OR (user_id = (SELECT auth.uid())) OR has_property_permission(property_id, 'write'));
--   NOTIFY pgrst, 'reload schema';
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS property_notes_insert ON public.property_notes;
CREATE POLICY property_notes_insert ON public.property_notes
  FOR INSERT TO public
  WITH CHECK (
    public.has_property_access(property_id)
    AND (
      is_developer()
      OR (
        user_id = (SELECT auth.uid())
        AND user_email = (SELECT auth.email())
      )
    )
  );

DROP POLICY IF EXISTS property_notes_update ON public.property_notes;
CREATE POLICY property_notes_update ON public.property_notes
  FOR UPDATE TO public
  USING (
    is_developer()
    OR (user_id = (SELECT auth.uid()))
    OR public.has_property_permission(property_id, 'write')
  )
  WITH CHECK (
    is_developer()
    OR (
      user_id = (SELECT auth.uid())
      AND public.has_property_access(property_id)
    )
    OR public.has_property_permission(property_id, 'write')
  );

NOTIFY pgrst, 'reload schema';
