# Scripts de Supabase · Altos del Parque

El estado remoto de los scripts no se verifica desde este archivo. La persona informó que ejecutó `13_documentos_residentes.sql` en el proyecto correcto el 2026-12-03; el estado de los otros scripts debe comprobarse en ese proyecto.

## Orden sugerido

1. Guarda un respaldo del esquema actual.
2. Ejecuta `01_schema_adiciones.sql` desde **Supabase → SQL Editor**. Amplía el modelo sin borrar tablas ni campos existentes. Si encuentra perfiles sin cuenta Auth equivalente, se detendrá antes de agregar la relación.
3. Ejecuta `03_catalogos_iniciales.sql` para cargar los tipos iniciales de residente y vehículo. El catálogo de PQRS se administra desde **Datos básicos**.
4. Revisa `02_politicas_rls.sql` antes de ejecutarlo. Contiene las primeras políticas para los tres roles y presupone que la propiedad se asignará mediante `inmueble_usuarios`. Se debe probar con cuentas de residente y guardia antes de usarlo con residentes reales.
5. Ejecuta `04_alertas_persistentes_y_aviso_admin.sql` después de los pasos 2 y 4 para guardar alertas, notificar a cada administrador y habilitar los cambios en tiempo real.
6. Ejecuta `05_cuotas_administracion.sql` después de `02_politicas_rls.sql` para permitir al administrador registrar el estado mensual y al residente consultar el suyo.
7. Ejecuta `06_asambleas_quorum_votacion.sql` después de `01_schema_adiciones.sql` y `02_politicas_rls.sql` para conectar las asambleas a Supabase. La aplicación cuenta automáticamente los inmuebles presentes, valida el quórum mínimo (50 % + 1), acepta un voto por inmueble y calcula la opción más votada y el coeficiente representado. Al crear cada pregunta, el administrador configura las respuestas y, si aplica, indica qué respuesta significa “Aprobada”; no cuenta votos manualmente.
8. Si ya habías ejecutado el script 06 y al iniciar la asamblea aparece que `asambleas_estado_check` rechaza el estado, ejecuta `06b_corregir_estados_asambleas.sql` en SQL Editor.
9. Si al votar aparece que `votos_opcion_votada_check` rechaza la respuesta, ejecuta `06c_respuestas_dinamicas_votacion.sql` en SQL Editor. Este ajuste elimina la lista fija antigua y valida cada respuesta contra las opciones guardadas para su pregunta.
10. Ejecuta `07_gestion_pqrs.sql` después de `01_schema_adiciones.sql` y `02_politicas_rls.sql` para habilitar asuntos, inmueble asociado y respuestas administrativas en PQRS.
11. Para autorizar visitantes con QR y registrar su ingreso/salida, ejecuta `08_qr_visitantes_y_aviso_residente.sql` después de `01_schema_adiciones.sql`, `02_politicas_rls.sql` y `04_alertas_persistentes_y_aviso_admin.sql`.
12. `../supabase-client.example.js` contiene el cliente Supabase y es importado por `../auth-ui.js`. El inicio de sesión y la lectura del perfil ya están conectados. No pongas una clave `service_role` o `secret` en la PWA.
13. Las solicitudes de préstamo usan `prestamos`, `inventario_elementos_y_sitios` y `horarios_prestamo`, ya incluidas en los pasos 1 y 4. El estado inicial es `Solicitado`; administración puede asignar un horario habilitado y aprobar (`Aprobado/Asignado`) desde Reservas y préstamos. Portería también puede atender las solicitudes y cambiar su estado a `Finalizado`. No requiere otro script SQL.
14. Ejecuta `09_directorio_contactos.sql` después de `02_politicas_rls.sql`. Crea el directorio oficial: administración agrega, edita, desactiva y elimina contactos; los tres roles autenticados consultan los contactos activos.
15. Ejecuta `10_nombres_alertas_guardia.sql` después de `02_politicas_rls.sql`. Permite a vigilancia resolver el nombre del residente de alertas históricas sin dar acceso directo a los perfiles.
16. Ejecuta `11_novedades_porteria.sql` después de `02_politicas_rls.sql`. Habilita la bitácora compartida: vigilancia reporta y administración consulta y actualiza el seguimiento.
17. Revisa y ejecuta `13_documentos_residentes.sql` después de `01_schema_adiciones.sql` y `02_politicas_rls.sql`. Crea una biblioteca privada: administración publica formatos de consulta o diligenciamiento, residentes descargan los publicados y entregan archivos solo cuando el formato lo requiere. El script crea el bucket privado de Storage y sus políticas RLS. Confirma el proyecto Supabase correcto antes de aplicarlo.
18. `14_correspondencia_porteria.sql` requiere `01_schema_adiciones.sql` y `02_politicas_rls.sql`. Crea el historial de correspondencia, tipos configurables, avisos y funciones seguras para consultar residentes por inmueble. La persona informó que ya lo ejecutó el 2026-12-05.
19. `15_avisos_interacciones_roles.sql` requiere `01`, `02`, `06`, `07`, `11` y `13`. Añade avisos persistentes para solicitudes, novedades, autorizaciones de visitantes, comunicados, documentos, préstamos y cambios de asambleas/votaciones. La persona informó que ya lo ejecutó el 2026-12-05.
20. `16_gestion_publicacion_comunicados.sql` requiere `02_politicas_rls.sql` y `15_avisos_interacciones_roles.sql`. Agrega el estado activo a comunicados; administración puede activar, desactivar o eliminar, y solo los activos se muestran a residentes. Al reactivar uno, se avisa a residentes. Verifica el proyecto Supabase de Condominio antes de ejecutarlo.
21. `17_limpiar_avisos_comunicados.sql` requiere el script 16. Vincula cada aviso con su comunicado, elimina los avisos de publicaciones desactivadas/eliminadas y conserva alertas para publicaciones activas. La persona confirmó que ejecutó el script 16 el 2026-12-10; ejecuta el 17 en el mismo proyecto Supabase de Condominio.
22. `18_tipos_residente_arrendatario.sql` cambia la etiqueta `Habitante` por `Arrendatario`, conserva el código interno y las relaciones existentes, y amplía el check de `usuarios.tipo_residente` para aceptar ambos valores históricos y el nuevo. Los roles de acceso no cambian y solo `Propietario` habilita voto en asambleas. Ejecútalo en el proyecto Supabase de Condominio para actualizar el catálogo.
23. Ejecuta `19_nombres_novedades_guardia.sql` después de `11_novedades_porteria.sql` y `02_politicas_rls.sql`. Permite que guardas y administración vean el nombre de quien registró cada novedad, sin conceder al guarda acceso directo a todos los perfiles.
24. `20_accesos_consulta_propietarios.sql` requiere `01`, `02`, `07`, `11` y `19`. Crea permisos individuales para que administración habilite a propietarios seleccionados la consulta de todas las PQRS y novedades, con funciones seguras de solo lectura. No amplía las políticas de lectura de las tablas base. Revisa y ejecuta en el proyecto Supabase de Condominio después de verificar que las migraciones requeridas estén aplicadas.
25. `21_accesos_imprevistos_taxis_domicilios.sql` requiere `01`, `02` y `08`. Habilita solicitudes de autorización desde portería para visitas imprevistas y domicilios; los taxis se registran con placa y solo requieren aprobación si deben entrar al conjunto. Los residentes autorizan o rechazan desde la app. Entrada/salida queda en bitácora y genera avisos. Revisa y ejecuta en el proyecto Supabase de Condominio antes de probar esta función.
26. `22_qr_recurrente_historial.sql` requiere `01`, `02` y `08`. Agrega las modalidades de visita única/recurrente, guarda cada entrada/salida, permite extender la vigencia o revocar QR recurrentes y migra los movimientos históricos actuales. Debe ejecutarse en Supabase antes de publicar la nueva versión.
27. `23_parqueaderos_visitantes.sql` requiere `01`, `02`, `08`, `21` y `22`. Crea un inventario independiente de los parqueaderos privados, permite que administración agregue/edite/desactive cupos y asigna/libera cupos de forma transaccional al registrar entradas/salidas de visitantes en automóvil, con placa e historial. También conserva asignaciones para visitas recurrentes y para visitas imprevistas autorizadas. Revisa y ejecuta en el proyecto Supabase de Condominio antes de publicar esta versión; no se ejecuta automáticamente.

## Decisiones que deben confirmarse

- Las categorías exactas del catálogo de PQR.
- Si el guardia puede registrar visitas sin QR previo y qué datos son obligatorios en ese caso.
- Los valores de `estado` y `accion` usados actualmente por vehículos y paquetes.
- La participación en asambleas se registra por inmueble y está limitada a propietarios vinculados a ese inmueble. El coeficiente se muestra como porcentaje representado; la aprobación se decide por la opción con más votos.
- Los límites de lectura de documentos y datos de contacto para vigilancia. RLS controla filas; no oculta columnas dentro de una fila. La función `app_unidades_para_guardia()` devuelve solo los campos operativos de los inmuebles.
- Otras secciones aún pueden mostrar datos locales de demostración; las asambleas usan Supabase cuando se inicia sesión.

## Tablas y columnas nuevas

- Catálogos: `tipos_residente`, `tipos_vehiculo`, `tipos_pqr`.
- Asociación de perfiles: `inmueble_usuarios`.
- Horarios: `horarios_prestamo`.
- Avisos dentro de la app: `notificaciones`.
- Contactos oficiales del conjunto: `directorio_contactos` (administración los gestiona; residentes, vigilancia y administración los consultan).
- Alertas históricas de residente y portería: `alertas_emergencia`; una notificación persistente se crea automáticamente para cada perfil Administrador.
- Estados mensuales de pago por inmueble: `cuotas_administracion` (Pagada/Pendiente; sin cálculo de valores ni coeficientes).
- Asambleas: opciones configurables, respuesta aprobatoria opcional, asistencia y voto únicos por inmueble, instantáneas del coeficiente y funciones seguras para registrar asistencia, votos y cambios de estado.
- Columnas nuevas de trazabilidad en visitas, vehículos, correspondencia y alertas. El visitante presenta el QR al entrar y salir; el ingreso genera una notificación dentro de Nexo para el residente. WhatsApp queda como aviso manual opcional desde el teléfono del guardia.
- Bitácora de vigilancia: `novedades_porteria`; vigilancia crea y consulta sus reportes, y administración actualiza el estado de seguimiento.
- PQRS: para guardar el asunto, inmueble asociado, respuesta administrativa y fecha de actualización, ejecuta `07_gestion_pqrs.sql` en Supabase SQL Editor.
- Préstamos: el residente solicita un elemento o zona en un horario activo; el inmueble se completa desde sus asociaciones. Administración puede asignar fecha y horario, validar que el intervalo esté disponible y aprobar. Portería puede atender la reserva y marcarla `Finalizado`.
- Parqueaderos, mascotas y vacunas: ejecuta `12_parqueaderos_y_mascotas.sql` después de `01_schema_adiciones.sql` y `02_politicas_rls.sql`. Administración puede asociar varios registros a cada propietario e inmueble y guardar aplicaciones y próximas dosis por mascota; residentes consultan los de su inmueble y portería consulta el directorio operativo.
- Parqueaderos de visitantes: `parqueaderos_visitantes` es el inventario común, separado de `parqueaderos` privados. Las asignaciones registran placa, visitante, inmueble, hora de asignación y liberación; SQL23 permite leer el inventario a portería y escribir ocupaciones solo mediante funciones seguras.
- Documentos para residentes: `documentos_residentes` guarda formatos, `documentos_diligenciados` registra las entregas y el bucket privado `documentos-residentes` conserva los archivos. Administración publica o archiva formatos y consulta las entregas. Residentes ven solo formatos activos y sus propios archivos; solo pueden subir respuestas para formatos marcados “Diligenciar y entregar”.
- Correspondencia de portería: `correspondencia_porteria` conserva el registro histórico y `correspondencia_porteria_tipos` permite a administración agregar, renombrar, activar y desactivar tipos. Residentes consultan solo sus registros; portería registra y actualiza las entregas; la base crea avisos dentro de la app al recibir y entregar.
- Avisos entre roles: `15_avisos_interacciones_roles.sql` crea avisos internos para solicitudes y respuestas, novedades y seguimiento, autorizaciones de visitantes, comunicados, documentos/entregas, préstamos y cambios de asambleas/votaciones. La llegada de visitantes y las alertas de emergencia ya tienen avisos en los scripts 08 y 04.
- Comunicados: `16_gestion_publicacion_comunicados.sql` agrega controles de activación/desactivación y eliminación definitiva; administración ve todos los registros y los residentes solo los activos.
- Avisos de comunicados: `17_limpiar_avisos_comunicados.sql` relaciona las notificaciones con su publicación y las elimina al desactivarla o borrarla.
- Tipos de residente: el catálogo distingue `Propietario` y `Arrendatario`; las asociaciones antiguas conservan el código `habitante` y cambian su etiqueta visible. Solo el tipo Propietario habilita el voto en asambleas.

El esquema actual se conserva. `usuarios.inmueble_id`, `vehiculos.tipo_vehiculo` y `pqrs.tipo_pqr` no se eliminan; las columnas nuevas quedan listas para una migración gradual.
