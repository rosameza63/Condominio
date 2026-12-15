-- Registro de visitantes no anunciados, taxis y domicilios con aprobación del residente.
-- Requiere 01_schema_adiciones.sql, 02_politicas_rls.sql y 08_qr_visitantes_y_aviso_residente.sql.
-- Preparado para revisión; no aplicar a Supabase sin confirmar el proyecto correcto.

begin;

create table if not exists public.accesos_imprevistos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('Visita', 'Taxi', 'Domicilio')),
  modo_llegada text not null check (modo_llegada in ('Vehículo', 'A pie')),
  inmueble_id uuid not null references public.inmuebles(id) on delete restrict,
  residente_id uuid not null references public.usuarios(id) on delete restrict,
  residente_nombre text not null,
  nombre_persona text,
  documento_persona text,
  placa text,
  requiere_ingreso boolean not null default true,
  autorizacion_estado text not null default 'Pendiente'
    check (autorizacion_estado in ('Pendiente', 'Autorizado', 'Rechazado')),
  llegada_en timestamptz not null default now(),
  entrada_en timestamptz,
  salida_en timestamptz,
  registrado_por_id uuid not null references public.usuarios(id) on delete restrict,
  respondido_por_id uuid references public.usuarios(id) on delete set null,
  respondido_en timestamptz
);

create index if not exists accesos_imprevistos_residente_fecha_idx
  on public.accesos_imprevistos (residente_id, llegada_en desc);
create index if not exists accesos_imprevistos_estado_fecha_idx
  on public.accesos_imprevistos (autorizacion_estado, llegada_en desc);

alter table public.accesos_imprevistos enable row level security;
grant select on public.accesos_imprevistos to authenticated;
revoke all on public.accesos_imprevistos from anon;

drop policy if exists accesos_imprevistos_admin_leer on public.accesos_imprevistos;
create policy accesos_imprevistos_admin_leer on public.accesos_imprevistos
  for select to authenticated using (public.app_es_administrador());
drop policy if exists accesos_imprevistos_guardia_leer on public.accesos_imprevistos;
create policy accesos_imprevistos_guardia_leer on public.accesos_imprevistos
  for select to authenticated using (public.app_es_guardia());
drop policy if exists accesos_imprevistos_residente_leer on public.accesos_imprevistos;
create policy accesos_imprevistos_residente_leer on public.accesos_imprevistos
  for select to authenticated using (residente_id = (select auth.uid()));

create or replace function public.app_residentes_unidad_guardia(p_inmueble_id uuid)
returns table (residente_id uuid, nombre_completo text)
language sql stable security definer set search_path = '' as $$
  select distinct u.id, u.nombre_completo
  from public.usuarios u
  where public.app_es_guardia() and u.rol = 'Residente'
    and (
      exists (select 1 from public.inmueble_usuarios iu where iu.usuario_id = u.id and iu.inmueble_id = p_inmueble_id)
      or u.inmueble_id = p_inmueble_id
    )
  order by u.nombre_completo;
$$;
revoke all on function public.app_residentes_unidad_guardia(uuid) from public, anon;
grant execute on function public.app_residentes_unidad_guardia(uuid) to authenticated;

create or replace function public.app_guardia_crear_acceso_imprevisto(
  p_tipo text,
  p_modo_llegada text,
  p_inmueble_id uuid,
  p_residente_id uuid,
  p_nombre_persona text default null,
  p_documento_persona text default null,
  p_placa text default null,
  p_requiere_ingreso boolean default true
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_estado text;
  v_id uuid;
  v_unidad text;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar este acceso.'; end if;
  if p_tipo not in ('Visita', 'Taxi', 'Domicilio') then raise exception 'El tipo de acceso no es válido.'; end if;
  if p_modo_llegada not in ('Vehículo', 'A pie') then raise exception 'Indica si llega en vehículo o a pie.'; end if;
  if not exists (
    select 1 from public.usuarios u where u.id = p_residente_id and u.rol = 'Residente'
      and (exists (select 1 from public.inmueble_usuarios iu where iu.usuario_id=u.id and iu.inmueble_id=p_inmueble_id)
        or u.inmueble_id=p_inmueble_id)
  ) then raise exception 'El residente no está asociado a ese inmueble.'; end if;
  if p_tipo = 'Visita' and (nullif(btrim(p_nombre_persona), '') is null or nullif(btrim(p_documento_persona), '') is null) then
    raise exception 'Para una visita registra nombre y documento.';
  end if;
  if p_tipo = 'Taxi' and (p_modo_llegada <> 'Vehículo' or nullif(btrim(p_placa), '') is null) then
    raise exception 'Para un taxi registra la placa del vehículo.';
  end if;
  if p_tipo = 'Domicilio' and p_modo_llegada = 'Vehículo' and nullif(btrim(p_placa), '') is null then
    raise exception 'Registra la placa del vehículo del domicilio.';
  end if;
  if p_tipo = 'Domicilio' and p_modo_llegada = 'A pie'
     and (nullif(btrim(p_nombre_persona), '') is null or nullif(btrim(p_documento_persona), '') is null) then
    raise exception 'Si el domiciliario llega a pie, registra nombre y cédula.';
  end if;

  v_estado := case when p_tipo = 'Taxi' and not p_requiere_ingreso then 'Autorizado' else 'Pendiente' end;
  insert into public.accesos_imprevistos (
    tipo, modo_llegada, inmueble_id, residente_id, residente_nombre, nombre_persona, documento_persona, placa,
    requiere_ingreso, autorizacion_estado, registrado_por_id
  ) values (
    p_tipo, p_modo_llegada, p_inmueble_id, p_residente_id,
    (select u.nombre_completo from public.usuarios u where u.id=p_residente_id), nullif(btrim(p_nombre_persona), ''),
    nullif(btrim(p_documento_persona), ''), upper(nullif(btrim(p_placa), '')),
    coalesce(p_requiere_ingreso, true), v_estado, (select auth.uid())
  ) returning id into v_id;

  select i.identificador into v_unidad from public.inmuebles i where i.id=p_inmueble_id;
  if v_estado = 'Pendiente' then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (p_residente_id, 'Autorización de acceso', 'Hay una persona esperando autorización',
      p_tipo || case when p_tipo='Taxi' then ' · placa ' || upper(coalesce(p_placa,''))
        when p_tipo='Domicilio' and p_modo_llegada='Vehículo' then ' · placa ' || upper(coalesce(p_placa,''))
        else ' · ' || coalesce(nullif(btrim(p_nombre_persona), ''), 'Persona') end ||
      ' solicita ingresar a ' || coalesce(v_unidad, 'tu inmueble') || '.', (select auth.uid()));
  elsif p_tipo = 'Taxi' then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (p_residente_id, 'Taxi en portería', 'Llegó un taxi a portería',
      'Taxi con placa ' || upper(coalesce(p_placa, '')) || ' para ' || coalesce(v_unidad, 'tu inmueble') || '.', (select auth.uid()));
  end if;
  return v_id;
end;
$$;
revoke all on function public.app_guardia_crear_acceso_imprevisto(text,text,uuid,uuid,text,text,text,boolean) from public, anon;
grant execute on function public.app_guardia_crear_acceso_imprevisto(text,text,uuid,uuid,text,text,text,boolean) to authenticated;

create or replace function public.app_responder_acceso_imprevisto(p_acceso_id uuid, p_autorizar boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_acceso public.accesos_imprevistos%rowtype; v_estado text;
begin
  select * into v_acceso from public.accesos_imprevistos where id=p_acceso_id for update;
  if not found or v_acceso.residente_id <> (select auth.uid()) then raise exception 'No tienes permiso para responder esta solicitud.'; end if;
  if v_acceso.autorizacion_estado <> 'Pendiente' then raise exception 'Esta solicitud ya fue respondida.'; end if;
  v_estado := case when p_autorizar then 'Autorizado' else 'Rechazado' end;
  update public.accesos_imprevistos set autorizacion_estado=v_estado,
    respondido_por_id=(select auth.uid()), respondido_en=now() where id=p_acceso_id;
  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  select u.id, 'Respuesta de acceso', 'El residente respondió una solicitud de acceso',
    'La solicitud para ' || coalesce(v_acceso.nombre_persona, v_acceso.placa, lower(v_acceso.tipo)) ||
    ' fue ' || lower(v_estado) || '.', (select auth.uid())
  from public.usuarios u where u.rol='Guardia';
end;
$$;
revoke all on function public.app_responder_acceso_imprevisto(uuid,boolean) from public, anon;
grant execute on function public.app_responder_acceso_imprevisto(uuid,boolean) to authenticated;

create or replace function public.app_guardia_registrar_movimiento_acceso(p_acceso_id uuid, p_entrada boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_acceso public.accesos_imprevistos%rowtype;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar movimientos.'; end if;
  select * into v_acceso from public.accesos_imprevistos where id=p_acceso_id for update;
  if not found then raise exception 'No se encontró el registro de acceso.'; end if;
  if v_acceso.autorizacion_estado <> 'Autorizado' then raise exception 'El residente aún no autorizó este ingreso.'; end if;
  if p_entrada then
    if v_acceso.entrada_en is not null or v_acceso.salida_en is not null then raise exception 'La entrada ya fue registrada.'; end if;
    update public.accesos_imprevistos set entrada_en=now() where id=p_acceso_id;
  else
    if v_acceso.entrada_en is null or v_acceso.salida_en is not null then raise exception 'No se puede registrar la salida en este estado.'; end if;
    update public.accesos_imprevistos set salida_en=now() where id=p_acceso_id;
  end if;
  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  values (v_acceso.residente_id, 'Movimiento de acceso',
    case when p_entrada and v_acceso.tipo='Taxi' and not v_acceso.requiere_ingreso then 'Llegada registrada'
      when p_entrada then 'Ingreso registrado' else 'Salida registrada' end,
    coalesce(v_acceso.nombre_persona, v_acceso.placa, lower(v_acceso.tipo)) ||
    case when p_entrada and v_acceso.tipo='Taxi' and not v_acceso.requiere_ingreso then ' llegó a portería.'
      when p_entrada then ' ingresó al conjunto.' else ' salió del conjunto.' end,
    (select auth.uid()));
end;
$$;
revoke all on function public.app_guardia_registrar_movimiento_acceso(uuid,boolean) from public, anon;
grant execute on function public.app_guardia_registrar_movimiento_acceso(uuid,boolean) to authenticated;

commit;
