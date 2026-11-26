# Gestión de usuarios con Supabase

La PWA crea invitaciones con la Edge Function `admin-users`. La clave secreta de Supabase se mantiene en el servidor de funciones y nunca se incluye en el navegador.

## Preparar la base de datos

En el SQL Editor de Supabase, ejecuta `sql/05_usuarios_activos.sql`. Esto agrega el campo `usuarios.activo` y hace que los perfiles inactivos no puedan autenticarse en las funciones RLS.

Confirma que los catálogos `tipos_residente` contengan `propietario` y `habitante`, y que existan inmuebles para asociar a residentes.

## Desplegar la invitación segura

Desde PowerShell, en la carpeta `C:\rmeza\Condominio`:

```powershell
npx supabase login
npx supabase link --project-ref trsfdydsazavqzrjehsn
npx supabase secrets set PORTAL_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:3001
npx supabase functions deploy admin-users
```

`PORTAL_ALLOWED_ORIGINS` debe incluir el origen exacto desde donde se abre la PWA (protocolo, host y puerto, sin ruta). El lanzador `Iniciar app local.cmd` usa `http://localhost:3001`; si el servidor informa otro puerto porque el primero está ocupado, agrega también ese origen. Al configurar el secreto, conserva los orígenes válidos que ya tenga. Si se usa GitHub Pages, agrega `https://rosameza63.github.io` (sin `/Condominio/`, porque los navegadores no incluyen la ruta en el origen).

Los enlaces de invitación deben volver a la app publicada, incluso cuando el administrador envía la invitación desde local. La función usa `PORTAL_INVITE_REDIRECT_URL`, con valor predeterminado `https://rosameza63.github.io/Condominio/`; no hace falta crear ese secreto si se usa esa URL. Añade la URL completa a **Authentication → URL Configuration → Redirect URLs**. Si la dirección pública cambia, actualiza el secreto y la lista de Redirect URLs. Despliega `admin-users` después de modificar su código.

Supabase inyecta las claves del proyecto en Edge Functions. No copies una clave `service_role` o `sb_secret` en `app.js`, en esta PWA ni en el chat.

## Permitir el enlace de invitación

En Supabase, ve a **Authentication → URL Configuration** y añade `http://localhost:3000/`, `http://localhost:3001/` y `https://rosameza63.github.io/Condominio/` a **Redirect URLs**. Si ejecutas la app con `127.0.0.1`, añade también las rutas que correspondan a los puertos usados.

En los secretos de Edge Functions, define `PORTAL_ALLOWED_ORIGINS` con los orígenes que usas, por ejemplo `http://localhost:3000,http://localhost:3001`. Para aceptar además `127.0.0.1`, agrega sus orígenes exactos. No uses `*`.

Después de desplegar la función, entra a la PWA como administrador y abre **Usuarios → Invitar usuario**. Para residentes, el formulario permite seleccionar uno o varios inmuebles y uno o más tipos de residente; las asociaciones se guardan en `inmueble_usuarios`. El enlace de invitación permite que la persona defina su contraseña.
