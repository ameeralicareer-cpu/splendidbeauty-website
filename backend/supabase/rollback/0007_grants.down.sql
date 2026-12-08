-- Nothing to undo safely: removing grants would lock the application out, and the earlier
-- rollback files drop the objects together with their permissions.
select 1;
