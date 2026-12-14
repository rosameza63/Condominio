-- Cambia la categoría visible Habitante por Arrendatario, sin cambiar el código
-- interno habitante ni los roles de acceso.
-- Requiere las tablas de usuarios y tipos_residente del esquema base.
-- Ejecutar solo en el proyecto Supabase de Condominio.

begin;

alter table public.usuarios
  drop constraint if exists usuarios_tipo_residente_check;

-- Acomoda cualquier valor del intento anterior antes de reinstalar la regla.
update public.usuarios
set tipo_residente = 'Habitante'
where lower(btrim(coalesce(tipo_residente, ''))) = 'residente autorizado';

alter table public.usuarios
  add constraint usuarios_tipo_residente_check
  check (tipo_residente is null or btrim(tipo_residente) in ('Propietario', 'Habitante', 'Arrendatario'));

-- Conserva el código habitante para no romper asociaciones existentes.
insert into public.tipos_residente (codigo, nombre)
values ('habitante', 'Arrendatario')
on conflict (codigo) do update set nombre = excluded.nombre;

-- Actualiza la etiqueta almacenada en perfiles antiguos.
update public.usuarios
set tipo_residente = 'Arrendatario'
where rol = 'Residente'
  and lower(btrim(coalesce(tipo_residente, ''))) = 'habitante';

commit;
