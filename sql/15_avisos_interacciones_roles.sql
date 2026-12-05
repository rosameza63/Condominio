-- Avisos persistentes para los principales intercambios entre roles.
-- Requiere 01, 02, 06, 07, 11 y 13; ejecutar después de verificar esos cambios.

begin;

create or replace function public.app_crear_aviso_roles(
  p_roles text[], p_tipo text, p_titulo text, p_mensaje text, p_creada_por uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
  select u.id, p_tipo, p_titulo, p_mensaje, p_creada_por
  from public.usuarios u
  where u.rol = any(p_roles);
$$;

create or replace function public.app_aviso_pqrs()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.app_crear_aviso_roles(array['Administrador'], 'Solicitud de residente', 'Nueva solicitud de residente',
      coalesce(nullif(new.asunto, ''), new.tipo_pqr, 'Solicitud') || ' requiere revisión de administración.', new.usuario_id);
  elsif old.estado is distinct from new.estado or old.respuesta_administracion is distinct from new.respuesta_administracion then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (new.usuario_id, 'Respuesta de administración', 'Tu solicitud fue actualizada',
      coalesce(nullif(new.asunto, ''), new.tipo_pqr, 'Tu solicitud') || ' · Estado: ' || coalesce(new.estado, 'Actualizada') ||
      case when nullif(new.respuesta_administracion, '') is null then '.' else '. Respuesta: ' || new.respuesta_administracion end,
      auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists pqrs_avisar_interaccion on public.pqrs;
drop trigger if exists pqrs_avisar_nueva on public.pqrs;
drop trigger if exists pqrs_avisar_actualizacion on public.pqrs;
create trigger pqrs_avisar_nueva after insert on public.pqrs for each row execute function public.app_aviso_pqrs();
create trigger pqrs_avisar_actualizacion after update of estado, respuesta_administracion on public.pqrs for each row execute function public.app_aviso_pqrs();

create or replace function public.app_aviso_novedad_porteria()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.app_crear_aviso_roles(array['Administrador'], 'Novedad de portería', 'Nueva novedad de portería',
      new.titulo || ' · ' || new.ubicacion || case when nullif(new.descripcion, '') is null then '' else ': ' || new.descripcion end,
      new.creado_por_id);
  elsif old.estado is distinct from new.estado and new.creado_por_id is not null then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (new.creado_por_id, 'Seguimiento de portería', 'Administración actualizó una novedad',
      new.titulo || ' · Estado: ' || new.estado, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists novedades_avisar_interaccion on public.novedades_porteria;
drop trigger if exists novedades_avisar_nueva on public.novedades_porteria;
drop trigger if exists novedades_avisar_actualizacion on public.novedades_porteria;
create trigger novedades_avisar_nueva after insert on public.novedades_porteria for each row execute function public.app_aviso_novedad_porteria();
create trigger novedades_avisar_actualizacion after update of estado on public.novedades_porteria for each row execute function public.app_aviso_novedad_porteria();

create or replace function public.app_aviso_comunicado()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_crear_aviso_roles(array['Residente'], 'Comunicado', 'Nuevo comunicado', new.titulo, auth.uid());
  return new;
end;
$$;
drop trigger if exists comunicados_avisar_residentes on public.comunicados;
create trigger comunicados_avisar_residentes after insert on public.comunicados
for each row execute function public.app_aviso_comunicado();

create or replace function public.app_aviso_autorizacion_visitante()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_inmueble text;
begin
  select i.identificador into v_inmueble from public.inmuebles i where i.id = new.inmueble_id;
  perform public.app_crear_aviso_roles(array['Guardia'], 'Visitante autorizado', 'Nuevo visitante autorizado',
    coalesce(new.nombre_visitante, 'Un visitante') || ' tiene autorización para ' || coalesce(v_inmueble, 'un inmueble') || '.',
    new.autorizado_por);
  return new;
end;
$$;
drop trigger if exists visitas_avisar_nueva_autorizacion on public.registro_visitas;
create trigger visitas_avisar_nueva_autorizacion after insert on public.registro_visitas
for each row execute function public.app_aviso_autorizacion_visitante();

create or replace function public.app_aviso_documento_publicado()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.activo then
      perform public.app_crear_aviso_roles(array['Residente'], 'Documento para residentes', 'Administración publicó o actualizó un documento', new.titulo, auth.uid());
    end if;
  elsif new.activo and (old.activo is distinct from new.activo or old.titulo is distinct from new.titulo or
      old.descripcion is distinct from new.descripcion or old.archivo_nombre is distinct from new.archivo_nombre or
      old.archivo_ruta is distinct from new.archivo_ruta) then
    perform public.app_crear_aviso_roles(array['Residente'], 'Documento para residentes', 'Administración publicó o actualizó un documento', new.titulo, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists documentos_avisar_publicacion on public.documentos_residentes;
drop trigger if exists documentos_avisar_nuevo on public.documentos_residentes;
drop trigger if exists documentos_avisar_actualizacion on public.documentos_residentes;
create trigger documentos_avisar_nuevo after insert on public.documentos_residentes for each row execute function public.app_aviso_documento_publicado();
create trigger documentos_avisar_actualizacion after update of activo, titulo, descripcion, archivo_nombre, archivo_ruta on public.documentos_residentes for each row execute function public.app_aviso_documento_publicado();

create or replace function public.app_aviso_entrega_documento()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_titulo text;
begin
  select d.titulo into v_titulo from public.documentos_residentes d where d.id = new.documento_id;
  perform public.app_crear_aviso_roles(array['Administrador'], 'Entrega de residente', 'Recibiste un documento diligenciado',
    coalesce(v_titulo, 'Un formato') || ' fue entregado por un residente.', new.usuario_id);
  return new;
end;
$$;
drop trigger if exists documentos_avisar_entrega on public.documentos_diligenciados;
drop trigger if exists documentos_avisar_nueva_entrega on public.documentos_diligenciados;
drop trigger if exists documentos_avisar_reemplazo_entrega on public.documentos_diligenciados;
create trigger documentos_avisar_nueva_entrega after insert on public.documentos_diligenciados for each row execute function public.app_aviso_entrega_documento();
create trigger documentos_avisar_reemplazo_entrega after update of archivo_nombre, archivo_ruta on public.documentos_diligenciados for each row execute function public.app_aviso_entrega_documento();

create or replace function public.app_aviso_prestamo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.app_crear_aviso_roles(array['Administrador', 'Guardia'], 'Solicitud de préstamo', 'Nueva solicitud de zona común o elemento',
      'Un residente envió una solicitud para ' || new.fecha_reserva::text || ' · ' || coalesce(new.horario_bloque, 'Horario por confirmar') || '.',
      new.usuario_id);
  elsif old.estado_prestamo is distinct from new.estado_prestamo then
    insert into public.notificaciones (usuario_id, tipo, titulo, mensaje, creada_por)
    values (new.usuario_id, 'Estado de préstamo', 'Tu solicitud de préstamo fue actualizada',
      'Estado: ' || new.estado_prestamo || ' · ' || new.fecha_reserva::text || '.', auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists prestamos_avisar_interaccion on public.prestamos;
drop trigger if exists prestamos_avisar_nueva on public.prestamos;
drop trigger if exists prestamos_avisar_actualizacion on public.prestamos;
create trigger prestamos_avisar_nueva after insert on public.prestamos for each row execute function public.app_aviso_prestamo();
create trigger prestamos_avisar_actualizacion after update of estado_prestamo on public.prestamos for each row execute function public.app_aviso_prestamo();

create or replace function public.app_aviso_asamblea()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.app_crear_aviso_roles(array['Residente'], 'Asamblea', 'Nueva asamblea programada', new.titulo_asamblea, auth.uid());
  elsif old.estado is distinct from new.estado then
    perform public.app_crear_aviso_roles(array['Residente'], 'Asamblea', 'Cambió el estado de una asamblea',
      new.titulo_asamblea || ' · Estado: ' || new.estado, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists asambleas_avisar_interaccion on public.asambleas;
drop trigger if exists asambleas_avisar_nueva on public.asambleas;
drop trigger if exists asambleas_avisar_estado on public.asambleas;
create trigger asambleas_avisar_nueva after insert on public.asambleas for each row execute function public.app_aviso_asamblea();
create trigger asambleas_avisar_estado after update of estado on public.asambleas for each row execute function public.app_aviso_asamblea();

create or replace function public.app_aviso_pregunta_asamblea()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_titulo text;
begin
  if tg_op = 'INSERT' then
    if new.estado_pregunta = 'Activa' then
      select a.titulo_asamblea into v_titulo from public.asambleas a where a.id = new.asamblea_id;
      perform public.app_crear_aviso_roles(array['Residente'], 'Votación', 'Hay una pregunta activa para votar',
        coalesce(v_titulo, 'Asamblea') || ': ' || new.pregunta, auth.uid());
    end if;
  elsif new.estado_pregunta = 'Activa' and old.estado_pregunta is distinct from new.estado_pregunta then
    select a.titulo_asamblea into v_titulo from public.asambleas a where a.id = new.asamblea_id;
    perform public.app_crear_aviso_roles(array['Residente'], 'Votación', 'Hay una pregunta activa para votar',
      coalesce(v_titulo, 'Asamblea') || ': ' || new.pregunta, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists preguntas_avisar_interaccion on public.preguntas_votacion;
drop trigger if exists preguntas_avisar_nueva on public.preguntas_votacion;
drop trigger if exists preguntas_avisar_estado on public.preguntas_votacion;
create trigger preguntas_avisar_nueva after insert on public.preguntas_votacion for each row execute function public.app_aviso_pregunta_asamblea();
create trigger preguntas_avisar_estado after update of estado_pregunta on public.preguntas_votacion for each row execute function public.app_aviso_pregunta_asamblea();

revoke all on function public.app_crear_aviso_roles(text[], text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.app_aviso_pqrs() from public, anon, authenticated;
revoke all on function public.app_aviso_novedad_porteria() from public, anon, authenticated;
revoke all on function public.app_aviso_comunicado() from public, anon, authenticated;
revoke all on function public.app_aviso_autorizacion_visitante() from public, anon, authenticated;
revoke all on function public.app_aviso_documento_publicado() from public, anon, authenticated;
revoke all on function public.app_aviso_entrega_documento() from public, anon, authenticated;
revoke all on function public.app_aviso_prestamo() from public, anon, authenticated;
revoke all on function public.app_aviso_asamblea() from public, anon, authenticated;
revoke all on function public.app_aviso_pregunta_asamblea() from public, anon, authenticated;

commit;
