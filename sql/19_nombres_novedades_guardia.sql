-- Permite mostrar el nombre del guarda que registró una novedad sin
-- conceder lectura directa de perfiles a las cuentas de vigilancia.
create or replace function public.app_nombres_novedades_guardia(p_novedad_ids uuid[])
returns table (novedad_id uuid, nombre_completo text)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, u.nombre_completo
  from public.novedades_porteria as n
  join public.usuarios as u on u.id = n.creado_por_id
  where (public.app_es_guardia() or public.app_es_administrador())
    and n.id = any(coalesce(p_novedad_ids, array[]::uuid[]));
$$;

revoke all on function public.app_nombres_novedades_guardia(uuid[]) from public, anon;
grant execute on function public.app_nombres_novedades_guardia(uuid[]) to authenticated;
