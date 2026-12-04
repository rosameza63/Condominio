-- Biblioteca privada de formatos para residentes.
-- Ejecutar después de 01_schema_adiciones.sql y 02_politicas_rls.sql.
-- Revisar el proyecto Supabase activo antes de ejecutarlo; no se aplica automáticamente.

begin;

create table if not exists public.documentos_residentes (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  descripcion text,
  modalidad text not null default 'consulta',
  archivo_nombre text not null,
  archivo_ruta text not null unique,
  fecha_limite date,
  activo boolean not null default true,
  creado_por uuid references public.usuarios(id) on delete set null,
  creado_en timestamptz not null default now(),
  constraint documentos_residentes_modalidad_check check (modalidad in ('consulta', 'diligenciar')),
  constraint documentos_residentes_titulo_no_vacio check (length(btrim(titulo)) > 0),
  constraint documentos_residentes_archivo_no_vacio check (length(btrim(archivo_nombre)) > 0)
);

create index if not exists documentos_residentes_publicados_idx
  on public.documentos_residentes (activo, creado_en desc);

create table if not exists public.documentos_diligenciados (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.documentos_residentes(id) on delete cascade,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  archivo_nombre text not null,
  archivo_ruta text not null unique,
  entregado_en timestamptz not null default now(),
  constraint documentos_diligenciados_unico_por_residente unique (documento_id, usuario_id),
  constraint documentos_diligenciados_archivo_no_vacio check (length(btrim(archivo_nombre)) > 0)
);

create index if not exists documentos_diligenciados_documento_idx
  on public.documentos_diligenciados (documento_id, entregado_en desc);
create index if not exists documentos_diligenciados_residente_idx
  on public.documentos_diligenciados (usuario_id, entregado_en desc);

alter table public.documentos_residentes enable row level security;
alter table public.documentos_diligenciados enable row level security;
grant select, insert, update on public.documentos_residentes to authenticated;
grant select, insert, update on public.documentos_diligenciados to authenticated;
revoke all on public.documentos_residentes from anon;
revoke all on public.documentos_diligenciados from anon;

drop policy if exists documentos_residentes_ver_publicados on public.documentos_residentes;
create policy documentos_residentes_ver_publicados
  on public.documentos_residentes for select to authenticated
  using (public.app_es_administrador() or (activo and public.app_es_residente()));

drop policy if exists documentos_residentes_admin_gestionar on public.documentos_residentes;
create policy documentos_residentes_admin_gestionar
  on public.documentos_residentes for all to authenticated
  using (public.app_es_administrador())
  with check (public.app_es_administrador());

drop policy if exists documentos_diligenciados_admin_o_propietario_leer on public.documentos_diligenciados;
create policy documentos_diligenciados_admin_o_propietario_leer
  on public.documentos_diligenciados for select to authenticated
  using (public.app_es_administrador() or usuario_id = (select auth.uid()));

drop policy if exists documentos_diligenciados_residente_entregar on public.documentos_diligenciados;
create policy documentos_diligenciados_residente_entregar
  on public.documentos_diligenciados for insert to authenticated
  with check (
    usuario_id = (select auth.uid())
    and public.app_es_residente()
    and exists (
      select 1 from public.documentos_residentes d
      where d.id = documento_id and d.activo and d.modalidad = 'diligenciar'
        and (d.fecha_limite is null or d.fecha_limite >= current_date)
    )
  );

drop policy if exists documentos_diligenciados_residente_actualizar on public.documentos_diligenciados;
create policy documentos_diligenciados_residente_actualizar
  on public.documentos_diligenciados for update to authenticated
  using (usuario_id = (select auth.uid()) and public.app_es_residente())
  with check (
    usuario_id = (select auth.uid())
    and public.app_es_residente()
    and exists (
      select 1 from public.documentos_residentes d
      where d.id = documento_id and d.activo and d.modalidad = 'diligenciar'
        and (d.fecha_limite is null or d.fecha_limite >= current_date)
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documentos-residentes',
  'documentos-residentes',
  false,
  10485760,
  array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/jpeg','image/png']
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists documentos_residentes_archivos_leer on storage.objects;
create policy documentos_residentes_archivos_leer
  on storage.objects for select to authenticated
  using (
    bucket_id = 'documentos-residentes'
    and (
      public.app_es_administrador()
      or (
        public.app_es_residente()
        and exists (
          select 1 from public.documentos_residentes d
          where d.archivo_ruta = storage.objects.name and d.activo
        )
      )
      or exists (
        select 1 from public.documentos_diligenciados s
        where s.archivo_ruta = storage.objects.name and s.usuario_id = (select auth.uid())
      )
    )
  );

drop policy if exists documentos_residentes_admin_subir_archivo on storage.objects;
create policy documentos_residentes_admin_subir_archivo
  on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos-residentes' and public.app_es_administrador());

drop policy if exists documentos_residentes_residente_subir_entrega on storage.objects;
create policy documentos_residentes_residente_subir_entrega
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documentos-residentes'
    and public.app_es_residente()
    and split_part(name, '/', 1) = 'diligenciados'
    and split_part(name, '/', 2) = (select auth.uid())::text
    and exists (
      select 1 from public.documentos_residentes d
      where d.id::text = split_part(name, '/', 3)
        and d.activo and d.modalidad = 'diligenciar'
        and (d.fecha_limite is null or d.fecha_limite >= current_date)
    )
  );

drop policy if exists documentos_residentes_admin_actualizar_archivo on storage.objects;
create policy documentos_residentes_admin_actualizar_archivo
  on storage.objects for update to authenticated
  using (bucket_id = 'documentos-residentes' and public.app_es_administrador())
  with check (bucket_id = 'documentos-residentes' and public.app_es_administrador());

drop policy if exists documentos_residentes_admin_eliminar_archivo on storage.objects;
create policy documentos_residentes_admin_eliminar_archivo
  on storage.objects for delete to authenticated
  using (bucket_id = 'documentos-residentes' and public.app_es_administrador());

drop policy if exists documentos_residentes_residente_reemplazar_entrega on storage.objects;
create policy documentos_residentes_residente_reemplazar_entrega
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'documentos-residentes'
    and public.app_es_residente()
    and split_part(name, '/', 1) = 'diligenciados'
    and split_part(name, '/', 2) = (select auth.uid())::text
  );

commit;
