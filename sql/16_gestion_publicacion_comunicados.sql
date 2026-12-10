-- Activar/desactivar y eliminar comunicados desde la app.
-- Requiere 02_politicas_rls.sql y 15_avisos_interacciones_roles.sql.
-- Ejecutar solo en el proyecto Supabase de Condominio.

begin;

alter table public.comunicados
  add column if not exists activo boolean not null default true;

drop policy if exists comunicados_leer on public.comunicados;
create policy comunicados_leer on public.comunicados
  for select to authenticated
  using (public.app_es_administrador() or activo = true);

drop policy if exists comunicados_admin_gestion on public.comunicados;
create policy comunicados_admin_gestion on public.comunicados
  for all to authenticated
  using (public.app_es_administrador())
  with check (public.app_es_administrador());

grant select, insert, update, delete on public.comunicados to authenticated;
revoke all on public.comunicados from anon;

create or replace function public.app_aviso_comunicado()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.activo then
    perform public.app_crear_aviso_roles(array['Residente'], 'Comunicado', 'Nuevo comunicado', new.titulo, auth.uid());
  elsif tg_op = 'UPDATE' and old.activo is distinct from new.activo and new.activo then
    perform public.app_crear_aviso_roles(array['Residente'], 'Comunicado', 'Comunicado publicado nuevamente', new.titulo, auth.uid());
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

commit;
