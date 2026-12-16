-- 0036: the admin overview counted thousands of draft prices one row at a time through row security.
-- It checks the staff role first, so it can run with the owner's rights and count directly.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.
alter function public.admin_overview() security definer;
