-- property_documents.file_url: drop NOT NULL.
--
-- APPLIED TO PRODUCTION (hqrhqbkqxzllmzhcofrh) 2026-12-06 as migration
-- property_documents_file_url_nullable.
--
-- The property-documents bucket is private. Since the security remediation the
-- app stores only file_path and signs a URL on demand, so no insert sends
-- file_url any more (Documents tab upload, compliance certificates, mortgage
-- extraction, deal -> property carry-over). The NOT NULL left over from the
-- public-URL era rejected every one of those inserts: only 2 property
-- documents had ever saved, the last on 2026-04-23, and converting the
-- 31 Lyndhurst Terrace deal on 2026-12-06 lost its photo and completion
-- statement (both re-attached by hand the same night).

alter table public.property_documents alter column file_url drop not null;
