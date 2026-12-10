-- Relaciona los avisos con sus comunicados y limpia avisos desactivados/eliminados.
-- Requiere sql/16_gestion_publicacion_comunicados.sql.
-- Ejecutar solo en el proyecto Supabase de Condominio.

begin;

alter table public.notificaciones
  add column if not exists comunicado_id uuid references public.comunicados(id) on delete cascade;

create index if not exists notificaciones_comunicado_idx
  on public.notificaciones (comunicado_id)
  where comunicado_id is not null;

-- Vincula avisos anteriores cuando el título identifica un único comunicado.
with comunicados_unicos as (
  select titulo, (array_agg(id order by id))[1] as id
  from public.comunicados
  group by titulo
  having count(*) = 1
)
update public.notificaciones n
set comunicado_id = c.id
from comunicados_unicos c
where n.tipo = 'Comunicado'
  and n.mensaje = c.titulo
  and n.comunicado_id is null;

-- Quita avisos de comunicados inactivos y avisos antiguos que ya no apuntan
-- a una publicación activa. Las notificaciones de títulos duplicados se limpian
-- para evitar mostrar avisos cuyo comunicado de origen no puede distinguirse.
delete from public.notificaciones n
where n.tipo = 'Comunicado'
  and (
    (n.comunicado_id is not null and not exists (
      select 1 from public.comunicados c where c.id = n.comunicado_id and c.activo
    ))
    or (n.comunicado_id is null and not exists (
      select 1 from public.comunicados c where c.titulo = n.mensaje and c.activo
    ))
    or (n.comunicado_id is null and exists (
      select 1 from public.comunicados c where c.titulo = n.mensaje group by c.titulo having count(*) > 1
    ))
  );

create or replace function public.app_aviso_comunicado()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.notificaciones
    where comunicado_id = old.id;
    delete from public.notificaciones n
    where n.tipo = 'Comunicado' and n.mensaje = old.titulo and n.comunicado_id is null
      and not exists (select 1 from public.comunicados c where c.titulo = old.titulo and c.activo);
    return old;
  end if;

  if tg_op = 'UPDATE' and old.activo is distinct from new.activo and not new.activo then
    delete from public.notificaciones
    where comunicado_id = new.id;
    delete from public.notificaciones n
    where n.tipo = 'Comunicado' and n.mensaje = new.titulo and n.comunicado_id is null
      and not exists (select 1 from public.comunicados c where c.titulo = new.titulo and c.activo);
  elsif tg_op = 'INSERT' and new.activo then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por, comunicado_id)
    select u.id, 'Comunicado', 'Nuevo comunicado', new.titulo, auth.uid(), new.id
    from public.usuarios u where u.rol = 'Residente';
  elsif tg_op = 'UPDATE' and old.activo is distinct from new.activo and new.activo then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por, comunicado_id)
    select u.id, 'Comunicado', 'Comunicado publicado nuevamente', new.titulo, auth.uid(), new.id
    from public.usuarios u where u.rol = 'Residente';
  end if;
  return new;
end;
$$;

drop trigger if exists comunicados_avisar_residentes on public.comunicados;
create trigger comunicados_avisar_residentes after insert on public.comunicados
for each row execute function public.app_aviso_comunicado();

drop trigger if exists comunicados_avisar_republicacion on public.comunicados;
create trigger comunicados_avisar_republicacion after update of activo on public.comunicados
for each row execute function public.app_aviso_comunicado();

drop trigger if exists comunicados_limpiar_avisos_eliminacion on public.comunicados;
create trigger comunicados_limpiar_avisos_eliminacion after delete on public.comunicados
for each row execute function public.app_aviso_comunicado();

revoke all on function public.app_aviso_comunicado() from public, anon, authenticated;

commit;
