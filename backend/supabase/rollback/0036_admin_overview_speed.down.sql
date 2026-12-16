-- Rollback for 0036.
alter function public.admin_overview() security invoker;
