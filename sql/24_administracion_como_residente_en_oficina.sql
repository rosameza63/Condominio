-- Habilita funciones de residente solo para el inmueble "Administración":
-- visitantes/QR, solicitudes de acceso de portería y correspondencia.
-- El perfil conserva el rol Administrador y sus demás permisos.
-- Requiere 01, 02, 04, 08, 14, 21, 22 y 23. Ejecutar en el Supabase de Condominio.

begin;

create or replace function public.app_inmueble_administracion_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select i.id from public.inmuebles i
  where lower(btrim(i.identificador)) in ('administracion', 'administración')
  order by i.id limit 1;
$$;
revoke all on function public.app_inmueble_administracion_id() from public, anon;
grant execute on function public.app_inmueble_administracion_id() to authenticated;

-- La búsqueda de portería devuelve residentes habituales y administradores
-- cuando el destino es la oficina.
create or replace function public.app_residentes_unidad_guardia(p_inmueble_id uuid)
returns table (residente_id uuid, nombre_completo text)
language sql stable security definer set search_path = '' as $$
  select distinct u.id, u.nombre_completo
  from public.usuarios u
  where public.app_es_guardia() and u.rol = 'Residente'
    and (exists (select 1 from public.inmueble_usuarios iu where iu.usuario_id=u.id and iu.inmueble_id=p_inmueble_id)
      or u.inmueble_id=p_inmueble_id)
  union
  select u.id, u.nombre_completo
  from public.usuarios u
  where public.app_es_guardia() and u.rol='Administrador'
    and p_inmueble_id=public.app_inmueble_administracion_id()
  order by nombre_completo;
$$;
revoke all on function public.app_residentes_unidad_guardia(uuid) from public, anon;
grant execute on function public.app_residentes_unidad_guardia(uuid) to authenticated;

create or replace function public.app_guardia_crear_acceso_imprevisto(
  p_tipo text, p_modo_llegada text, p_inmueble_id uuid, p_residente_id uuid,
  p_nombre_persona text default null, p_documento_persona text default null,
  p_placa text default null, p_requiere_ingreso boolean default true
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_estado text; v_id uuid; v_unidad text;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar este acceso.'; end if;
  if p_tipo not in ('Visita', 'Taxi', 'Domicilio') then raise exception 'El tipo de acceso no es válido.'; end if;
  if p_modo_llegada not in ('Vehículo', 'A pie') then raise exception 'Indica si llega en vehículo o a pie.'; end if;
  if not exists (
    select 1 from public.usuarios u where u.id=p_residente_id and (
      (u.rol='Residente' and (exists (select 1 from public.inmueble_usuarios iu where iu.usuario_id=u.id and iu.inmueble_id=p_inmueble_id) or u.inmueble_id=p_inmueble_id))
      or (u.rol='Administrador' and p_inmueble_id=public.app_inmueble_administracion_id())
    )
  ) then raise exception 'La persona no está asociada al inmueble seleccionado.'; end if;
  if p_tipo='Visita' and (nullif(btrim(p_nombre_persona),'') is null or nullif(btrim(p_documento_persona),'') is null) then raise exception 'Para una visita registra nombre y documento.'; end if;
  if p_tipo='Taxi' and (p_modo_llegada<>'Vehículo' or nullif(btrim(p_placa),'') is null) then raise exception 'Para un taxi registra la placa del vehículo.'; end if;
  if p_tipo='Domicilio' and p_modo_llegada='Vehículo' and nullif(btrim(p_placa),'') is null then raise exception 'Registra la placa del vehículo del domicilio.'; end if;
  if p_tipo='Domicilio' and p_modo_llegada='A pie' and (nullif(btrim(p_nombre_persona),'') is null or nullif(btrim(p_documento_persona),'') is null) then raise exception 'Si el domiciliario llega a pie, registra nombre y cédula.'; end if;

  v_estado := case when p_tipo='Taxi' and not p_requiere_ingreso then 'Autorizado' else 'Pendiente' end;
  insert into public.accesos_imprevistos(tipo,modo_llegada,inmueble_id,residente_id,residente_nombre,nombre_persona,documento_persona,placa,requiere_ingreso,autorizacion_estado,registrado_por_id)
  values(p_tipo,p_modo_llegada,p_inmueble_id,p_residente_id,
    (select u.nombre_completo from public.usuarios u where u.id=p_residente_id),
    nullif(btrim(p_nombre_persona),''),nullif(btrim(p_documento_persona),''),upper(nullif(btrim(p_placa),'')),
    coalesce(p_requiere_ingreso,true),v_estado,(select auth.uid())) returning id into v_id;
  select i.identificador into v_unidad from public.inmuebles i where i.id=p_inmueble_id;
  if v_estado='Pendiente' then
    insert into public.notificaciones(usuario_id,tipo,titulo,mensaje,creada_por)
    values(p_residente_id,'Autorización de acceso','Hay una persona esperando autorización',
      p_tipo || case when p_tipo='Taxi' then ' · placa '||upper(coalesce(p_placa,''))
        when p_tipo='Domicilio' and p_modo_llegada='Vehículo' then ' · placa '||upper(coalesce(p_placa,''))
        else ' · '||coalesce(nullif(btrim(p_nombre_persona),''),'Persona') end ||
      ' solicita ingresar a '||coalesce(v_unidad,'tu inmueble')||'.',(select auth.uid()));
  elsif p_tipo='Taxi' then
    insert into public.notificaciones(usuario_id,tipo,titulo,mensaje,creada_por)
    values(p_residente_id,'Taxi en portería','Llegó un taxi a portería',
      'Taxi con placa '||upper(coalesce(p_placa,''))||' para '||coalesce(v_unidad,'tu inmueble')||'.',(select auth.uid()));
  end if;
  return v_id;
end;
$$;
revoke all on function public.app_guardia_crear_acceso_imprevisto(text,text,uuid,uuid,text,text,text,boolean) from public, anon;
grant execute on function public.app_guardia_crear_acceso_imprevisto(text,text,uuid,uuid,text,text,text,boolean) to authenticated;

-- Reutiliza la política de pánico residente, pero permite a una cuenta
-- Administrador activar la alerta únicamente desde el inmueble Administración.
drop policy if exists alertas_residente_crear on public.alertas_emergencia;
create policy alertas_residente_crear on public.alertas_emergencia
  for insert to authenticated with check (
    usuario_id = (select auth.uid()) and origen = 'residente'
    and (
      public.app_es_residente()
      or (
        public.app_es_administrador()
        and lower(btrim(coalesce(inmueble_activador, ''))) in ('administracion', 'administración')
      )
    )
  );

-- Permite a portería registrar correspondencia a un administrador únicamente
-- cuando el inmueble elegido es la oficina de Administración.
create or replace function public.app_residentes_correspondencia(p_inmueble_id uuid)
returns table (usuario_id uuid, nombre_completo text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.app_es_guardia() or public.app_es_administrador()) then raise exception 'No tienes permiso para consultar personas de correspondencia.'; end if;
  if not exists(select 1 from public.inmuebles i where i.id=p_inmueble_id) then raise exception 'El inmueble seleccionado no existe.'; end if;
  return query
    select distinct u.id,u.nombre_completo from public.usuarios u
    where u.rol='Residente' and (exists(select 1 from public.inmueble_usuarios iu where iu.usuario_id=u.id and iu.inmueble_id=p_inmueble_id) or u.inmueble_id=p_inmueble_id)
    union
    select u.id,u.nombre_completo from public.usuarios u
    where u.rol='Administrador' and p_inmueble_id=public.app_inmueble_administracion_id()
    order by nombre_completo;
end;
$$;
revoke all on function public.app_residentes_correspondencia(uuid) from public, anon;
grant execute on function public.app_residentes_correspondencia(uuid) to authenticated;

create or replace function public.app_registrar_correspondencia(
  p_inmueble_id uuid, p_residente_id uuid, p_tipo_id uuid, p_remitente text,
  p_referencia text default null, p_detalle text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_receptor text; v_inmueble text; v_tipo text;
begin
  if not public.app_es_guardia() then raise exception 'Solo portería puede registrar correspondencia.'; end if;
  if nullif(btrim(p_remitente),'') is null then raise exception 'Indica quién envía la correspondencia.'; end if;
  select u.nombre_completo into v_receptor from public.usuarios u where u.id=p_residente_id and (
    (u.rol='Residente' and (exists(select 1 from public.inmueble_usuarios iu where iu.usuario_id=u.id and iu.inmueble_id=p_inmueble_id) or u.inmueble_id=p_inmueble_id))
    or (u.rol='Administrador' and p_inmueble_id=public.app_inmueble_administracion_id())
  );
  if v_receptor is null then raise exception 'La persona no está asociada al inmueble seleccionado.'; end if;
  select i.identificador into v_inmueble from public.inmuebles i where i.id=p_inmueble_id;
  select t.nombre into v_tipo from public.correspondencia_porteria_tipos t where t.id=p_tipo_id and t.activo;
  if v_inmueble is null then raise exception 'El inmueble seleccionado no existe.'; end if;
  if v_tipo is null then raise exception 'El tipo de correspondencia no está activo.'; end if;
  insert into public.correspondencia_porteria(inmueble_id,inmueble_nombre,residente_id,residente_nombre,tipo_id,tipo_nombre,remitente,referencia,detalle,recibido_por_id)
  values(p_inmueble_id,v_inmueble,p_residente_id,v_receptor,p_tipo_id,v_tipo,btrim(p_remitente),nullif(btrim(p_referencia),''),nullif(btrim(p_detalle),''),(select auth.uid())) returning id into v_id;
  insert into public.notificaciones(usuario_id,tipo,titulo,mensaje,creada_por)
  values(p_residente_id,'Correspondencia','Tienes correspondencia en portería',
    v_tipo||' de '||btrim(p_remitente)||' recibido para '||v_inmueble||'. Acércate a portería para reclamarlo.',(select auth.uid()));
  return v_id;
end;
$$;
revoke all on function public.app_registrar_correspondencia(uuid,uuid,uuid,text,text,text) from public, anon;
grant execute on function public.app_registrar_correspondencia(uuid,uuid,uuid,text,text,text) to authenticated;

-- El botón de pánico del administrador comparte la alerta operativa, con una
-- notificación que identifica correctamente la oficina como origen.
create or replace function public.app_notificar_admin_nueva_alerta()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_tipo text; v_titulo text; v_mensaje text; v_es_oficina boolean;
begin
  v_es_oficina := lower(btrim(coalesce(new.inmueble_activador,''))) in ('administracion','administración');
  v_tipo := case when new.origen='general' then 'Alerta general desde portería' when v_es_oficina then 'Botón de pánico de administración' else 'Botón de pánico de residente' end;
  v_titulo := case when new.origen='general' then 'Alerta general activada' when v_es_oficina then 'Administración pidió ayuda' else 'Un residente pidió ayuda' end;
  v_mensaje := case when new.origen='general' then
      coalesce(nullif(new.nombre_activador,''),'Vigilancia')||' activó la alerta general. Instrucciones: '||coalesce(nullif(new.detalle_alerta,''),'Siga las indicaciones de portería.')
    else coalesce(nullif(new.nombre_activador,''),case when v_es_oficina then 'Administración' else 'Residente' end)||
      case when v_es_oficina then ' activó el botón de pánico desde la oficina ' else ' activó el botón de pánico desde ' end||
      coalesce(nullif(new.inmueble_activador,''),'inmueble sin identificar')||case when nullif(new.telefono_activador,'') is null then '' else ' · Teléfono: '||new.telefono_activador end
    end;
  insert into public.notificaciones(usuario_id,tipo,titulo,mensaje,creada_por)
  select u.id,v_tipo,v_titulo,v_mensaje,new.usuario_id from public.usuarios u where u.rol='Administrador';
  return new;
end;
$$;
revoke all on function public.app_notificar_admin_nueva_alerta() from public, anon, authenticated;

commit;
