-- Rolls back 0020. Re-run admin_mark_fulfilled from migration 0006 afterwards. Drops new tables and their data.
drop function if exists public.admin_reconciliation(int), public.admin_ops_exceptions(), public.admin_configurator_file(uuid), public.admin_configurator_advance(uuid, text, text), public.admin_configurator_list(text),
  public.configurator_file_remove(text), public.configurator_file_add(text, text, text), public.configurator_submit(jsonb), public.storefront_product_evidence(text), public.admin_evidence_list(text),
  public.admin_evidence_verify(uuid, boolean), public.admin_evidence_save(jsonb), public.admin_replacement_list(uuid), public.admin_replacement_advance(uuid, text, uuid, text, text), public.admin_replacement_request(uuid, text, int, text),
  public.admin_shipments_for_order(uuid), public.admin_tracking_add(uuid, text, text), public.admin_shipment_create(uuid, jsonb, text, text, text), public.admin_price_rollback(uuid, text), public.admin_price_history(uuid, text, text),
  public.admin_agreement_list(uuid), public.admin_agreement_advance(uuid, text, text), public.admin_agreement_save(jsonb), public.storefront_content(text, text), public.admin_locale_list(), public.admin_locale_set(text, boolean),
  public.admin_content_publish(uuid, boolean), public.admin_content_list(text), public.admin_content_save(jsonb);
drop table if exists public.configurator_files, public.configurator_requests, public.product_evidence, public.replacement_orders, public.tracking_events, public.shipment_items, public.shipments,
  public.agreement_events, public.distributor_agreements, public.content_versions, public.content_pages, public.locales;
drop sequence if exists public.config_number_seq;
drop function if exists app.require_fresh(), app.fresh_mfa();
