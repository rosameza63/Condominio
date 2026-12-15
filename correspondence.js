(() => {
  const state = { rows: [], categories: [], homes: [], residents: [], loaded: false, loading: false, error: '', officeMissing: false, officeId: '', channel: null, search: '', status: 'Todos', home: 'Todos', type: 'Todos', from: '', to: '', newOpen: false };
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const ctx = () => window.portalAdminContext?.() || { live: false, role: '', profile: null };
  const db = () => window.portalSupabase;
  const refresh = () => window.portalAdminRender?.();
  const notify = message => window.portalAdminNotify?.(message);
  const dateTime = value => value ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
  const dateKey = value => {
    if (!value) return '';
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const normalize = value => String(value ?? '').toLocaleLowerCase('es-CO').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  async function load(force = false) {
    if (!ctx().live || state.loading || (state.loaded && !force)) return;
    state.loading = true; state.error = '';
    const client = db();
    const [rowsResult, categoriesResult, officeResult] = await Promise.all([
      client.from('correspondencia_porteria').select('*').order('recibido_en', { ascending: false }),
      client.from('correspondencia_porteria_tipos').select('id,nombre,activo').order('nombre'),
      ctx().role === 'administrador' ? client.from('inmuebles').select('id,identificador') : Promise.resolve({ data: [], error: null })
    ]);
    state.loading = false; state.loaded = true;
    if (rowsResult.error) { state.error = rowsResult.error.message; state.rows = []; }
    else state.rows = rowsResult.data || [];
    if (ctx().role === 'administrador') {
      const office = (officeResult.data || []).find(home => normalize(home.identificador) === 'administracion');
      state.officeId = office?.id || '';
      state.officeMissing = !office;
      state.rows = state.rows.filter(row => row.residente_id === ctx().profile.id && row.inmueble_id === state.officeId);
      if (officeResult.error && !state.error) state.error = officeResult.error.message;
    }
    if (categoriesResult.error && !state.error) state.error = categoriesResult.error.message;
    else state.categories = (categoriesResult.data || []).filter(item => ctx().role === 'administrador' || item.activo);
    if (ctx().role === 'vigilante') {
      const homesResult = await client.rpc('app_unidades_para_guardia');
      if (homesResult.error && !state.error) state.error = homesResult.error.message;
      state.homes = homesResult.data || [];
    }
    if (window.portalCurrentPage?.() === 'correspondencia') refresh();
  }

  async function connect() {
    if (!ctx().live) return;
    if (state.channel) db().removeChannel(state.channel);
    state.loaded = false; state.rows = []; state.categories = []; state.homes = [];
    await load(true);
    state.channel = db().channel(`correspondencia-${ctx().profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'correspondencia_porteria' }, () => load(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'correspondencia_porteria_tipos' }, () => load(true))
      .subscribe();
  }

  function filters() {
    const homes = ctx().role === 'administrador' ? [...new Set(state.rows.map(row => row.inmueble_nombre).filter(Boolean))] : state.homes.map(home => home.identificador);
    const types = [...new Set(state.rows.map(row => row.tipo_nombre).filter(Boolean))];
    return `<div class="correspondence-filters"><input class="inline-search" type="search" data-corr-search placeholder="⌕ Buscar residente, inmueble o detalle…" value="${esc(state.search)}"><select class="inline-search" data-corr-status aria-label="Filtrar por estado"><option ${state.status === 'Todos' ? 'selected' : ''}>Todos</option><option ${state.status === 'Pendiente' ? 'selected' : ''}>Pendiente</option><option ${state.status === 'Entregado' ? 'selected' : ''}>Entregado</option></select>${ctx().role !== 'residente' ? `<select class="inline-search" data-corr-home aria-label="Filtrar por inmueble"><option value="Todos">Todos los inmuebles</option>${homes.map(home => `<option ${state.home === home ? 'selected' : ''}>${esc(home)}</option>`).join('')}</select>` : ''}<select class="inline-search" data-corr-type aria-label="Filtrar por tipo"><option value="Todos">Todos los tipos</option>${types.map(type => `<option ${state.type === type ? 'selected' : ''}>${esc(type)}</option>`).join('')}</select><label class="corr-date-filter">Desde <input type="date" data-corr-from value="${esc(state.from)}"></label><label class="corr-date-filter">Hasta <input type="date" data-corr-to value="${esc(state.to)}"></label></div>`;
  }

  function intakeForm() {
    return `<form class="panel corr-intake" data-corr-intake><div class="panel-title"><h3>Registrar correspondencia</h3><button class="text-link" type="button" data-corr-cancel>Cancelar</button></div><p class="auth-error" data-corr-error hidden role="alert"></p><div class="corr-form-grid"><label class="field"><span>Tipo de correspondencia</span><select name="tipo_id" required><option value="">Selecciona el tipo</option>${state.categories.filter(item => item.activo).map(item => `<option value="${esc(item.id)}">${esc(item.nombre)}</option>`).join('')}</select></label><label class="field"><span>Inmueble de destino</span><select name="inmueble_id" data-corr-inmueble required><option value="">Selecciona el inmueble</option>${state.homes.map(home => `<option value="${esc(home.id)}">${esc(home.identificador)}</option>`).join('')}</select></label><label class="field"><span>Persona que recibe</span><select name="residente_id" data-corr-residente required disabled><option value="">Primero selecciona el inmueble</option></select></label><label class="field"><span>Remitente / transportadora</span><input name="remitente" maxlength="160" placeholder="Ej. Servientrega, empresa de servicios" required></label><label class="field"><span>Guía o referencia (opcional)</span><input name="referencia" maxlength="120" placeholder="Número de guía o referencia"></label><label class="field corr-detail"><span>Detalle (opcional)</span><textarea name="detalle" maxlength="500" placeholder="Descripción breve del paquete, recibo o documento"></textarea></label></div><div class="form-actions"><button class="btn-primary" type="submit">Guardar y avisar a la persona</button></div></form>`;
  }

  function history() {
    const role = ctx().role;
    const visibleRows = state.rows.filter(row => {
      const search = normalize(state.search);
      const text = normalize([row.tipo_nombre, row.remitente, row.referencia, row.detalle, row.residente_nombre, row.inmueble_nombre].join(' '));
      const day = dateKey(row.recibido_en);
      return (!search || text.includes(search)) && (state.status === 'Todos' || row.estado === state.status)
        && (state.home === 'Todos' || row.inmueble_nombre === state.home)
        && (state.type === 'Todos' || row.tipo_nombre === state.type)
        && (!state.from || day >= state.from) && (!state.to || day <= state.to);
    });
    const rows = visibleRows.map(row => `<tr data-corr-row><td class="main-cell">${esc(row.tipo_nombre)}<span class="sub-cell">${esc(row.remitente)}${row.referencia ? ` · Ref. ${esc(row.referencia)}` : ''}${row.detalle ? ` · ${esc(row.detalle)}` : ''}</span></td>${role === 'residente' ? '' : `<td>${esc(row.residente_nombre)}<span class="sub-cell">${esc(row.inmueble_nombre)}</span></td>`}<td>${esc(dateTime(row.recibido_en))}</td><td><span class="badge ${row.estado === 'Pendiente' ? 'pending' : ''}">${esc(row.estado)}</span>${row.entregado_en ? `<span class="sub-cell">${esc(dateTime(row.entregado_en))}</span>` : ''}</td>${role === 'vigilante' ? `<td>${row.estado === 'Pendiente' ? `<button class="text-link" data-corr-deliver="${esc(row.id)}">Registrar entrega</button>` : '—'}</td>` : ''}</tr>`).join('');
    const headers = role === 'residente' ? ['Correspondencia','Recibido','Estado'] : role === 'vigilante' ? ['Correspondencia','Residente / inmueble','Recibido','Estado','Acción'] : ['Correspondencia','Residente / inmueble','Recibido','Estado'];
    const empty = `<tr><td colspan="${headers.length}" class="empty">${state.rows.length ? 'No hay registros que coincidan con los filtros.' : 'Aún no hay correspondencia registrada.'}</td></tr>`;
    return `<section class="panel"><div class="panel-title"><h3>Historial de correspondencia</h3><button class="text-link" data-corr-reload>Actualizar</button></div>${filters()}<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map(header => `<th>${header}</th>`).join('')}</tr></thead><tbody>${rows || empty}</tbody></table></div></section>`;
  }

  function typesAdmin() {
    if (ctx().role !== 'administrador') return '';
    const rows = state.categories.map(item => `<tr><td class="main-cell">${esc(item.nombre)}</td><td><span class="badge ${item.activo ? '' : 'closed'}">${item.activo ? 'Activo' : 'Inactivo'}</span></td><td><button class="text-link" data-corr-rename="${esc(item.id)}">Cambiar nombre</button><button class="text-link" data-corr-toggle="${esc(item.id)}" data-next-active="${!item.activo}">${item.activo ? 'Desactivar' : 'Activar'}</button></td></tr>`).join('');
    return `<section class="panel"><div class="panel-title"><h3>Tipos de correspondencia</h3></div><form class="corr-type-form" data-corr-type-form><input class="inline-search" name="nombre" maxlength="80" placeholder="Ej. Recibo de servicios públicos" required><button class="btn-secondary" type="submit">Agregar tipo</button></form><div class="table-wrap"><table class="data-table"><thead><tr><th>Tipo</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="empty">No hay tipos configurados.</td></tr>'}</tbody></table></div></section>`;
  }

  function page() {
    if (!ctx().live) return `${window.portalAdminHead('PORTERÍA Y COMUNIDAD', 'Correspondencia', 'Registro de paquetes, recibos de servicios públicos, papelería y otros documentos.')}<section class="panel"><p class="muted">Inicia sesión con una cuenta real para consultar o registrar correspondencia. Esta opción requiere la migración de Supabase 14.</p></section>`;
    const role = ctx().role, guard = role === 'vigilante', admin = role === 'administrador';
    const title = guard ? 'Correspondencia recibida' : admin ? 'Correspondencia de Administración' : 'Mi correspondencia';
    const desc = guard ? 'Registra lo que llega a portería y consulta el historial por residente, inmueble, tipo o fecha.' : admin ? 'Consulta la correspondencia que portería recibe para la oficina y configura los tipos.' : 'Consulta los paquetes, recibos y documentos que portería ha recibido para ti.';
    const actions = guard ? '<button class="btn-primary" data-corr-new>＋ Registrar paquete o documento</button>' : '<button class="btn-secondary" data-corr-reload>Actualizar</button>';
    if (state.loading) return `${window.portalAdminHead('PORTERÍA Y COMUNIDAD', title, desc, actions)}<section class="panel"><p class="muted">Cargando historial…</p></section>`;
    const err = state.error ? `<p class="auth-error">No se pudo cargar la correspondencia: ${esc(state.error)}. Confirma que se haya ejecutado <code>sql/14_correspondencia_porteria.sql</code>.</p>` : '';
    const officeHint = admin && state.officeMissing ? '<section class="panel"><p class="muted">Para recibir correspondencia, primero crea el inmueble <b>Administración</b> desde Inmuebles.</p><button class="btn-secondary" data-go="inmuebles">Ir a Inmuebles</button></section>' : '';
    return `${window.portalAdminHead('PORTERÍA Y COMUNIDAD', title, desc, actions)}${err}${officeHint}${guard && state.newOpen ? intakeForm() : ''}${history()}${typesAdmin()}`;
  }

  function bind() {
    document.querySelectorAll('[data-corr-new],[data-correspondence-new]').forEach(button => button.onclick = () => { state.newOpen = true; window.portalAdminGo?.('correspondencia'); refresh(); });
    document.querySelectorAll('[data-corr-cancel]').forEach(button => button.onclick = () => { state.newOpen = false; refresh(); });
    document.querySelectorAll('[data-corr-reload]').forEach(button => button.onclick = () => load(true));
    document.querySelectorAll('[data-corr-status]').forEach(input => input.onchange = () => { state.status = input.value; refresh(); });
    document.querySelectorAll('[data-corr-home]').forEach(input => input.onchange = () => { state.home = input.value; refresh(); });
    document.querySelectorAll('[data-corr-type]').forEach(input => input.onchange = () => { state.type = input.value; refresh(); });
    document.querySelectorAll('[data-corr-from]').forEach(input => input.onchange = () => { state.from = input.value; refresh(); });
    document.querySelectorAll('[data-corr-to]').forEach(input => input.onchange = () => { state.to = input.value; refresh(); });
    document.querySelectorAll('[data-corr-search]').forEach(input => input.oninput = () => { state.search = input.value; const term = normalize(state.search); document.querySelectorAll('[data-corr-row]').forEach(row => { row.hidden = term && !normalize(row.textContent).includes(term); }); });
    document.querySelectorAll('[data-corr-inmueble]').forEach(input => input.onchange = async () => {
      const target = $('[data-corr-residente]'); if (!target) return;
      target.disabled = true; target.innerHTML = '<option value="">Cargando residentes…</option>';
      const { data, error } = await db().rpc('app_residentes_correspondencia', { p_inmueble_id: input.value });
      if (error) { target.innerHTML = '<option value="">No se pudieron cargar los residentes</option>'; showIntakeError(error.message); return; }
      state.residents = data || [];
      target.innerHTML = `<option value="">Selecciona el residente</option>${state.residents.map(person => `<option value="${esc(person.usuario_id)}">${esc(person.nombre_completo)}</option>`).join('')}`;
      target.disabled = !state.residents.length;
      if (!state.residents.length) showIntakeError('Este inmueble no tiene residentes vinculados.');
    });
    document.querySelectorAll('[data-corr-intake]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const values = new FormData(form);
      const payload = { p_inmueble_id: values.get('inmueble_id'), p_residente_id: values.get('residente_id'), p_tipo_id: values.get('tipo_id'), p_remitente: String(values.get('remitente') || '').trim(), p_referencia: String(values.get('referencia') || '').trim() || null, p_detalle: String(values.get('detalle') || '').trim() || null };
      const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
      const { error } = await db().rpc('app_registrar_correspondencia', payload);
      submit.disabled = false;
      if (error) { showIntakeError(error.message); return; }
      state.newOpen = false; state.loaded = false; await load(true); notify('Correspondencia registrada y aviso enviado a la persona.');
    });
    document.querySelectorAll('[data-corr-deliver]').forEach(button => button.onclick = async () => {
      if (!confirm('¿Confirmas que el residente recibió esta correspondencia?')) return;
      button.disabled = true;
      const { error } = await db().rpc('app_entregar_correspondencia', { p_correspondencia_id: button.dataset.corrDeliver });
      if (error) { button.disabled = false; notify(`No se pudo registrar la entrega: ${error.message}`); return; }
      state.loaded = false; await load(true); notify('Entrega registrada.');
    });
    document.querySelectorAll('[data-corr-type-form]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const nombre = String(new FormData(form).get('nombre') || '').trim(); if (!nombre) return;
      const { error } = await db().from('correspondencia_porteria_tipos').insert({ nombre, creado_por: ctx().profile.id });
      if (error) { notify(`No se pudo agregar el tipo: ${error.message}`); return; }
      state.loaded = false; await load(true); notify('Tipo de correspondencia agregado.');
    });
    document.querySelectorAll('[data-corr-rename]').forEach(button => button.onclick = async () => {
      const item = state.categories.find(category => category.id === button.dataset.corrRename); if (!item) return;
      const nombre = prompt('Nuevo nombre del tipo de correspondencia:', item.nombre); if (nombre === null || !nombre.trim()) return;
      const { error } = await db().from('correspondencia_porteria_tipos').update({ nombre: nombre.trim() }).eq('id', item.id);
      if (error) { notify(`No se pudo cambiar el nombre: ${error.message}`); return; }
      state.loaded = false; await load(true); notify('Nombre actualizado.');
    });
    document.querySelectorAll('[data-corr-toggle]').forEach(button => button.onclick = async () => {
      const item = state.categories.find(category => category.id === button.dataset.corrToggle); if (!item) return;
      const { error } = await db().from('correspondencia_porteria_tipos').update({ activo: button.dataset.nextActive === 'true' }).eq('id', item.id);
      if (error) { notify(`No se pudo actualizar el tipo: ${error.message}`); return; }
      state.loaded = false; await load(true); notify('Estado del tipo actualizado.');
    });
  }

  function showIntakeError(message) { const box = $('[data-corr-error]'); if (box) { box.textContent = `No se pudo guardar: ${message}`; box.hidden = false; } }
  window.portalCorrespondencePage = page;
  window.portalCorrespondenceBind = bind;
  window.portalCorrespondenceConnect = connect;
  window.portalCorrespondenceLoad = () => load();
  window.portalCorrespondenceOpenNew = () => { state.newOpen = true; window.portalAdminGo?.('correspondencia'); refresh(); };
})();
