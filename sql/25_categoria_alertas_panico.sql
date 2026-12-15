-- Incluye el motivo (Incendio, Salud u Otro) en el aviso que reciben
-- las cuentas Administrador. El tipo general "Residente" no se modifica.
-- Requiere sql/24_administracion_como_residente_en_oficina.sql.

begin;

create or replace function public.app_notificar_admin_nueva_alerta()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_tipo text; v_titulo text; v_mensaje text; v_es_oficina boolean; v_motivo text;
begin
  v_es_oficina := lower(btrim(coalesce(new.inmueble_activador,''))) in ('administracion','administración');
  v_tipo := case when new.origen='general' then 'Alerta general desde portería' when v_es_oficina then 'Botón de pánico de administración' else 'Botón de pánico de residente' end;
  v_titulo := case when new.origen='general' then 'Alerta general activada' when v_es_oficina then 'Administración pidió ayuda' else 'Un residente pidió ayuda' end;
  v_motivo := case
    when new.origen='general' or nullif(btrim(new.detalle_alerta),'') is null then ''
    else ' · Motivo: '||btrim(new.detalle_alerta)
  end;
  v_mensaje := case when new.origen='general' then
      coalesce(nullif(new.nombre_activador,''),'Vigilancia')||' activó la alerta general. Instrucciones: '||coalesce(nullif(new.detalle_alerta,''),'Siga las indicaciones de portería.')
    else coalesce(nullif(new.nombre_activador,''),case when v_es_oficina then 'Administración' else 'Residente' end)||
      case when v_es_oficina then ' activó el botón de pánico desde la oficina ' else ' activó el botón de pánico desde ' end||
      coalesce(nullif(new.inmueble_activador,''),'inmueble sin identificar')||case when nullif(new.telefono_activador,'') is null then '' else ' · Teléfono: '||new.telefono_activador end||v_motivo
    end;
  insert into public.notificaciones(usuario_id,tipo,titulo,mensaje,creada_por)
  select u.id,v_tipo,v_titulo,v_mensaje,new.usuario_id from public.usuarios u where u.rol='Administrador';
  return new;
end;
$$;

revoke all on function public.app_notificar_admin_nueva_alerta() from public, anon, authenticated;

commit;
