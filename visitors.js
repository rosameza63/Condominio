(() => {
  const state = { rows: [], homes: [], loaded: false, loading: false, channel: null, stream: null, scanTimer: null, error: '', officeMissing: false, accessRows: [], accessError: '', movements: [], movementsError: '', visitorParkings: [], parkingAssignments: [], parkingError: '' };
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const context = () => window.portalAdminContext?.() || { live: false, role: '', profile: null };
  const db = () => window.portalSupabase;
  const notify = message => window.portalAdminNotify?.(message);
  const refresh = () => window.portalAdminRender?.();
  const formatDate = value => value ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es-CO');
  const statusLabel = row => row.revocada_en ? (row.estado === 'Ingresó' ? 'Revocada · aún dentro' : 'Revocada') : row.estado !== 'Ingresó' && row.vence_qr_en && new Date(row.vence_qr_en) <= new Date() ? 'Vencida' : row.tipo_autorizacion === 'Recurrente' && row.estado === 'Salió' ? 'Activa · fuera' : row.estado === 'Pendiente' ? 'Esperado' : row.estado;
  const canShowQr = row => !!row.codigo_qr_token && !row.revocada_en && (row.estado === 'Pendiente' || row.tipo_autorizacion === 'Recurrente') && (!row.vence_qr_en || new Date(row.vence_qr_en) > new Date());
  const historyFor = id => state.movements.filter(item => item.visita_id === id);
  const historyCell = row => { const items = historyFor(row.id); return `<details class="visitor-history"><summary>Historial (${items.length})</summary>${items.length ? `<ol>${items.map(item => `<li>${esc(item.accion)} · ${esc(formatDate(item.fecha_hora))}${item.placa_vehiculo ? ` · Placa ${esc(item.placa_vehiculo)}` : ''}${item.parqueadero_visitante_id ? ` · Cupo ${esc(state.visitorParkings.find(spot => spot.id === item.parqueadero_visitante_id)?.numero || 'asignado')}` : ''}</li>`).join('')}</ol>` : '<small>Sin movimientos registrados aún.</small>'}</details>`; };
  const filterControls = () => `<div class="access-filters"><input class="inline-search" type="search" data-visitor-search placeholder="⌕ Buscar nombre o cédula…"><select class="inline-search" data-visitor-status aria-label="Filtrar por estado"><option value="Todos">Todos los estados</option><option value="Pendiente">Esperado</option><option value="Ingresó">Ingresó</option><option value="Salió">Salió</option></select><select class="inline-search" data-visitor-home aria-label="Filtrar por inmueble"><option value="Todos">Todos los inmuebles</option>${state.homes.map(home => `<option value="${esc(home.identificador)}">${esc(home.identificador)}</option>`).join('')}</select>${context().role === 'vigilante' ? '<input class="inline-search" type="date" data-visitor-date aria-label="Filtrar por fecha de ingreso">' : ''}</div>`;
  function applyFilters() {
    const search = $('[data-visitor-search]'), status = $('[data-visitor-status]'), home = $('[data-visitor-home]'), date = $('[data-visitor-date]');
    if (!search || !status || !home) return;
    let shown = 0;
    document.querySelectorAll('[data-visitor-row]').forEach(row => {
      const text = `${row.dataset.visitorName} ${row.dataset.visitorId}`.toLocaleLowerCase('es-CO');
      const visible = text.includes(search.value.trim().toLocaleLowerCase('es-CO'))
        && (status.value === 'Todos' || row.dataset.visitorStatus === status.value)
        && (home.value === 'Todos' || row.dataset.visitorHome === home.value)
        && (!date?.value || row.dataset.visitorEntryDate === date.value);
      row.hidden = !visible;
      if (visible) shown++;
    });
    const empty = $('[data-visitor-no-results]');
    if (empty) empty.hidden = shown > 0;
  }
  const dateKey = value => {
    if (!value) return '';
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const withFilterData = row => `data-visitor-row data-visitor-name="${esc(row.nombre_visitante)}" data-visitor-id="${esc(row.cedula_visitante || '')}" data-visitor-home="${esc(row.inmueble)}" data-visitor-status="${esc(row.estado)}" data-visitor-entry-date="${esc(dateKey(row.fecha_hora_ingreso))}"`;

  function stopCamera() {
    if (state.scanTimer) clearTimeout(state.scanTimer);
    state.scanTimer = null;
    state.stream?.getTracks().forEach(track => track.stop());
    state.stream = null;
    const video = $('#visitorQrVideo');
    if (video) video.srcObject = null;
  }

  async function load() {
    if (!context().live || state.loading) return;
    state.loading = true;
    state.error = '';
    let query = db().from('registro_visitas')
      .select('id,inmueble_id,nombre_visitante,cedula_visitante,codigo_qr_token,estado,fecha_hora_ingreso,fecha_hora_salida,autorizado_por,vence_qr_en,telefono_residente,tipo_autorizacion,revocada_en,placa_vehiculo')
      .order('fecha_hora_ingreso', { ascending: false });
    let officeHome = null;
    if (context().role === 'administrador') {
      const homes = await db().from('inmuebles').select('id,identificador').order('identificador');
      officeHome = (homes.data || []).find(home => normalize(home.identificador) === 'administracion') || null;
      state.officeMissing = !officeHome;
      state.homes = officeHome ? [officeHome] : [];
      if (officeHome) query = query.eq('inmueble_id', officeHome.id).eq('autorizado_por', context().profile.id);
      else query = null;
      if (homes.error) state.error = homes.error.message;
    }
    const result = query ? await query : { data: [], error: null };
    if (result.error) {
      state.error = result.error.message;
      state.rows = [];
      state.loading = false;
      state.loaded = true;
      refresh();
      return;
    }
    state.rows = result.data || [];
    const homeIds = [...new Set(state.rows.map(row => row.inmueble_id).filter(Boolean))];
    if (context().role === 'residente') {
      const links = await db().from('inmueble_usuarios').select('inmueble_id').eq('usuario_id', context().profile.id);
      for (const link of links.data || []) if (!homeIds.includes(link.inmueble_id)) homeIds.push(link.inmueble_id);
      if (context().profile.inmueble_id && !homeIds.includes(context().profile.inmueble_id)) homeIds.push(context().profile.inmueble_id);
    }
    const homesResult = context().role === 'administrador'
      ? { data: state.homes, error: null }
      : context().role === 'vigilante'
      ? await db().rpc('app_unidades_para_guardia')
      : homeIds.length
        ? await db().from('inmuebles').select('id,identificador').in('id', homeIds)
        : { data: [], error: null };
    state.homes = homesResult.data || [];
    if (context().live) {
      const [spaces, assignments] = await Promise.all([
        db().from('parqueaderos_visitantes').select('id,numero,ubicacion,activo').order('numero'),
        db().from('asignaciones_parqueaderos_visitantes').select('id,parqueadero_id,placa_vehiculo,asignado_en,liberado_en,visita_id,acceso_imprevisto_id').is('liberado_en', null),
      ]);
      state.parkingError = spaces.error?.message || assignments.error?.message || '';
      state.visitorParkings = spaces.data || [];
      state.parkingAssignments = assignments.data || [];
    }
    const homeById = Object.fromEntries(state.homes.map(home => [home.id, home.identificador]));
    state.rows = state.rows.map(row => ({ ...row, inmueble: homeById[row.inmueble_id] || 'Inmueble asociado' }));
    const visitIds = state.rows.map(row => row.id);
    if (visitIds.length) {
      const history = await db().from('registro_visitas_movimientos').select('visita_id,accion,fecha_hora,placa_vehiculo,parqueadero_visitante_id').in('visita_id', visitIds).order('fecha_hora', { ascending: false });
      state.movementsError = history.error?.message || '';
      state.movements = history.data || [];
    } else { state.movements = []; state.movementsError = ''; }
    await loadUnplanned(homeById);
    state.loading = false;
    state.loaded = true;
    refresh();
  }

  async function loadUnplanned(homeById = Object.fromEntries(state.homes.map(home => [home.id, home.identificador]))) {
    const result = await db().from('accesos_imprevistos')
      .select('id,tipo,modo_llegada,inmueble_id,residente_id,residente_nombre,nombre_persona,documento_persona,placa,requiere_ingreso,autorizacion_estado,llegada_en,entrada_en,salida_en,respondido_en')
      .order('llegada_en', { ascending: false });
    state.accessError = result.error?.message || '';
    state.accessRows = (result.data || []).map(row => ({ ...row, inmueble: homeById[row.inmueble_id] || 'Inmueble asociado' }));
    if (context().role === 'administrador') state.accessRows = state.accessRows.filter(row => row.residente_id === context().profile.id);
  }

  async function connect() {
    if (!context().live) return;
    stopCamera();
    if (state.channel) db().removeChannel(state.channel);
    state.loaded = false;
    state.rows = [];
    state.homes = [];
    await load();
    state.channel = db().channel(`visitas-${context().profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'registro_visitas' }, () => { state.loaded = false; load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'parqueaderos_visitantes' }, () => { state.loaded = false; load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'asignaciones_parqueaderos_visitantes' }, () => { state.loaded = false; load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'accesos_imprevistos' }, () => { loadUnplanned().then(refresh); })
      .subscribe();
  }

  function unplannedPanel(role) {
    const error = state.accessError
      ? `<p class="auth-error">No se pudieron cargar las llegadas imprevistas: ${esc(state.accessError)}. Verifica que se haya ejecutado SQL21.</p>` : '';
    if (role === 'residente' || role === 'administrador') {
      const requests = state.accessRows.map(row => `<article class="access-request-card"><div><span class="eyebrow">${esc(row.tipo)} · ${esc(row.autorizacion_estado)}</span><h3>${esc(row.nombre_persona || row.placa || row.tipo)}</h3><p>${esc(row.inmueble)} · Llegó ${esc(formatDate(row.llegada_en))}</p><p>${esc(row.modo_llegada === 'Vehículo' ? `Vehículo ${row.placa || ''}` : `A pie${row.documento_persona ? ` · Cédula ${row.documento_persona}` : ''}`)}</p>${row.entrada_en ? `<small>Entrada: ${esc(formatDate(row.entrada_en))}</small>` : ''}${row.salida_en ? `<small> · Salida: ${esc(formatDate(row.salida_en))}</small>` : ''}</div>${row.autorizacion_estado === 'Pendiente' ? `<div class="access-request-actions"><button class="btn-primary" data-access-answer="yes" data-access-id="${esc(row.id)}">Autorizar</button><button class="btn-secondary" data-access-answer="no" data-access-id="${esc(row.id)}">No autorizar</button></div>` : ''}</article>`).join('');
      return `<section class="panel"><div class="panel-title"><h3>${role === 'administrador' ? 'Solicitudes para la oficina' : 'Solicitudes de acceso'}</h3><button class="text-link" data-visitors-reload>Actualizar</button></div>${error}${requests || (!error ? '<p class="muted">No hay solicitudes recientes.</p>' : '')}</section>`;
    }
    if (role !== 'vigilante') return '';
    const rows = state.accessRows.map(row => {
      const person = row.tipo === 'Taxi' ? `Taxi · ${row.placa}` : row.nombre_persona || row.placa || row.tipo;
      const arrivalLabel = row.tipo === 'Taxi' && !row.requiere_ingreso ? 'Registrar llegada' : 'Registrar entrada';
      const movement = row.autorizacion_estado !== 'Autorizado' ? '—' : !row.entrada_en
        ? `<button class="text-link" data-access-move="in" data-access-id="${esc(row.id)}">${arrivalLabel}</button>`
        : !row.salida_en ? `<button class="text-link" data-access-move="out" data-access-id="${esc(row.id)}">Registrar salida</button>` : 'Completo';
      return `<tr data-access-row data-access-search="${esc(`${person} ${row.documento_persona || ''} ${row.placa || ''} ${row.inmueble} ${row.residente_nombre}`.toLocaleLowerCase('es-CO'))}" data-access-state="${esc(row.autorizacion_estado)}" data-access-date="${esc(dateKey(row.llegada_en))}"><td>${esc(row.tipo)}</td><td class="main-cell">${esc(person)}<span class="sub-cell">${esc(row.documento_persona ? `Cédula ${row.documento_persona}` : row.modo_llegada)}</span></td><td>${esc(row.inmueble)}</td><td>${esc(row.residente_nombre)}</td><td>${esc(formatDate(row.llegada_en))}</td><td><span class="badge ${row.autorizacion_estado === 'Pendiente' ? 'pending' : row.autorizacion_estado === 'Rechazado' ? 'closed' : ''}">${esc(row.autorizacion_estado)}</span></td><td>${movement}</td><td>${row.entrada_en ? esc(formatDate(row.entrada_en)) : '—'}</td><td>${row.salida_en ? esc(formatDate(row.salida_en)) : '—'}</td></tr>`;
    }).join('');
    return `<section class="panel"><div class="panel-title"><h3>Llegadas imprevistas, taxis y domicilios</h3><button class="text-link" data-access-new>＋ Registrar llegada</button></div>${error}<div class="access-filters"><input class="inline-search" type="search" data-access-search placeholder="Buscar persona, placa, inmueble…"><select class="inline-search" data-access-state-filter><option value="">Todos los estados</option><option>Pendiente</option><option>Autorizado</option><option>Rechazado</option></select><input class="inline-search" type="date" data-access-date aria-label="Filtrar por fecha de llegada"><button class="text-link" data-visitors-reload>Actualizar</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tipo</th><th>Persona / vehículo</th><th>Inmueble</th><th>Residente</th><th>Llegada</th><th>Autorización</th><th>Movimiento</th><th>Entrada / llegada</th><th>Salida</th></tr></thead><tbody>${rows || `<tr><td colspan="9" class="empty">No hay llegadas registradas.</td></tr>`}</tbody></table></div></section>`;
  }

  async function openUnplannedForm() {
    let dialog = $('#unplannedAccessDialog');
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.id = 'unplannedAccessDialog'; document.body.append(dialog);
    }
    const homes = state.homes || [];
    dialog.innerHTML = `<form id="unplannedAccessForm"><div class="dialog-head"><div><span class="eyebrow">CONTROL DE ACCESO</span><h2>Registrar llegada</h2></div><button class="icon-button" type="button" data-access-close aria-label="Cerrar">×</button></div><p class="muted">La persona espera en portería hasta que el residente autorice el ingreso. Los taxis que no necesiten entrar al conjunto solo quedan en el registro de entrada y salida.</p><div class="field"><label for="accessType">Tipo de llegada</label><select id="accessType" required><option value="Visita">Visita imprevista</option><option value="Taxi">Taxi</option><option value="Domicilio">Domicilio</option></select></div><div class="field"><label for="accessHome">Inmueble</label><select id="accessHome" required><option value="">Selecciona inmueble</option>${homes.map(home => `<option value="${esc(home.id)}">${esc(home.identificador)}</option>`).join('')}</select></div><div class="field"><label for="accessResident">Residente que recibirá la solicitud</label><select id="accessResident" required disabled><option value="">Selecciona primero el inmueble</option></select></div><div class="field" id="accessModeField"><label for="accessMode">Cómo llega</label><select id="accessMode"><option value="A pie">A pie</option><option value="Vehículo">En vehículo</option></select></div><div class="field" id="accessNameField"><label for="accessName">Nombre de la persona</label><input id="accessName" maxlength="120"></div><div class="field" id="accessDocumentField"><label for="accessDocument">Cédula / documento</label><input id="accessDocument" maxlength="40"></div><div class="field" id="accessPlateField"><label for="accessPlate">Placa del vehículo</label><input id="accessPlate" maxlength="15" autocapitalize="characters"></div><label class="access-checkbox" id="accessInsideField"><input id="accessInside" type="checkbox" checked> El taxi necesita ingresar al conjunto</label><p class="auth-error" id="accessFormError" role="alert" hidden></p><div class="form-actions"><button class="btn-secondary" type="button" data-access-close>Cancelar</button><button class="btn-primary" type="submit">Guardar y avisar</button></div></form>`;
    dialog.querySelectorAll('[data-access-close]').forEach(button => button.onclick = () => dialog.close());
    dialog.querySelector('#accessHome')?.addEventListener('change', event => loadResidentsForHome(event.target.value));
    dialog.querySelector('#accessType')?.addEventListener('change', updateAccessFields);
    dialog.querySelector('#accessMode')?.addEventListener('change', updateAccessFields);
    dialog.querySelector('#unplannedAccessForm')?.addEventListener('submit', createUnplanned);
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    dialog.showModal();
    updateAccessFields();
  }

  function updateAccessFields() {
    const type = $('#accessType')?.value;
    const mode = $('#accessMode')?.value;
    const person = $('#accessNameField'), documentField = $('#accessDocumentField'), plate = $('#accessPlateField'), modeField = $('#accessModeField'), inside = $('#accessInsideField');
    if (!type || !modeField) return;
    const modeNeeded = type === 'Domicilio' || type === 'Visita'; modeField.hidden = !modeNeeded;
    const arrivingOnFoot = modeNeeded && mode === 'A pie';
    const taxi = type === 'Taxi';
    person.hidden = taxi || (type === 'Domicilio' && mode === 'Vehículo');
    documentField.hidden = taxi || (type === 'Domicilio' && mode === 'Vehículo');
    plate.hidden = !(taxi || (modeNeeded && mode === 'Vehículo'));
    inside.hidden = !taxi;
    $('#accessName').required = type === 'Visita' || arrivingOnFoot;
    $('#accessDocument').required = type === 'Visita' || arrivingOnFoot;
    $('#accessPlate').required = taxi || (modeNeeded && mode === 'Vehículo');
  }

  async function loadResidentsForHome(homeId) {
    const select = $('#accessResident'); if (!select) return;
    select.disabled = true; select.innerHTML = '<option value="">Cargando residentes…</option>';
    const { data, error } = await db().rpc('app_residentes_unidad_guardia', { p_inmueble_id: homeId });
    if (error) { select.innerHTML = '<option value="">No se pudieron cargar los residentes</option>'; notify(`No se pudieron consultar los residentes: ${error.message}`); return; }
    select.innerHTML = '<option value="">Selecciona residente</option>' + (data || []).map(row => `<option value="${esc(row.residente_id)}">${esc(row.nombre_completo)}</option>`).join('');
    select.disabled = !(data || []).length;
  }

  async function createUnplanned(event) {
    event.preventDefault();
    const type = $('#accessType').value, mode = type === 'Taxi' ? 'Vehículo' : $('#accessMode').value;
    const params = {
      p_tipo: type, p_modo_llegada: mode, p_inmueble_id: $('#accessHome').value, p_residente_id: $('#accessResident').value,
      p_nombre_persona: $('#accessName').value.trim() || null, p_documento_persona: $('#accessDocument').value.trim() || null,
      p_placa: $('#accessPlate').value.trim() || null, p_requiere_ingreso: type === 'Taxi' ? $('#accessInside').checked : true,
    };
    const { error } = await db().rpc('app_guardia_crear_acceso_imprevisto', params);
    if (error) { const box = $('#accessFormError'); box.textContent = error.message; box.hidden = false; return; }
    $('#unplannedAccessDialog').close();
    await loadUnplanned(); refresh();
    notify(type === 'Taxi' && !params.p_requiere_ingreso ? 'Taxi registrado. Marca su entrada y salida desde la lista.' : 'Llegada registrada; se avisó al residente para que autorice.');
  }

  async function answerAccess(id, approved) {
    const { error } = await db().rpc('app_responder_acceso_imprevisto', { p_acceso_id: id, p_autorizar: approved });
    if (error) { notify(`No se pudo guardar la respuesta: ${error.message}`); return; }
    await loadUnplanned(); refresh(); notify(approved ? 'Ingreso autorizado.' : 'Ingreso no autorizado.');
  }

  async function moveAccess(id, entering) {
    const access = state.accessRows.find(row => row.id === id);
    let parkingId = null;
    if (entering && access?.tipo === 'Visita' && access.modo_llegada === 'Vehículo') {
      const choice = await askParking(access.placa || '', `Entrada de ${access.nombre_persona || 'visitante'}`);
      if (!choice) return;
      parkingId = choice.parkingId;
    }
    const { error } = await db().rpc('app_guardia_registrar_movimiento_acceso', { p_acceso_id: id, p_entrada: entering, p_parqueadero_visitante_id: parkingId });
    if (error) { notify(`No se pudo registrar el movimiento: ${error.message}`); return; }
    await loadUnplanned(); refresh(); notify(entering ? 'Entrada registrada.' : 'Salida registrada.');
  }

  function visitorPage() {
    const role = context().role;
    if (state.loading) return '<section class="panel">Cargando visitantes…</section>';
    if (state.error) return `<section class="panel"><p class="auth-error">No se pudieron cargar los visitantes: ${esc(state.error)}</p><button class="text-link" data-visitors-reload>Intentar de nuevo</button></section>`;
    if (role === 'residente' || role === 'administrador') {
      const rows = state.rows.map(row => `<tr ${withFilterData(row)}><td class="main-cell">${esc(row.nombre_visitante)}<span class="sub-cell">Cédula: ${esc(row.cedula_visitante || '—')} · ${row.tipo_autorizacion === 'Recurrente' ? 'Recurrente' : 'Única'}</span></td><td>${esc(row.inmueble)}</td><td>${esc(row.fecha_hora_ingreso ? formatDate(row.fecha_hora_ingreso) : 'Pendiente de llegada')}</td><td><span class="badge ${row.estado === 'Pendiente' ? 'pending' : row.estado === 'Salió' ? 'closed' : ''}">${esc(statusLabel(row))}</span></td><td>${canShowQr(row) ? `<button class="text-link" data-show-visitor-qr="${esc(row.id)}">${row.tipo_autorizacion === 'Recurrente' ? 'Ver / gestionar QR' : 'Ver / compartir QR'}</button>` : '—'}</td><td>${historyCell(row)}</td></tr>`).join('');
      const content = rows ? rows + '<tr data-visitor-no-results hidden><td colspan="6" class="empty">No se encontraron visitantes con esos filtros.</td></tr>' : rows;
      const listing = table(['Visitante','Inmueble','Último movimiento','Estado','QR / gestión','Historial'], content);
      if (role === 'administrador' && state.officeMissing) return `${window.portalAdminHead('CONTROL DE ACCESO', 'Visitantes de Administración', 'Registra y autoriza las visitas que llegan a la oficina.', '')}<section class="panel"><p class="muted">Primero crea el inmueble <b>Administración</b> desde Inmuebles. Se usará como destino de las visitas y solicitudes dirigidas a la oficina.</p><button class="btn-primary" data-go="inmuebles">Crear inmueble Administración</button></section>`;
      const title = role === 'administrador' ? 'Visitantes de Administración' : 'Mis visitantes';
      const description = role === 'administrador' ? 'Autoriza visitantes, taxis, domicilios y trabajadores para la oficina. El administrador conserva sus demás funciones.' : 'Autoriza una visita y comparte el QR para el ingreso y la salida.';
      return `${window.portalAdminHead('CONTROL DE ACCESO', title, description, '<button class="btn-primary" data-action="visitor">＋ Autorizar visitante</button>')}${unplannedPanel(role)}<section class="panel"><div class="panel-title"><h3>Autorizaciones</h3><button class="text-link" data-visitors-reload>Actualizar</button></div>${filterControls()}${listing}</section>`;
    }
    if (role === 'vigilante') {
      const rows = state.rows.map(row => { const canEnter = !row.revocada_en && (!row.vence_qr_en || new Date(row.vence_qr_en) > new Date()) && (row.estado === 'Pendiente' || (row.tipo_autorizacion === 'Recurrente' && row.estado === 'Salió')); const action = row.estado === 'Ingresó' ? `<button class="text-link" data-visitor-move="${esc(row.id)}">Registrar salida</button>` : canEnter ? `<button class="text-link" data-visitor-move="${esc(row.id)}">Registrar entrada</button>` : '—'; return `<tr ${withFilterData(row)}><td class="main-cell">${esc(row.nombre_visitante)}<span class="sub-cell">Cédula: ${esc(row.cedula_visitante || '—')} · ${row.tipo_autorizacion === 'Recurrente' ? 'Recurrente' : 'Única'}</span></td><td>${esc(row.inmueble)}</td><td>${esc(row.fecha_hora_ingreso ? formatDate(row.fecha_hora_ingreso) : '—')}</td><td><span class="badge ${row.estado === 'Pendiente' ? 'pending' : row.estado === 'Salió' ? 'closed' : ''}">${esc(statusLabel(row))}</span></td><td>${action}</td><td>${historyCell(row)}</td><td>${row.estado === 'Ingresó' && row.telefono_residente ? `<button class="text-link" data-visitor-whatsapp="${esc(row.id)}">Avisar por WhatsApp</button>` : '—'}</td></tr>`; }).join('');
      const content = rows ? rows + '<tr data-visitor-no-results hidden><td colspan="7" class="empty">No se encontraron visitantes con esos filtros.</td></tr>' : rows;
      const listing = table(['Visitante','Inmueble','Última entrada','Estado','Movimiento','Historial','Aviso'], content);
      return `${window.portalAdminHead('CONTROL DE ACCESO', 'Visitantes', 'Escanea el QR para registrar entrada o salida. Si no se puede leer, busca la autorización por nombre o cédula.', '<button class="btn-primary" data-start-visitor-scan>▦ Escanear QR</button>')}${unplannedPanel(role)}${visitorParkingPanel()}<section class="panel visitor-scan-panel"><div class="panel-title"><h3>Registrar ingreso o salida</h3></div><div class="visitor-scan-tools"><button class="btn-secondary" data-start-visitor-scan>Usar cámara</button></div><div class="visitor-scan-camera" id="visitorScanCamera" hidden><video id="visitorQrVideo" playsinline muted></video><p class="muted" id="visitorScanMessage">Enfoca el QR del visitante.</p><button class="text-link" data-stop-visitor-scan>Cancelar cámara</button></div></section><section class="panel"><div class="panel-title"><h3>Visitas autorizadas</h3><button class="text-link" data-visitors-reload>Actualizar</button></div>${filterControls()}<p class="muted">Alternativa si el QR falla: busca al visitante por nombre o cédula y registra su movimiento desde la fila. Solo aparecen autorizaciones registradas.</p>${listing}</section>`;
    }
    const rows = state.rows.map(row => `<tr ${withFilterData(row)}><td class="main-cell">${esc(row.nombre_visitante)}</td><td>${esc(row.inmueble)}</td><td>${esc(formatDate(row.fecha_hora_ingreso))}</td><td>${esc(statusLabel(row))}</td></tr>`).join('');
    const content = rows ? rows + '<tr data-visitor-no-results hidden><td colspan="4" class="empty">No se encontraron visitantes con esos filtros.</td></tr>' : rows;
    const listing = table(['Visitante','Inmueble','Ingreso','Estado'], content);
    return `${window.portalAdminHead('CONTROL DE ACCESO', 'Visitantes', 'Consulta las autorizaciones e ingresos registrados.') }<section class="panel">${filterControls()}${listing}</section>`;
  }

  function table(headers, rows) {
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map(value => `<th>${value}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="empty">Aún no hay registros.</td></tr>`}</tbody></table></div>`;
  }

  async function prepareForm() {
    while (state.loading) await new Promise(resolve => setTimeout(resolve, 40));
    if (!state.loaded) await load();
    const homes = state.homes.length ? state.homes : [];
    const target = $('#formFields');
    target.innerHTML = `<p class="auth-error" id="actionFormError" role="alert" ${state.error || !homes.length ? '' : 'hidden'}>${esc(state.error || (!homes.length ? 'No hay un inmueble asociado a tu perfil. Contacta a administración.' : ''))}</p><div class="field"><label for="field_name">Nombre del visitante</label><input id="field_name" required maxlength="120" placeholder="Nombre completo"></div><div class="field"><label for="field_cedula">Cédula del visitante</label><input id="field_cedula" required maxlength="40" placeholder="Número de identificación"></div><div class="field"><label for="field_visitor_plate">Placa (si viene en vehículo)</label><input id="field_visitor_plate" maxlength="15" autocapitalize="characters" placeholder="Opcional"></div><div class="field"><label for="field_inmueble_id">Inmueble de destino</label><select id="field_inmueble_id" required>${homes.map(home => `<option value="${esc(home.id)}">${esc(home.identificador)}</option>`).join('') || '<option value="">No hay inmuebles asociados</option>'}</select></div><div class="field"><label for="field_tipo_autorizacion">Tipo de autorización</label><select id="field_tipo_autorizacion"><option value="Unica">Visita única</option><option value="Recurrente">Recurrente</option></select><small class="muted">La recurrente permite varias entradas y salidas con el mismo QR hasta que venza o la revoques.</small></div><div class="field"><label for="field_expiry">QR válido hasta</label><input id="field_expiry" type="datetime-local" required></div>`;
    const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
    expiry.setMinutes(expiry.getMinutes() - expiry.getTimezoneOffset());
    $('#field_expiry').value = expiry.toISOString().slice(0, 16);
    $('#field_tipo_autorizacion').addEventListener('change', event => {
      const next = new Date(); next.setDate(next.getDate() + (event.target.value === 'Recurrente' ? 30 : 1));
      next.setMinutes(next.getMinutes() - next.getTimezoneOffset());
      $('#field_expiry').value = next.toISOString().slice(0, 16);
    });
    $('#formTitle').textContent = 'Autorizar visitante';
    $('#formEyebrow').textContent = 'COMPARTE EL QR CON TU VISITANTE';
    $('#submitAction').textContent = 'Generar QR';
  }

  function randomToken() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  }

  async function create() {
    const errorBox = $('#actionFormError');
    const showError = message => { if (errorBox) { errorBox.textContent = message; errorBox.hidden = false; } else notify(message); };
    const name = $('#field_name')?.value.trim();
    const idNumber = $('#field_cedula')?.value.trim();
    const homeId = $('#field_inmueble_id')?.value;
    const expires = $('#field_expiry')?.value;
    const tipoAutorizacion = $('#field_tipo_autorizacion')?.value || 'Unica';
    if (!name || !idNumber || !homeId || !expires) { showError('Completa el nombre, la cédula, el inmueble y la vigencia del QR.'); return; }
    if (new Date(expires) <= new Date()) { showError('La vigencia del QR debe ser una fecha futura.'); return; }
    const token = randomToken();
    const residentPhone = context().profile.telefono || null;
    const payload = { inmueble_id: homeId, nombre_visitante: name, cedula_visitante: idNumber, codigo_qr_token: token, estado: 'Pendiente', autorizado_por: context().profile.id, vence_qr_en: new Date(expires).toISOString(), telefono_residente: residentPhone, tipo_autorizacion: tipoAutorizacion, placa_vehiculo: $('#field_visitor_plate')?.value.trim().toUpperCase() || null };
    const result = await db().from('registro_visitas').insert(payload).select('id,inmueble_id,nombre_visitante,cedula_visitante,codigo_qr_token,estado,fecha_hora_ingreso,fecha_hora_salida,autorizado_por,vence_qr_en,telefono_residente,tipo_autorizacion,revocada_en,placa_vehiculo').single();
    if (result.error) { showError(`No se pudo crear la autorización: ${result.error.message}`); return; }
    const home = state.homes.find(item => item.id === homeId);
    state.rows.unshift({ ...result.data, inmueble: home?.identificador || 'Inmueble asociado' });
    state.loaded = true;
    $('#formDialog').close();
    refresh();
    showQr(result.data.id);
  }

  function showQr(id) {
    const row = state.rows.find(item => item.id === id);
    if (!row) return;
    let dialog = $('#visitorQrDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'visitorQrDialog';
      document.body.append(dialog);
    }
    const recurrent = row.tipo_autorizacion === 'Recurrente';
    const qrInstructions = recurrent ? 'El mismo QR sirve para registrar varias entradas y salidas hasta la fecha de vencimiento.' : 'Este QR permite registrar una entrada y una salida.';
    const management = recurrent && !row.revocada_en ? `<section class="visitor-qr-manage"><label for="visitorExpiryUpdate">Extender vigencia hasta</label><div><input id="visitorExpiryUpdate" type="datetime-local" value="${esc(localDateTime(row.vence_qr_en))}"><button class="btn-secondary" type="button" data-extend-visitor>Guardar nueva fecha</button></div><button class="text-link danger-link" type="button" data-revoke-visitor>Revocar autorización</button></section>` : '';
    dialog.innerHTML = `<div class="dialog-head"><div><span class="eyebrow">PRESENTAR EN PORTERÍA · ${recurrent ? 'RECURRENTE' : 'VISITA ÚNICA'}</span><h2>QR de ${esc(row.nombre_visitante)}</h2></div><button class="icon-button" data-close-visitor-qr aria-label="Cerrar">×</button></div><p class="muted">${esc(row.inmueble)} · Válido hasta ${esc(formatDate(row.vence_qr_en))}. ${qrInstructions}</p><div class="visitor-qr-code" id="visitorQrCanvas"></div><div class="form-actions"><button class="btn-secondary" data-download-visitor-qr>Descargar QR</button><button class="btn-primary" data-share-visitor-qr>Compartir QR</button></div>${management}`;
    dialog.dataset.visitId = row.id;
    dialog.showModal();
    const container = $('#visitorQrCanvas');
    if (typeof window.QRCode !== 'function') {
      container.insertAdjacentHTML('afterend', '<p class="auth-error">No se pudo cargar el generador de QR. Revisa la conexión y vuelve a abrir el código.</p>');
      return;
    }
    new window.QRCode(container, { text: row.codigo_qr_token, width: 280, height: 280, colorDark: '#173b32', colorLight: '#ffffff', correctLevel: window.QRCode.CorrectLevel.M });
  }

  const localDateTime = value => {
    const date = new Date(value || Date.now());
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
  };

  async function manageRecurringAuthorization(action) {
    const id = $('#visitorQrDialog')?.dataset.visitId;
    if (!id) return;
    let expires = null;
    if (action === 'Extender') {
      const value = $('#visitorExpiryUpdate')?.value;
      if (!value || new Date(value) <= new Date()) { notify('Elige una fecha futura para extender la vigencia.'); return; }
      expires = new Date(value).toISOString();
      const row = state.rows.find(item => item.id === id);
      if (row?.vence_qr_en && new Date(expires) <= new Date(row.vence_qr_en)) { notify('La nueva fecha debe ser posterior a la vigencia actual.'); return; }
    } else if (!confirm('¿Revocar esta autorización recurrente? El QR dejará de permitir nuevas entradas.')) return;
    const { error } = await db().rpc('app_gestionar_autorizacion_visitante', { p_visita_id: id, p_accion: action, p_nueva_expiracion: expires });
    if (error) { notify(`No se pudo actualizar la autorización: ${error.message}`); return; }
    $('#visitorQrDialog')?.close();
    state.loaded = false; await load();
    notify(action === 'Extender' ? 'Vigencia del QR extendida.' : 'Autorización recurrente revocada.');
  }

  async function shareQr() {
    const container = $('#visitorQrCanvas');
    const row = state.rows.find(item => item.id === $('#visitorQrDialog')?.dataset.visitId);
    if (!container || !row) return;
    const canvas = container.querySelector('canvas');
    const image = container.querySelector('img');
    const blob = canvas ? await new Promise(resolve => canvas.toBlob(resolve, 'image/png')) : image ? await fetch(image.src).then(response => response.blob()) : null;
    if (!blob) { notify('No se pudo preparar la imagen QR.'); return; }
    const file = new File([blob], `QR-${row.nombre_visitante.replace(/[^a-z0-9_-]/gi, '-')}.png`, { type: 'image/png' });
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ title: `QR de visita para ${row.inmueble}`, text: `Presenta este QR en portería para registrar entrada y salida. Válido hasta ${formatDate(row.vence_qr_en)}.`, files: [file] }); }
      catch (error) { if (error.name !== 'AbortError') notify('No se pudo compartir el QR. Puedes descargarlo y enviarlo por WhatsApp.'); }
    } else downloadQr();
  }

  function downloadQr() {
    const container = $('#visitorQrCanvas');
    if (!container) return;
    const canvas = container.querySelector('canvas');
    const image = container.querySelector('img');
    const link = document.createElement('a');
    link.download = 'QR-visitante.png';
    link.href = canvas ? canvas.toDataURL('image/png') : image?.src || '';
    if (!link.href) { notify('Todavía no se generó el QR.'); return; }
    link.click();
  }

  function tokenValue(value) {
    const text = String(value || '').trim();
    try {
      const url = new URL(text);
      return url.searchParams.get('visita') || url.hash.replace(/^#/, '') || text;
    } catch { return text; }
  }

  async function processAuthorizedVisit(visit) {
    if (!visit) { notify('No se encontró esa autorización. Actualiza la lista.'); return; }
    if (!visit.codigo_qr_token) { notify('No se encontró el QR de esta autorización.'); return; }
    await processToken(visit.codigo_qr_token, visit);
  }

  function freeVisitorParkings() {
    const occupied = new Set(state.parkingAssignments.map(item => item.parqueadero_id));
    return state.visitorParkings.filter(item => item.activo && !occupied.has(item.id));
  }

  function askParking(plate = '', title = 'Registrar entrada de visitante') {
    return new Promise(resolve => {
      let dialog = $('#visitorParkingDialog');
      if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'visitorParkingDialog'; document.body.append(dialog); }
      const free = freeVisitorParkings();
      dialog.innerHTML = `<form id="visitorParkingForm"><div class="dialog-head"><div><span class="eyebrow">CONTROL DE ACCESO</span><h2>${esc(title)}</h2></div><button class="icon-button" type="button" data-parking-cancel aria-label="Cerrar">×</button></div><p class="muted">Registra la placa. Si el vehículo necesita un cupo común, selecciona uno disponible. Si no hay cupos libres, puedes continuar sin asignación.</p><div class="field"><label for="visitorVehiclePlate">Placa del vehículo</label><input id="visitorVehiclePlate" maxlength="15" autocapitalize="characters" value="${esc(plate)}"></div><div class="field"><label for="visitorParkingSpot">Parqueadero de visitantes (opcional)</label><select id="visitorParkingSpot"><option value="">Sin asignar</option>${free.map(item => `<option value="${esc(item.id)}">${esc(item.numero)}${item.ubicacion ? ` · ${esc(item.ubicacion)}` : ''}</option>`).join('')}</select>${!free.length ? '<small class="muted">No hay cupos disponibles activos en este momento.</small>' : ''}</div><p class="auth-error" id="visitorParkingError" hidden></p><div class="form-actions"><button class="btn-secondary" type="button" data-parking-cancel>Cancelar</button><button class="btn-primary" type="submit">Registrar entrada</button></div></form>`;
      const finish = value => { if (dialog.open) dialog.close(); resolve(value); };
      dialog.querySelectorAll('[data-parking-cancel]').forEach(button => button.onclick = () => finish(null));
      dialog.querySelector('#visitorParkingForm').onsubmit = event => {
        event.preventDefault();
        const parkingId = $('#visitorParkingSpot').value;
        const enteredPlate = $('#visitorVehiclePlate').value.trim().toUpperCase();
        if (parkingId && !enteredPlate) { const error = $('#visitorParkingError'); error.textContent = 'Para asignar el cupo debes registrar la placa.'; error.hidden = false; return; }
        finish({ plate: enteredPlate || null, parkingId: parkingId || null });
      };
      dialog.oncancel = event => { event.preventDefault(); finish(null); };
      dialog.showModal();
    });
  }

  function visitorParkingPanel() {
    const free = freeVisitorParkings();
    const rows = state.visitorParkings.map(item => {
      const assignment = state.parkingAssignments.find(row => row.parqueadero_id === item.id);
      return `<tr><td class="main-cell">${esc(item.numero)}<span class="sub-cell">${esc(item.ubicacion || 'Sin ubicación')}</span></td><td><span class="badge ${assignment ? 'pending' : item.activo ? '' : 'closed'}">${assignment ? 'Ocupado' : item.activo ? 'Disponible' : 'Inactivo'}</span></td><td>${assignment ? esc(assignment.placa_vehiculo) : '—'}</td></tr>`;
    }).join('');
    return `<section class="panel"><div class="panel-title"><h3>Parqueaderos para visitantes</h3><span class="badge">${free.length} disponibles</span></div>${state.parkingError ? `<p class="auth-error">No se pudo consultar el inventario: ${esc(state.parkingError)}. Verifica que se haya ejecutado SQL23.</p>` : `<div class="table-wrap"><table class="data-table"><thead><tr><th>Cupo</th><th>Estado</th><th>Placa asignada</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="empty">Administración aún no ha registrado cupos.</td></tr>'}</tbody></table></div>`}</section>`;
  }

  async function processToken(rawValue, visit = null) {
    const token = tokenValue(rawValue);
    if (!token) { notify('Escanea el QR del visitante.'); return; }
    const knownVisit = visit || state.rows.find(row => row.codigo_qr_token === token);
    const entering = knownVisit && (knownVisit.estado === 'Pendiente' || (knownVisit.tipo_autorizacion === 'Recurrente' && knownVisit.estado === 'Salió'));
    let choice = { plate: knownVisit?.placa_vehiculo || null, parkingId: null };
    if (entering) {
      choice = await askParking(knownVisit.placa_vehiculo || '', `Entrada de ${knownVisit.nombre_visitante}`);
      if (!choice) return;
    }
    const result = await db().rpc('app_registrar_movimiento_visitante', { p_codigo_qr_token: token, p_placa_vehiculo: choice?.plate || null, p_parqueadero_visitante_id: choice?.parkingId || null });
    if (result.error) { notify(result.error.message || 'No se pudo registrar el movimiento.'); return; }
    const movement = typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
    state.loaded = false; await load();
    notify(movement?.accion === 'Entrada' ? `Entrada registrada: ${movement.nombre_visitante}. Se avisó al residente.` : `Salida registrada: ${movement?.nombre_visitante || 'Visitante'}.`);
  }

  function renderCurrentPage() {
    const current = context();
    if (current.live && current.role === 'vigilante') refresh();
  }

  async function startCamera() {
    const camera = $('#visitorScanCamera');
    const video = $('#visitorQrVideo');
    camera.hidden = false;
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
      $('#visitorScanMessage').textContent = 'No se puede usar la cámara aquí. Busca la autorización por nombre o cédula en la lista.';
      return;
    }
    try {
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = state.stream;
      await video.play();
      const scan = async () => {
        if (!state.stream) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length) { stopCamera(); await processToken(codes[0].rawValue, state.rows.find(row => row.codigo_qr_token === tokenValue(codes[0].rawValue))); return; }
        } catch { /* La cámara puede no tener un cuadro listo al iniciar. */ }
        state.scanTimer = setTimeout(scan, 300);
      };
      scan();
    } catch (error) {
      $('#visitorScanMessage').textContent = `No se pudo abrir la cámara (${error.message}). Busca la autorización por nombre o cédula en la lista.`;
    }
  }

  function bind() {
    $('[data-visitor-search]')?.addEventListener('input', applyFilters);
    $('[data-visitor-status]')?.addEventListener('change', applyFilters);
    $('[data-visitor-home]')?.addEventListener('change', applyFilters);
    $('[data-visitor-date]')?.addEventListener('change', applyFilters);
    document.querySelectorAll('[data-visitors-reload]').forEach(button => button.onclick = () => { state.loaded = false; load(); });
    document.querySelectorAll('[data-show-visitor-qr]').forEach(button => button.onclick = () => showQr(button.dataset.showVisitorQr));
    document.querySelectorAll('[data-start-visitor-scan]').forEach(button => button.onclick = startCamera);
    document.querySelectorAll('[data-stop-visitor-scan]').forEach(button => button.onclick = stopCamera);
    document.querySelectorAll('[data-visitor-move]').forEach(button => button.onclick = () => processAuthorizedVisit(state.rows.find(row => row.id === button.dataset.visitorMove)));
    document.querySelectorAll('[data-access-new]').forEach(button => button.onclick = openUnplannedForm);
    document.querySelectorAll('[data-access-answer]').forEach(button => button.onclick = () => answerAccess(button.dataset.accessId, button.dataset.accessAnswer === 'yes'));
    document.querySelectorAll('[data-access-move]').forEach(button => button.onclick = () => moveAccess(button.dataset.accessId, button.dataset.accessMove === 'in'));
    $('[data-access-search]')?.addEventListener('input', applyAccessFilters);
    $('[data-access-state-filter]')?.addEventListener('change', applyAccessFilters);
    $('[data-access-date]')?.addEventListener('change', applyAccessFilters);
    $('#accessHome')?.addEventListener('change', event => loadResidentsForHome(event.target.value));
    $('#accessType')?.addEventListener('change', updateAccessFields);
    $('#accessMode')?.addEventListener('change', updateAccessFields);
    $('#unplannedAccessForm')?.addEventListener('submit', createUnplanned);
    document.querySelectorAll('[data-access-close]').forEach(button => button.onclick = () => $('#unplannedAccessDialog')?.close());
    document.querySelectorAll('[data-visitor-whatsapp]').forEach(button => button.onclick = () => {
      const visit = state.rows.find(row => row.id === button.dataset.visitorWhatsapp);
      let phone = String(visit?.telefono_residente || '').replace(/\D/g, '');
      if (!phone) { notify('El residente no tiene un número de celular registrado.'); return; }
      if (phone.length === 10) phone = `57${phone}`;
      const message = `Hola, te informamos que ${visit.nombre_visitante} llegó a portería para visitar ${visit.inmueble}.`;
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    });
  }

  function applyAccessFilters() {
    const search = $('[data-access-search]')?.value.trim().toLocaleLowerCase('es-CO') || '';
    const status = $('[data-access-state-filter]')?.value || '';
    const date = $('[data-access-date]')?.value || '';
    document.querySelectorAll('[data-access-row]').forEach(row => {
      row.hidden = !(row.dataset.accessSearch.includes(search) && (!status || row.dataset.accessState === status) && (!date || row.dataset.accessDate === date));
    });
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-close-visitor-qr]')) $('#visitorQrDialog')?.close();
    if (event.target.closest('[data-download-visitor-qr]')) downloadQr();
    if (event.target.closest('[data-share-visitor-qr]')) shareQr();
    if (event.target.closest('[data-extend-visitor]')) manageRecurringAuthorization('Extender');
    if (event.target.closest('[data-revoke-visitor]')) manageRecurringAuthorization('Revocar');
  });

  window.portalVisitorsPage = visitorPage;
  window.portalVisitorsBind = bind;
  window.portalVisitorsConnect = connect;
  window.portalVisitorsPrepareForm = prepareForm;
  window.portalVisitorCreate = create;
})();
