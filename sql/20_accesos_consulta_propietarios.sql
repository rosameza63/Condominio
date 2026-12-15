-- Accesos de consulta para propietarios seleccionados por administración.
-- Requiere 01_schema_adiciones.sql, 02_politicas_rls.sql, 07_gestion_pqrs.sql,
-- 11_novedades_porteria.sql y 19_nombres_novedades_guardia.sql.
-- Preparado para revisión; no aplicar sin confirmar el proyecto Supabase.

begin;

create table if not exists public.accesos_consulta_usuario (
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  consulta text not null check (consulta in ('solicitudes', 'novedades')),
  asignado_por uuid references public.usuarios(id) on delete set null,
  asignado_en timestamptz not null default now(),
  primary key (usuario_id, consulta)
);

alter table public.accesos_consulta_usuario enable row level security;
grant select, insert, delete on public.accesos_consulta_usuario to authenticated;
revoke all on public.accesos_consulta_usuario from anon;

drop policy if exists accesos_consulta_admin_all on public.accesos_consulta_usuario;
create policy accesos_consulta_admin_all on public.accesos_consulta_usuario
  for all to authenticated using (public.app_es_administrador())
  with check (public.app_es_administrador());
drop policy if exists accesos_consulta_ver_propio on public.accesos_consulta_usuario;
create policy accesos_consulta_ver_propio on public.accesos_consulta_usuario
  for select to authenticated using (usuario_id = (select auth.uid()));

create or replace function public.app_tiene_acceso_consulta(p_consulta text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.app_es_administrador() or exists (
    select 1 from public.accesos_consulta_usuario a
    where a.usuario_id = (select auth.uid()) and a.consulta = p_consulta
      and p_consulta = any (array['solicitudes', 'novedades']::text[])
  );
$$;
revoke all on function public.app_tiene_acceso_consulta(text) from public, anon;
grant execute on function public.app_tiene_acceso_consulta(text) to authenticated;

-- JSON mantiene la lectura compatible con las columnas actuales y futuras de PQRS.
create or replace function public.app_consulta_solicitudes_asignada()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(p) || jsonb_build_object(
    'nombre_residente', u.nombre_completo,
    'email_residente', u.email,
    'telefono_residente', u.telefono,
    'inmueble_identificador', i.identificador
  )
  from public.pqrs p
  left join public.usuarios u on u.id = p.usuario_id
  left join public.inmuebles i on i.id = p.inmueble_id
  where public.app_tiene_acceso_consulta('solicitudes')
  order by p.fecha_creacion desc nulls last;
$$;
revoke all on function public.app_consulta_solicitudes_asignada() from public, anon;
grant execute on function public.app_consulta_solicitudes_asignada() to authenticated;

create or replace function public.app_consulta_novedades_asignada()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(n) || jsonb_build_object(
    'nombre_registro', creador.nombre_completo,
    'nombre_atencion', atendio.nombre_completo
  )
  from public.novedades_porteria n
  left join public.usuarios creador on creador.id = n.creado_por_id
  left join public.usuarios atendio on atendio.id = n.atendida_por_id
  where public.app_tiene_acceso_consulta('novedades')
  order by n.creado_en desc;
$$;
revoke all on function public.app_consulta_novedades_asignada() from public, anon;
grant execute on function public.app_consulta_novedades_asignada() to authenticated;

commit;
