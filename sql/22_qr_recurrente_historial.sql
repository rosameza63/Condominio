-- Permite QR de visita única o recurrente, historial de cada movimiento,
-- extensión y revocación de autorizaciones recurrentes.
-- Requiere 01_schema_adiciones.sql, 02_politicas_rls.sql y 08_qr_visitantes_y_aviso_residente.sql.
-- Preparado para revisión; no aplicar a Supabase sin confirmar el proyecto correcto.

begin;

alter table public.registro_visitas
  add column if not exists tipo_autorizacion text not null default 'Unica'
    check (tipo_autorizacion in ('Unica', 'Recurrente')),
  add column if not exists revocada_en timestamptz,
  add column if not exists revocada_por uuid references public.usuarios(id) on delete set null;

create table if not exists public.registro_visitas_movimientos (
  id uuid primary key default gen_random_uuid(),
  visita_id uuid not null references public.registro_visitas(id) on delete cascade,
  accion text not null check (accion in ('Entrada', 'Salida')),
  fecha_hora timestamptz not null default now(),
  registrado_por_id uuid references public.usuarios(id) on delete set null
);
create index if not exists registro_visitas_movimientos_historial_idx
  on public.registro_visitas_movimientos (visita_id, fecha_hora desc);

alter table public.registro_visitas_movimientos enable row level security;
grant select on public.registro_visitas_movimientos to authenticated;
revoke all on public.registro_visitas_movimientos from anon;
drop policy if exists visita_movimientos_admin_leer on public.registro_visitas_movimientos;
create policy visita_movimientos_admin_leer on public.registro_visitas_movimientos
  for select to authenticated using (public.app_es_administrador());
drop policy if exists visita_movimientos_guardia_leer on public.registro_visitas_movimientos;
create policy visita_movimientos_guardia_leer on public.registro_visitas_movimientos
  for select to authenticated using (public.app_es_guardia());
drop policy if exists visita_movimientos_residente_leer on public.registro_visitas_movimientos;
create policy visita_movimientos_residente_leer on public.registro_visitas_movimientos
  for select to authenticated using (
    exists (select 1 from public.registro_visitas v
      where v.id = visita_id and v.autorizado_por = (select auth.uid()))
  );

-- Los movimientos previos a la migración se convierten en historial de una sola visita.
-- No se inventa el guarda que hizo esos movimientos; ese dato no existía antes.
insert into public.registro_visitas_movimientos (visita_id, accion, fecha_hora, registrado_por_id)
select v.id, 'Entrada', v.fecha_hora_ingreso, null::uuid
from public.registro_visitas v
where v.fecha_hora_ingreso is not null
  and not exists (select 1 from public.registro_visitas_movimientos m where m.visita_id=v.id and m.accion='Entrada');
insert into public.registro_visitas_movimientos (visita_id, accion, fecha_hora, registrado_por_id)
select v.id, 'Salida', v.fecha_hora_salida, null::uuid
from public.registro_visitas v
where v.fecha_hora_salida is not null
  and not exists (select 1 from public.registro_visitas_movimientos m where m.visita_id=v.id and m.accion='Salida');

create or replace function public.app_registrar_movimiento_visitante(p_codigo_qr_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.registro_visitas%rowtype;
  v_accion text;
  v_ahora timestamptz := now();
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar movimientos de visitantes.'; end if;
  select * into v from public.registro_visitas where codigo_qr_token=p_codigo_qr_token for update;
  if not found then raise exception 'El QR no corresponde a una autorización registrada.'; end if;

  if v.estado = 'Ingresó' then
    v_accion := 'Salida';
    update public.registro_visitas set estado='Salió', fecha_hora_salida=v_ahora where id=v.id;
  else
    if v.revocada_en is not null then raise exception 'Esta autorización fue revocada.'; end if;
    if v.vence_qr_en is not null and v.vence_qr_en <= v_ahora then raise exception 'Esta autorización venció.'; end if;
    if v.estado = 'Pendiente' or (v.tipo_autorizacion='Recurrente' and v.estado='Salió') then
      v_accion := 'Entrada';
      update public.registro_visitas set estado='Ingresó', fecha_hora_ingreso=v_ahora, fecha_hora_salida=null where id=v.id;
    else
      raise exception 'Este QR de visita única ya completó su entrada y salida.';
    end if;
  end if;

  insert into public.registro_visitas_movimientos (visita_id, accion, fecha_hora, registrado_por_id)
  values (v.id, v_accion, v_ahora, (select auth.uid()));
  if v.autorizado_por is not null then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (v.autorizado_por, 'Movimiento de visitante',
      case when v_accion='Entrada' then 'Tu visitante ingresó' else 'Tu visitante salió' end,
      v.nombre_visitante || case when v_accion='Entrada' then ' ingresó a ' else ' salió de ' end ||
        coalesce((select i.identificador from public.inmuebles i where i.id=v.inmueble_id), 'tu inmueble') || '.',
      (select auth.uid()));
  end if;
  return jsonb_build_object('id',v.id,'accion',v_accion,'estado',case when v_accion='Entrada' then 'Ingresó' else 'Salió' end,
    'nombre_visitante',v.nombre_visitante,'fecha_hora',v_ahora);
end;
$$;
revoke all on function public.app_registrar_movimiento_visitante(text) from public, anon;
grant execute on function public.app_registrar_movimiento_visitante(text) to authenticated;

-- SQL08 avisaba solo la primera entrada; el RPC anterior notifica cada movimiento.
drop trigger if exists registro_visitas_notificar_residente on public.registro_visitas;

create or replace function public.app_gestionar_autorizacion_visitante(
  p_visita_id uuid, p_accion text, p_nueva_expiracion timestamptz default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.registro_visitas%rowtype;
begin
  select * into v from public.registro_visitas where id=p_visita_id for update;
  if not found or v.autorizado_por is distinct from (select auth.uid()) then raise exception 'No tienes permiso para gestionar esta autorización.'; end if;
  if v.tipo_autorizacion <> 'Recurrente' then raise exception 'Solo las autorizaciones recurrentes se pueden extender o revocar.'; end if;
  if p_accion='Extender' then
    if v.revocada_en is not null then raise exception 'Una autorización revocada no se puede extender.'; end if;
    if p_nueva_expiracion is null or p_nueva_expiracion <= now() then raise exception 'Selecciona una nueva fecha futura.'; end if;
    if v.vence_qr_en is not null and p_nueva_expiracion <= v.vence_qr_en then raise exception 'La nueva fecha debe ser posterior a la vigencia actual.'; end if;
    update public.registro_visitas set vence_qr_en=p_nueva_expiracion where id=p_visita_id;
  elsif p_accion='Revocar' then
    if v.revocada_en is not null then raise exception 'Esta autorización ya fue revocada.'; end if;
    update public.registro_visitas set revocada_en=now(), revocada_por=(select auth.uid()) where id=p_visita_id;
  else
    raise exception 'La acción solicitada no es válida.';
  end if;
end;
$$;
revoke all on function public.app_gestionar_autorizacion_visitante(uuid,text,timestamptz) from public, anon;
grant execute on function public.app_gestionar_autorizacion_visitante(uuid,text,timestamptz) to authenticated;

commit;
