drop function public.adjust_stock(uuid, uuid, int, text, text), public.reserve_stock(uuid, uuid, int, interval, text),
  public.commit_reservation(uuid), public.release_reservation(uuid), public.expire_reservations(), app.close_reservation(uuid, text);
drop table public.reservations, public.stock_movements, public.inventory_balances, public.stock_locations;
drop function app.can_see_stock();
