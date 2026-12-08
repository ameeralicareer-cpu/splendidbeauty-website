-- Supabase no longer grants access to new objects automatically, so every permission is stated here.
-- Row level security and the role checks inside each function still decide what a user can do.
grant usage on schema public to anon, authenticated, service_role;

-- The server key is used only by the server-side API.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema app to service_role;

-- Yes/no permission helpers used by the security policies. The "app" schema is not exposed by the API.
grant execute on function app.mfa(), app.has_role(text[]), app.is_admin(), app.is_owner(), app.is_member(uuid),
  app.is_approved_member(uuid), app.has_approved_business(), app.can_edit_catalogue(), app.can_see_stock(),
  app.is_staff(), app.can_see_orders(), app.require(boolean) to anon, authenticated;
