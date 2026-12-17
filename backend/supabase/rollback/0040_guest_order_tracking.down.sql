-- Rollback for 0040: removes the guest tracking function. The older public.track_order keeps working.
drop function if exists public.track_order_details(text, text, boolean);
