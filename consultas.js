(() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const state = { permissions: [], records: { solicitudes: [], novedades: [] }, loaded: {}, loading: {}, error: {}, adminUsers: [], adminAccess: [], adminLoaded: false, adminLoading: false };
  const labels = { solicitudes: 'Solicitudes y PQRS', novedades: 'Novedades de portería' };
  const context = () => window.portalAdminContext?.() || {};
  const client = () => window.portalSupabase;
  const ownerType = value => /propiet/i.test(String(value || ''));
  const roleIsOwner = profile => profile?.rol === 'Residente' && (ownerType(profile.tipo_residente));

  async function connect() {
    const { live, role, profile } = context();
    state.permissions = [];
    state.records = { solicitudes: [], novedades: [] };
    state.loaded = {}; state.error = {};
    if (!live || role !== 'residente' || !profile?.id) { window.portalAdminRender?.(); return; }
    const { data, error } = await client().from('accesos_consulta_usuario').select('consulta').eq('usuario_id', profile.id);
    if (!error) state.permissions = [...new Set((data || []).map(row => row.consulta))];
    else state.error.permissions = error.message;
    window.portalAdminRender?.();
  }

  function menu() {
    const { role } = context();
    if (role !== 'residente') return [];
    return state.permissions.filter(key => labels[key]).map(key => [key === 'solicitudes' ? 'consulta-solicitudes' : 'consulta-novedades', '⌕', labels[key]]);
  }

  function ownerUsers() {
    return state.adminUsers.filter(user => user.rol === 'Residente' && user.activo !== false && (ownerType(user.tipo_residente) || state.adminOwners?.has(user.id)));
  }

  async function loadAdmin() {
    const { live, role } = context();
    if (!live || role !== 'administrador' || state.adminLoading || state.adminLoaded) return;
    state.adminLoading = true; state.adminError = '';
    const db = client();
    const [users, relations, types, grants] = await Promise.all([
      db.from('usuarios').select('id,nombre_completo,email,telefono,rol,tipo_residente,activo').order('nombre_completo'),
      db.from('inmueble_usuarios').select('usuario_id,tipo_residente_codigo'),
      db.from('tipos_residente').select('codigo,nombre'),
      db.from('accesos_consulta_usuario').select('usuario_id,consulta')
    ]);
    state.adminLoading = false; state.adminLoaded = true;
    const err = users.error || relations.error || types.error || grants.error;
    if (err) state.adminError = err.message;
    state.adminUsers = users.data || [];
    const ownerCodes = new Set((types.data || []).filter(row => ownerType(row.nombre) || ownerType(row.codigo)).map(row => row.codigo));
    state.adminOwners = new Set((relations.data || []).filter(row => ownerCodes.has(row.tipo_residente_codigo)).map(row => row.usuario_id));
    state.adminAccess = grants.data || [];
    if (context().role === 'administrador' && document.querySelector('[data-consulta-admin]')) window.portalAdminRender?.();
  }

  function adminPage() {
    const { live, role } = context();
    if (!live || role !== 'administrador') return '<section class="panel"><p>Esta pantalla está disponible para administración con sesión activa.</p></section>';
    const owners = ownerUsers();
    const accessByUser = new Map();
    for (const row of state.adminAccess) accessByUser.set(row.usuario_id, [...(accessByUser.get(row.usuario_id) || []), row.consulta]);
    const rows = owners.map(user => {
      const grants = accessByUser.get(user.id) || [];
      return `<tr data-consulta-user data-name="${esc(user.nombre_completo)}" data-email="${esc(user.email)}"><td><input type="checkbox" aria-label="Seleccionar a ${esc(user.nombre_completo)}" data-owner-select></td><td class="main-cell">${esc(user.nombre_completo || 'Sin nombre')}<span class="sub-cell">${esc(user.email || 'Sin correo')}</span></td><td><input type="checkbox" aria-label="Asignar ${labels.solicitudes} a ${esc(user.nombre_completo)}" data-permission="solicitudes" data-user-id="${esc(user.id)}" ${grants.includes('solicitudes') ? 'checked' : ''}></td><td><input type="checkbox" aria-label="Asignar ${labels.novedades} a ${esc(user.nombre_completo)}" data-permission="novedades" data-user-id="${esc(user.id)}" ${grants.includes('novedades') ? 'checked' : ''}></td></tr>`;
    }).join('');
    return `${window.portalAdminHead?.('ADMINISTRACIÓN','Accesos de consulta','Asigna a propietarios acceso de solo lectura a solicitudes de residentes y novedades de portería.') || ''}<section class="panel" data-consulta-admin><div class="panel-title"><h3>Propietarios con acceso</h3><button class="text-link" data-consulta-reload>Actualizar</button></div><p class="muted">Selecciona varios propietarios para asignarles las mismas consultas, o cambia los permisos por persona. Guarda los cambios al terminar.</p>${state.adminError ? `<p class="auth-error">No se pudo cargar la configuración: ${esc(state.adminError)}</p>` : ''}<input class="inline-search consulta-search" type="search" data-consulta-admin-search placeholder="Buscar propietario por nombre o correo"><div class="consulta-bulk"><b>Aplicar a seleccionados:</b><label><input type="checkbox" data-bulk-permission="solicitudes"> Solicitudes y PQRS</label><label><input type="checkbox" data-bulk-permission="novedades"> Novedades de portería</label><button class="btn-secondary" data-consulta-apply>Aplicar</button></div><div class="consulta-table-wrap"><table class="data-table"><thead><tr><th><input type="checkbox" aria-label="Seleccionar todos los propietarios visibles" data-owner-select-all></th><th>Propietario</th><th>Solicitudes y PQRS</th><th>Novedades de portería</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No hay propietarios activos disponibles.</td></tr>'}</tbody></table></div><div class="consulta-actions"><button class="btn-primary" data-consulta-save ${state.adminLoading ? 'disabled' : ''}>Guardar asignaciones</button><span class="muted" data-consulta-status></span></div></section>`;
  }

  const dateValue = value => value ? new Intl.DateTimeFormat('es-CO', { dateStyle:'medium', timeStyle:'short' }).format(new Date(value)) : '—';
  function dataPage(key) {
    const { live, role } = context();
    if (!live || role !== 'residente' || !state.permissions.includes(key)) return '<section class="panel"><p>No tienes asignado este acceso de consulta.</p></section>';
    const records = state.records[key] || [];
    const statusValues = [...new Set(records.map(row => row.estado).filter(Boolean))].sort();
    const typeValues = key === 'solicitudes' ? [...new Set(records.map(row => row.tipo_pqr || row.tipo_pqr_codigo).filter(Boolean))].sort() : [];
    const filterBlock = `<div class="consulta-filters"><input class="inline-search" type="search" data-consulta-search placeholder="Buscar en los registros…"><select class="inline-search" data-consulta-status><option value="">Todos los estados</option>${statusValues.map(v => `<option>${esc(v)}</option>`).join('')}</select>${key === 'solicitudes' ? `<select class="inline-search" data-consulta-type><option value="">Todos los tipos</option>${typeValues.map(v => `<option>${esc(v)}</option>`).join('')}</select>` : ''}<label>Desde <input type="date" data-consulta-from></label><label>Hasta <input type="date" data-consulta-to></label><button class="text-link" data-consulta-reset>Limpiar filtros</button></div>`;
    let cards = records.map(row => {
      const title = row.asunto || row.titulo || row.tipo_pqr || 'Registro';
      const date = row.fecha_creacion || row.creado_en;
      const type = key === 'solicitudes' ? row.tipo_pqr || row.tipo_pqr_codigo || 'Solicitud' : 'Novedad de portería';
      const searchText = [title, type, row.descripcion, row.estado, row.nombre_residente, row.inmueble_identificador, row.ubicacion, row.nombre_registro, row.nombre_atencion, row.respuesta_administracion].join(' ');
      return `<article class="panel consulta-record" data-record data-search="${esc(searchText.toLocaleLowerCase('es-CO'))}" data-status="${esc(row.estado || '')}" data-type="${esc(type)}" data-date="${date ? new Date(date).toISOString().slice(0,10) : ''}"><div class="panel-title"><div><span class="eyebrow">${esc(type)}</span><h3>${esc(title)}</h3></div><span class="badge">${esc(row.estado || 'Sin estado')}</span></div><div class="consulta-details"><span><b>Fecha:</b> ${esc(dateValue(date))}</span>${key === 'solicitudes' ? `<span><b>Residente:</b> ${esc(row.nombre_residente || 'No disponible')}</span><span><b>Inmueble:</b> ${esc(row.inmueble_identificador || 'No asociado')}</span>` : `<span><b>Ubicación:</b> ${esc(row.ubicacion || '—')}</span><span><b>Registró:</b> ${esc(row.nombre_registro || 'No disponible')}</span><span><b>Atendió:</b> ${esc(row.nombre_atencion || '—')}</span>`}</div><p class="consulta-description">${esc(row.descripcion || 'Sin descripción adicional')}</p>${key === 'solicitudes' && row.respuesta_administracion ? `<div class="consulta-response"><b>Respuesta de administración</b><p>${esc(row.respuesta_administracion)}</p></div>` : ''}</article>`;
    }).join('');
    const error = state.error[key];
    const pending = !state.loaded[key] || state.loading[key];
    if (pending) cards = '<section class="panel"><p class="muted">Cargando registros…</p></section>';
    if (error) cards = `<section class="panel"><p class="auth-error">No se pudieron cargar los registros: ${esc(error)}</p></section>`;
    if (!pending && !error && !records.length) cards = '<section class="panel"><p class="muted">No hay registros para consultar.</p></section>';
    return `${window.portalAdminHead?.('CONSULTA','Consulta de '+labels[key].toLowerCase(),'Consulta de solo lectura con filtros para revisar el historial completo.') || ''}${filterBlock}<div class="consulta-records" data-consulta-records>${cards}</div><p class="muted consulta-empty" data-consulta-empty hidden>No hay registros que coincidan con los filtros.</p>`;
  }

  async function loadData(key) {
    if (state.loading[key] || state.loaded[key]) return;
    state.loading[key] = true; state.error[key] = '';
    const rpc = key === 'solicitudes' ? 'app_consulta_solicitudes_asignada' : 'app_consulta_novedades_asignada';
    const { data, error } = await client().rpc(rpc);
    state.loading[key] = false; state.loaded[key] = true;
    if (error) state.error[key] = error.message;
    else state.records[key] = (data || []).map(row => typeof row === 'string' ? JSON.parse(row) : row);
    if (document.querySelector('[data-consulta-records]')) window.portalAdminRender?.();
  }

  function applyFilters(root = document) {
    const records = [...root.querySelectorAll('[data-record]')];
    if (!records.length) return;
    const search = root.querySelector('[data-consulta-search]')?.value.trim().toLocaleLowerCase('es-CO') || '';
    const status = root.querySelector('[data-consulta-status]')?.value || '';
    const type = root.querySelector('[data-consulta-type]')?.value || '';
    const from = root.querySelector('[data-consulta-from]')?.value || '';
    const to = root.querySelector('[data-consulta-to]')?.value || '';
    let visible = 0;
    for (const item of records) {
      const match = item.dataset.search.includes(search) && (!status || item.dataset.status === status) && (!type || item.dataset.type === type) && (!from || item.dataset.date >= from) && (!to || item.dataset.date <= to);
      item.hidden = !match; if (match) visible++;
    }
    const empty = root.querySelector('[data-consulta-empty]'); if (empty) empty.hidden = visible > 0;
  }

  async function saveAssignments() {
    const status = document.querySelector('[data-consulta-status]');
    const checked = [...document.querySelectorAll('[data-consulta-user]')];
    if (!checked.length) return;
    const desired = checked.flatMap(row => [...row.querySelectorAll('[data-permission]')].filter(input => input.checked).map(input => ({ usuario_id: input.dataset.userId, consulta: input.dataset.permission })));
    const existing = state.adminAccess;
    const key = row => `${row.usuario_id}:${row.consulta}`;
    const want = new Set(desired.map(key)), have = new Set(existing.map(key));
    const additions = desired.filter(row => !have.has(key(row))).map(row => ({ ...row, asignado_por: context().profile?.id }));
    const removals = existing.filter(row => !want.has(key(row)));
    if (status) status.textContent = 'Guardando…';
    const db = client();
    let error = null;
    if (additions.length) ({ error } = await db.from('accesos_consulta_usuario').upsert(additions, { onConflict: 'usuario_id,consulta', ignoreDuplicates: true }));
    if (!error && removals.length) for (const row of removals) {
      const result = await db.from('accesos_consulta_usuario').delete().eq('usuario_id', row.usuario_id).eq('consulta', row.consulta);
      if (result.error) { error = result.error; break; }
    }
    if (error) { if (status) status.textContent = `No se guardó: ${error.message}`; return; }
    state.adminAccess = desired; if (status) status.textContent = 'Asignaciones guardadas.';
  }

  document.addEventListener('input', event => { if (event.target.matches('[data-consulta-search]')) applyFilters(); if (event.target.matches('[data-consulta-admin-search]')) { const value = event.target.value.toLocaleLowerCase('es-CO').trim(); document.querySelectorAll('[data-consulta-user]').forEach(row => row.hidden = !`${row.dataset.name} ${row.dataset.email}`.toLocaleLowerCase('es-CO').includes(value)); } });
  document.addEventListener('change', event => { if (event.target.matches('[data-consulta-status],[data-consulta-type],[data-consulta-from],[data-consulta-to]')) applyFilters(); });
  document.addEventListener('click', async event => {
    if (event.target.closest('[data-consulta-reset]')) { document.querySelectorAll('[data-consulta-search],[data-consulta-status],[data-consulta-type],[data-consulta-from],[data-consulta-to]').forEach(input => input.value = ''); applyFilters(); }
    if (event.target.closest('[data-consulta-reload]')) { state.adminLoaded = false; await loadAdmin(); }
    if (event.target.closest('[data-consulta-save]')) await saveAssignments();
    if (event.target.closest('[data-consulta-apply]')) {
      const selected = [...document.querySelectorAll('[data-owner-select]:checked')].map(input => input.closest('[data-consulta-user]'));
      const permissions = [...document.querySelectorAll('[data-bulk-permission]:checked')].map(input => input.dataset.bulkPermission);
      if (!selected.length || !permissions.length) { const status = document.querySelector('[data-consulta-status]'); if (status) status.textContent = 'Selecciona propietarios y al menos una consulta.'; return; }
      for (const row of selected) for (const key of permissions) { const checkbox = row.querySelector(`[data-permission="${key}"]`); if (checkbox) checkbox.checked = true; }
      const status = document.querySelector('[data-consulta-status]'); if (status) status.textContent = `Consultas aplicadas a ${selected.length} propietario(s). Guarda para confirmar.`;
    }
    if (event.target.closest('[data-owner-select-all]')) {
      const selectAll = event.target.closest('[data-owner-select-all]');
      document.querySelectorAll('[data-owner-select]').forEach(input => { if (!input.closest('tr').hidden) input.checked = selectAll.checked; });
    }
  });

  window.portalConsultasConnect = connect;
  window.portalConsultasMenu = menu;
  window.portalConsultaAdminPage = adminPage;
  window.portalConsultaSolicitudesPage = () => dataPage('solicitudes');
  window.portalConsultaNovedadesPage = () => dataPage('novedades');
  window.portalConsultasLoadAdmin = loadAdmin;
  window.portalConsultasLoadSolicitudes = () => loadData('solicitudes');
  window.portalConsultasLoadNovedades = () => loadData('novedades');
})();
