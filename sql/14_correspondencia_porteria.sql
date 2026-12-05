-- Correspondencia de portería: recepción, aviso al residente e historial.
-- Requiere 01_schema_adiciones.sql y 02_politicas_rls.sql.
-- Revisar el proyecto Supabase correcto antes de ejecutar. No elimina tablas.

begin;

create table if not exists public.correspondencia_porteria_tipos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  activo boolean not null default true,
  creado_por uuid references public.usuarios(id) on delete set null,
  creado_en timestamptz not null default now()
);

insert into public.correspondencia_porteria_tipos (nombre) values
  ('Paquete'),
  ('Recibo de servicios públicos'),
  ('Papelería / documentos'),
  ('Correspondencia'),
  ('Otro')
on conflict (nombre) do nothing;

create table if not exists public.correspondencia_porteria (
  id uuid primary key default gen_random_uuid(),
  inmueble_id uuid not null references public.inmuebles(id) on delete restrict,
  inmueble_nombre text not null,
  residente_id uuid not null references public.usuarios(id) on delete restrict,
  residente_nombre text not null,
  tipo_id uuid not null references public.correspondencia_porteria_tipos(id) on delete restrict,
  tipo_nombre text not null,
  remitente text not null,
  referencia text,
  detalle text,
  estado text not null default 'Pendiente' check (estado in ('Pendiente', 'Entregado')),
  recibido_en timestamptz not null default now(),
  recibido_por_id uuid references public.usuarios(id) on delete set null,
  entregado_en timestamptz,
  entregado_por_id uuid references public.usuarios(id) on delete set null
);

create index if not exists correspondencia_porteria_historial_idx
  on public.correspondencia_porteria (recibido_en desc);
create index if not exists correspondencia_porteria_residente_idx
  on public.correspondencia_porteria (residente_id, recibido_en desc);
create index if not exists correspondencia_porteria_inmueble_idx
  on public.correspondencia_porteria (inmueble_id, recibido_en desc);

alter table public.correspondencia_porteria_tipos enable row level security;
alter table public.correspondencia_porteria enable row level security;

drop policy if exists correspondencia_porteria_tipos_admin on public.correspondencia_porteria_tipos;
create policy correspondencia_porteria_tipos_admin on public.correspondencia_porteria_tipos
  for all to authenticated using (public.app_es_administrador())
  with check (public.app_es_administrador());
drop policy if exists correspondencia_porteria_tipos_consulta on public.correspondencia_porteria_tipos;
create policy correspondencia_porteria_tipos_consulta on public.correspondencia_porteria_tipos
  for select to authenticated using (activo or public.app_es_administrador());

drop policy if exists correspondencia_porteria_admin on public.correspondencia_porteria;
create policy correspondencia_porteria_admin on public.correspondencia_porteria
  for select to authenticated using (public.app_es_administrador());
drop policy if exists correspondencia_porteria_guardia_leer on public.correspondencia_porteria;
create policy correspondencia_porteria_guardia_leer on public.correspondencia_porteria
  for select to authenticated using (public.app_es_guardia());
drop policy if exists correspondencia_porteria_residente_leer on public.correspondencia_porteria;
create policy correspondencia_porteria_residente_leer on public.correspondencia_porteria
  for select to authenticated using (residente_id = (select auth.uid()));

grant select, insert, update, delete on public.correspondencia_porteria_tipos to authenticated;
grant select on public.correspondencia_porteria to authenticated;
revoke all on public.correspondencia_porteria_tipos from anon;
revoke all on public.correspondencia_porteria from anon;

create or replace function public.app_residentes_correspondencia(p_inmueble_id uuid)
returns table (usuario_id uuid, nombre_completo text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.app_es_guardia() or public.app_es_administrador()) then
    raise exception 'No tienes permiso para consultar residentes de correspondencia.';
  end if;
  if not exists (select 1 from public.inmuebles i where i.id = p_inmueble_id) then
    raise exception 'El inmueble seleccionado no existe.';
  end if;
  return query
    select distinct u.id, u.nombre_completo
    from public.usuarios u
    where u.rol = 'Residente'
      and (exists (
        select 1 from public.inmueble_usuarios iu
        where iu.usuario_id = u.id and iu.inmueble_id = p_inmueble_id
      ) or u.inmueble_id = p_inmueble_id)
    order by u.nombre_completo;
end;
$$;

create or replace function public.app_registrar_correspondencia(
  p_inmueble_id uuid,
  p_residente_id uuid,
  p_tipo_id uuid,
  p_remitente text,
  p_referencia text default null,
  p_detalle text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_residente text;
  v_inmueble text;
  v_tipo text;
begin
  if not public.app_es_guardia() then
    raise exception 'Solo portería puede registrar correspondencia.';
  end if;
  if nullif(trim(p_remitente), '') is null then
    raise exception 'Indica quién envía la correspondencia.';
  end if;
  select u.nombre_completo into v_residente
  from public.usuarios u
  where u.id = p_residente_id and u.rol = 'Residente'
    and (exists (
      select 1 from public.inmueble_usuarios iu
      where iu.usuario_id = u.id and iu.inmueble_id = p_inmueble_id
    ) or u.inmueble_id = p_inmueble_id);
  if v_residente is null then raise exception 'El residente no está asociado al inmueble seleccionado.'; end if;
  select i.identificador into v_inmueble from public.inmuebles i where i.id = p_inmueble_id;
  select t.nombre into v_tipo from public.correspondencia_porteria_tipos t where t.id = p_tipo_id and t.activo;
  if v_inmueble is null then raise exception 'El inmueble seleccionado no existe.'; end if;
  if v_tipo is null then raise exception 'El tipo de correspondencia no está activo.'; end if;

  insert into public.correspondencia_porteria (
    inmueble_id, inmueble_nombre, residente_id, residente_nombre,
    tipo_id, tipo_nombre, remitente, referencia, detalle, recibido_por_id
  ) values (
    p_inmueble_id, v_inmueble, p_residente_id, v_residente,
    p_tipo_id, v_tipo, trim(p_remitente), nullif(trim(p_referencia), ''), nullif(trim(p_detalle), ''), auth.uid()
  ) returning id into v_id;

  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  values (
    p_residente_id,
    'Correspondencia',
    'Tienes correspondencia en portería',
    v_tipo || ' de ' || trim(p_remitente) || ' recibido para ' || v_inmueble || '. Acércate a portería para reclamarlo.',
    auth.uid()
  );
  return v_id;
end;
$$;

create or replace function public.app_entregar_correspondencia(p_correspondencia_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.correspondencia_porteria%rowtype;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar la entrega.'; end if;
  update public.correspondencia_porteria
    set estado = 'Entregado', entregado_en = now(), entregado_por_id = auth.uid()
    where id = p_correspondencia_id and estado = 'Pendiente'
    returning * into v_row;
  if not found then raise exception 'No se encontró un registro pendiente para entregar.'; end if;
  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  values (
    v_row.residente_id,
    'Correspondencia',
    'Correspondencia entregada',
    'Portería registró la entrega de ' || v_row.tipo_nombre || ' para ' || v_row.inmueble_nombre || '.',
    auth.uid()
  );
end;
$$;

revoke all on function public.app_residentes_correspondencia(uuid) from public, anon;
revoke all on function public.app_registrar_correspondencia(uuid, uuid, uuid, text, text, text) from public, anon;
revoke all on function public.app_entregar_correspondencia(uuid) from public, anon;
grant execute on function public.app_residentes_correspondencia(uuid) to authenticated;
grant execute on function public.app_registrar_correspondencia(uuid, uuid, uuid, text, text, text) to authenticated;
grant execute on function public.app_entregar_correspondencia(uuid) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'correspondencia_porteria'
  ) then alter publication supabase_realtime add table public.correspondencia_porteria; end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'correspondencia_porteria_tipos'
  ) then alter publication supabase_realtime add table public.correspondencia_porteria_tipos; end if;
end $$;

commit;
