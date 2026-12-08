drop function public.create_business(text, text, text), public.review_business(uuid, text);
drop table public.audit_events, public.trade_applications, public.business_memberships, public.businesses, public.role_assignments, public.profiles;
drop schema app cascade;
