-- Inventario independiente de cupos para visitantes y asignación al registrar
-- entradas/salidas desde el QR o desde una visita imprevista en vehículo.
-- Requiere 01, 02, 08, 21 y 22. Preparado para revisión: no aplicar remotamente
-- sin confirmar el proyecto Supabase de Condominio y autorización explícita.

begin;

create table if not exists public.parqueaderos_visitantes (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  ubicacion text,
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);

alter table public.registro_visitas
  add column if not exists placa_vehiculo text;

alter table public.registro_visitas_movimientos
  add column if not exists placa_vehiculo text,
  add column if not exists parqueadero_visitante_id uuid references public.parqueaderos_visitantes(id) on delete set null;

create table if not exists public.asignaciones_parqueaderos_visitantes (
  id uuid primary key default gen_random_uuid(),
  parqueadero_id uuid not null references public.parqueaderos_visitantes(id) on delete restrict,
  visita_id uuid references public.registro_visitas(id) on delete cascade,
  acceso_imprevisto_id uuid references public.accesos_imprevistos(id) on delete cascade,
  placa_vehiculo text not null,
  nombre_visitante text not null,
  inmueble_id uuid not null references public.inmuebles(id) on delete restrict,
  asignado_en timestamptz not null default now(),
  asignado_por uuid references public.usuarios(id) on delete set null,
  liberado_en timestamptz,
  liberado_por uuid references public.usuarios(id) on delete set null,
  constraint asignacion_parqueadero_una_visita check (num_nonnulls(visita_id, acceso_imprevisto_id) = 1)
);
create unique index if not exists asignacion_parqueadero_visitante_ocupacion_unica
  on public.asignaciones_parqueaderos_visitantes(parqueadero_id) where liberado_en is null;
create unique index if not exists asignacion_parqueadero_visita_activa_unica
  on public.asignaciones_parqueaderos_visitantes(visita_id) where visita_id is not null and liberado_en is null;
create unique index if not exists asignacion_parqueadero_acceso_activo_unico
  on public.asignaciones_parqueaderos_visitantes(acceso_imprevisto_id) where acceso_imprevisto_id is not null and liberado_en is null;
create index if not exists asignacion_parqueadero_historial_idx
  on public.asignaciones_parqueaderos_visitantes(parqueadero_id, asignado_en desc);

alter table public.parqueaderos_visitantes enable row level security;
alter table public.asignaciones_parqueaderos_visitantes enable row level security;
grant select, insert, update, delete on public.parqueaderos_visitantes to authenticated;
grant select on public.asignaciones_parqueaderos_visitantes to authenticated;
revoke all on public.parqueaderos_visitantes, public.asignaciones_parqueaderos_visitantes from anon;
revoke insert, update, delete on public.asignaciones_parqueaderos_visitantes from authenticated;

drop policy if exists parqueaderos_visitantes_admin on public.parqueaderos_visitantes;
create policy parqueaderos_visitantes_admin on public.parqueaderos_visitantes
  for all to authenticated using (public.app_es_administrador()) with check (public.app_es_administrador());
drop policy if exists parqueaderos_visitantes_guardia_leer on public.parqueaderos_visitantes;
create policy parqueaderos_visitantes_guardia_leer on public.parqueaderos_visitantes
  for select to authenticated using (public.app_es_guardia());
drop policy if exists parqueaderos_visitantes_residente_leer on public.parqueaderos_visitantes;
create policy parqueaderos_visitantes_residente_leer on public.parqueaderos_visitantes
  for select to authenticated using (public.app_es_residente());

drop policy if exists asignaciones_parqueaderos_visitantes_operacion_leer on public.asignaciones_parqueaderos_visitantes;
create policy asignaciones_parqueaderos_visitantes_operacion_leer on public.asignaciones_parqueaderos_visitantes
  for select to authenticated using (public.app_es_guardia() or public.app_es_administrador());
drop policy if exists asignaciones_parqueaderos_visitantes_residente_leer on public.asignaciones_parqueaderos_visitantes;
create policy asignaciones_parqueaderos_visitantes_residente_leer on public.asignaciones_parqueaderos_visitantes
  for select to authenticated using (
    exists (select 1 from public.registro_visitas v where v.id=visita_id and v.autorizado_por=(select auth.uid()))
    or exists (select 1 from public.accesos_imprevistos a where a.id=acceso_imprevisto_id and a.residente_id=(select auth.uid()))
  );

drop function if exists public.app_registrar_movimiento_visitante(text);
create function public.app_registrar_movimiento_visitante(
  p_codigo_qr_token text,
  p_placa_vehiculo text default null,
  p_parqueadero_visitante_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.registro_visitas%rowtype;
  v_accion text;
  v_ahora timestamptz := now();
  v_placa text;
  v_cupo uuid;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar movimientos de visitantes.'; end if;
  select * into v from public.registro_visitas where codigo_qr_token=p_codigo_qr_token for update;
  if not found then raise exception 'El QR no corresponde a una autorización registrada.'; end if;
  if v.estado = 'Ingresó' then
    if p_parqueadero_visitante_id is not null then raise exception 'Selecciona parqueadero solo al registrar una entrada.'; end if;
    v_accion := 'Salida';
    select parqueadero_id into v_cupo from public.asignaciones_parqueaderos_visitantes
      where visita_id=v.id and liberado_en is null for update;
    update public.registro_visitas set estado='Salió', fecha_hora_salida=v_ahora where id=v.id;
    update public.asignaciones_parqueaderos_visitantes set liberado_en=v_ahora, liberado_por=(select auth.uid())
      where visita_id=v.id and liberado_en is null;
  else
    if v.revocada_en is not null then raise exception 'Esta autorización fue revocada.'; end if;
    if v.vence_qr_en is not null and v.vence_qr_en <= v_ahora then raise exception 'Esta autorización venció.'; end if;
    if v.estado = 'Pendiente' or (v.tipo_autorizacion='Recurrente' and v.estado='Salió') then
      v_accion := 'Entrada';
      v_placa := upper(nullif(btrim(coalesce(p_placa_vehiculo, v.placa_vehiculo)), ''));
      if p_parqueadero_visitante_id is not null then
        if v_placa is null then raise exception 'Registra la placa para asignar un parqueadero.'; end if;
        perform 1 from public.parqueaderos_visitantes where id=p_parqueadero_visitante_id and activo for update;
        if not found then raise exception 'El parqueadero no existe o está inactivo.'; end if;
        if exists (select 1 from public.asignaciones_parqueaderos_visitantes where parqueadero_id=p_parqueadero_visitante_id and liberado_en is null) then
          raise exception 'Ese parqueadero ya está ocupado. Actualiza la disponibilidad.';
        end if;
        insert into public.asignaciones_parqueaderos_visitantes(parqueadero_id, visita_id, placa_vehiculo, nombre_visitante, inmueble_id, asignado_por)
        values (p_parqueadero_visitante_id, v.id, v_placa, v.nombre_visitante, v.inmueble_id, (select auth.uid()));
      end if;
      update public.registro_visitas set estado='Ingresó', fecha_hora_ingreso=v_ahora, fecha_hora_salida=null,
        placa_vehiculo=coalesce(v_placa, placa_vehiculo) where id=v.id;
    else
      raise exception 'Este QR de visita única ya completó su entrada y salida.';
    end if;
  end if;
  insert into public.registro_visitas_movimientos (visita_id, accion, fecha_hora, registrado_por_id, placa_vehiculo, parqueadero_visitante_id)
  values (v.id, v_accion, v_ahora, (select auth.uid()), coalesce(v_placa, v.placa_vehiculo), coalesce(p_parqueadero_visitante_id, v_cupo));
  if v.autorizado_por is not null then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (v.autorizado_por, 'Movimiento de visitante',
      case when v_accion='Entrada' then 'Tu visitante ingresó' else 'Tu visitante salió' end,
      v.nombre_visitante || case when v_accion='Entrada' then ' ingresó a ' else ' salió de ' end ||
        coalesce((select i.identificador from public.inmuebles i where i.id=v.inmueble_id), 'tu inmueble') ||
        case when v_accion='Entrada' and v_placa is not null then ' · Placa ' || v_placa else '' end ||
        case when v_accion='Entrada' and p_parqueadero_visitante_id is not null then ' · Parqueadero visitante asignado.' else '.' end,
      (select auth.uid()));
  end if;
  return jsonb_build_object('id',v.id,'accion',v_accion,'estado',case when v_accion='Entrada' then 'Ingresó' else 'Salió' end,
    'nombre_visitante',v.nombre_visitante,'placa_vehiculo',coalesce(v_placa,v.placa_vehiculo),'parqueadero_visitante_id',coalesce(p_parqueadero_visitante_id,v_cupo),'fecha_hora',v_ahora);
end;
$$;
revoke all on function public.app_registrar_movimiento_visitante(text,text,uuid) from public, anon;
grant execute on function public.app_registrar_movimiento_visitante(text,text,uuid) to authenticated;

drop function if exists public.app_guardia_registrar_movimiento_acceso(uuid,boolean);
create function public.app_guardia_registrar_movimiento_acceso(
  p_acceso_id uuid, p_entrada boolean, p_parqueadero_visitante_id uuid default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_acceso public.accesos_imprevistos%rowtype; v_ahora timestamptz := now();
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar movimientos.'; end if;
  select * into v_acceso from public.accesos_imprevistos where id=p_acceso_id for update;
  if not found then raise exception 'No se encontró el registro de acceso.'; end if;
  if v_acceso.autorizacion_estado <> 'Autorizado' then raise exception 'El residente aún no autorizó este ingreso.'; end if;
  if p_entrada then
    if v_acceso.entrada_en is not null or v_acceso.salida_en is not null then raise exception 'La entrada ya fue registrada.'; end if;
    if p_parqueadero_visitante_id is not null then
      if v_acceso.tipo <> 'Visita' or v_acceso.modo_llegada <> 'Vehículo' then raise exception 'Solo una visita en vehículo puede ocupar parqueadero de visitantes.'; end if;
      perform 1 from public.parqueaderos_visitantes where id=p_parqueadero_visitante_id and activo for update;
      if not found then raise exception 'El parqueadero no existe o está inactivo.'; end if;
      if exists (select 1 from public.asignaciones_parqueaderos_visitantes where parqueadero_id=p_parqueadero_visitante_id and liberado_en is null) then raise exception 'Ese parqueadero ya está ocupado. Actualiza la disponibilidad.'; end if;
      insert into public.asignaciones_parqueaderos_visitantes(parqueadero_id, acceso_imprevisto_id, placa_vehiculo, nombre_visitante, inmueble_id, asignado_por)
        values (p_parqueadero_visitante_id, p_acceso_id, upper(v_acceso.placa), coalesce(v_acceso.nombre_persona, 'Visita imprevista'), v_acceso.inmueble_id, (select auth.uid()));
    end if;
    update public.accesos_imprevistos set entrada_en=v_ahora where id=p_acceso_id;
  else
    if p_parqueadero_visitante_id is not null then raise exception 'Selecciona parqueadero solo al registrar una entrada.'; end if;
    if v_acceso.entrada_en is null or v_acceso.salida_en is not null then raise exception 'No se puede registrar la salida en este estado.'; end if;
    update public.accesos_imprevistos set salida_en=v_ahora where id=p_acceso_id;
    update public.asignaciones_parqueaderos_visitantes set liberado_en=v_ahora, liberado_por=(select auth.uid())
      where acceso_imprevisto_id=p_acceso_id and liberado_en is null;
  end if;
  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  values (v_acceso.residente_id, 'Movimiento de acceso',
    case when p_entrada and v_acceso.tipo='Taxi' and not v_acceso.requiere_ingreso then 'Llegada registrada' when p_entrada then 'Ingreso registrado' else 'Salida registrada' end,
    coalesce(v_acceso.nombre_persona, v_acceso.placa, lower(v_acceso.tipo)) ||
    case when p_entrada and v_acceso.tipo='Taxi' and not v_acceso.requiere_ingreso then ' llegó a portería.' when p_entrada then ' ingresó al conjunto.' else ' salió del conjunto.' end ||
    case when p_entrada and p_parqueadero_visitante_id is not null then ' Se asignó un parqueadero para visitantes.' else '' end,
    (select auth.uid()));
end;
$$;
revoke all on function public.app_guardia_registrar_movimiento_acceso(uuid,boolean,uuid) from public, anon;
grant execute on function public.app_guardia_registrar_movimiento_acceso(uuid,boolean,uuid) to authenticated;

-- Una visita imprevista en automóvil debe tener placa desde el registro inicial.
create or replace function public.app_validar_placa_visita_en_vehiculo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.tipo='Visita' and new.modo_llegada='Vehículo' and nullif(btrim(new.placa), '') is null then
    raise exception 'Registra la placa del vehículo para una visita que llega en automóvil.';
  end if;
  return new;
end;
$$;
drop trigger if exists accesos_imprevistos_placa_visita_vehiculo on public.accesos_imprevistos;
create trigger accesos_imprevistos_placa_visita_vehiculo
  before insert or update of tipo, modo_llegada, placa on public.accesos_imprevistos
  for each row execute function public.app_validar_placa_visita_en_vehiculo();

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='parqueaderos_visitantes') then
    alter publication supabase_realtime add table public.parqueaderos_visitantes;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='asignaciones_parqueaderos_visitantes') then
    alter publication supabase_realtime add table public.asignaciones_parqueaderos_visitantes;
  end if;
end $$;

commit;
