-- Distingue propietarios, arrendatarios y otros residentes autorizados.
-- Requiere las tablas de usuarios y tipos_residente del esquema base.
-- Ejecutar solo en el proyecto Supabase de Condominio.

begin;

insert into public.tipos_residente (codigo, nombre)
values ('arrendatario', 'Arrendatario')
on conflict (codigo) do update set nombre = excluded.nombre;

-- Mantiene el código anterior para conservar todas las asociaciones existentes.
insert into public.tipos_residente (codigo, nombre)
values ('habitante', 'Residente autorizado')
on conflict (codigo) do update set nombre = excluded.nombre;

-- Alinea el campo de texto legado con el nombre nuevo.
update public.usuarios
set tipo_residente = 'Residente autorizado'
where rol = 'Residente'
  and lower(btrim(coalesce(tipo_residente, ''))) = 'habitante';

commit;
