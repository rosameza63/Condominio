(() => {
  const BUCKET = 'documentos-residentes';
  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  const ACCEPTED_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png']);
  const state = { documents: [], submissions: [], users: [], loading: false, loaded: false, error: '', selectedDocumentId: '', search: '', status: 'Todos' };
  const ctx = () => window.portalAdminContext?.() || { live: false, role: '', profile: null };
  const db = () => window.portalSupabase;
  const refresh = () => window.portalAdminRender?.();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const formatDate = value => value ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`)) : 'Sin fecha límite';
  const formatDateTime = value => value ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
  const extension = fileName => String(fileName || '').split('.').pop().toLowerCase();
  const contentType = file => file.type || ({ pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[extension(file.name)] || 'application/octet-stream');
  const validateFile = file => {
    if (!file) return 'Selecciona un archivo.';
    if (!ACCEPTED_EXTENSIONS.has(extension(file.name))) return 'Usa PDF, Word, Excel o una imagen JPG/PNG.';
    if (file.size > MAX_FILE_SIZE) return 'El archivo supera el máximo de 10 MB.';
    return '';
  };

  async function load(force = false) {
    if (!ctx().live || !['administrador', 'residente'].includes(ctx().role) || state.loading || (state.loaded && !force)) return;
    state.loading = true; state.error = '';
    const client = db();
    const documentsResult = await client.from('documentos_residentes')
      .select('id,titulo,descripcion,modalidad,archivo_nombre,archivo_ruta,fecha_limite,activo,creado_en')
      .order('creado_en', { ascending: false });
    let submissionsResult = { data: [], error: null }, usersResult = { data: [], error: null };
    if (!documentsResult.error) {
      let query = client.from('documentos_diligenciados')
        .select('id,documento_id,usuario_id,archivo_nombre,archivo_ruta,entregado_en');
      if (ctx().role === 'residente') query = query.eq('usuario_id', ctx().profile?.id);
      submissionsResult = await query.order('entregado_en', { ascending: false });
      if (ctx().role === 'administrador' && !submissionsResult.error) {
        usersResult = await client.from('usuarios').select('id,nombre_completo,email').eq('rol', 'Residente');
      }
    }
    state.loading = false; state.loaded = true;
    if (documentsResult.error) { state.error = documentsResult.error.message; state.documents = []; }
    else state.documents = documentsResult.data || [];
    if (submissionsResult.error && !state.error) state.error = submissionsResult.error.message;
    state.submissions = submissionsResult.data || [];
    if (usersResult.error && !state.error) state.error = usersResult.error.message;
    state.users = usersResult.data || [];
    if (window.portalCurrentPage?.() === 'documentos') refresh();
  }

  function page() {
    if (!ctx().live) return `${window.portalAdminHead('COMUNIDAD', 'Documentos', 'Consulta y descarga formatos compartidos por la administración.')}<section class="panel"><p class="muted">Inicia sesión con una cuenta real para consultar los documentos de Supabase.</p></section>`;
    if (state.loading) return `${window.portalAdminHead('COMUNIDAD', 'Documentos', 'Formatos y documentos del conjunto.') }<section class="panel"><p class="muted">Cargando documentos…</p></section>`;
    const admin = ctx().role === 'administrador';
    const actions = admin ? '<button class="btn-primary" data-doc-new>＋ Cargar documento</button><button class="btn-secondary" data-doc-reload>Actualizar</button>' : '<button class="btn-secondary" data-doc-reload>Actualizar</button>';
    const heading = window.portalAdminHead('COMUNIDAD', 'Documentos', admin ? 'Publica formatos para consulta o diligenciamiento de los residentes.' : 'Descarga los formatos de administración y entrega los que debas diligenciar.', actions);
    if (admin) {
      const visible = state.documents;
      const rows = visible.map(doc => {
        const count = state.submissions.filter(item => item.documento_id === doc.id).length;
        const searchText = `${doc.titulo} ${doc.descripcion || ''} ${doc.archivo_nombre}`.toLocaleLowerCase('es-CO');
        const hasSubmissions = count > 0;
        return `<tr data-doc-filter-row data-doc-search-text="${esc(searchText)}" data-doc-active="${doc.activo}"><td class="main-cell">${esc(doc.titulo)}<span class="sub-cell">${esc(doc.descripcion || 'Sin descripción')}</span></td><td>${doc.modalidad === 'diligenciar' ? 'Diligenciar y entregar' : 'Solo consulta'}</td><td>${doc.fecha_limite ? esc(formatDate(doc.fecha_limite)) : '—'}</td><td>${doc.modalidad === 'diligenciar' ? `${count} entrega(s)` : '—'}</td><td>${doc.activo ? '<span class="badge">Visible</span>' : '<span class="badge closed">Oculto</span>'}</td><td><button class="text-link" data-doc-download="${esc(doc.id)}">Ver documento</button><button class="text-link" data-doc-edit="${esc(doc.id)}">Editar</button>${doc.modalidad === 'diligenciar' || hasSubmissions ? `<button class="text-link" data-doc-submissions="${esc(doc.id)}">Ver entregas</button>` : ''}<button class="text-link" data-doc-toggle="${esc(doc.id)}" data-doc-next="${doc.activo ? 'false' : 'true'}">${doc.activo ? 'Ocultar a residentes' : 'Mostrar a residentes'}</button></td></tr>`;
      }).join('');
      const selected = state.documents.find(doc => doc.id === state.selectedDocumentId);
      const selectedSubmissions = selected ? state.submissions.filter(item => item.documento_id === selected.id).map(item => {
        const user = state.users.find(person => person.id === item.usuario_id);
        return `<tr><td class="main-cell">${esc(user?.nombre_completo || 'Residente')}<span class="sub-cell">${esc(user?.email || '')}</span></td><td>${esc(item.archivo_nombre)}</td><td>${esc(formatDateTime(item.entregado_en))}</td><td><button class="text-link" data-doc-submission-download="${esc(item.id)}">Descargar</button></td></tr>`;
      }).join('') : '';
      return `${heading}${state.error ? `<p class="auth-error">No se pudieron cargar todos los documentos: ${esc(state.error)}</p>` : ''}<section class="panel"><div class="panel-title"><h3>Documentos</h3><span class="doc-count">${visible.length} documento(s)</span></div><div class="doc-filters"><input class="inline-search" type="search" data-doc-search placeholder="⌕ Buscar documento…" value="${esc(state.search)}"><select class="inline-search" data-doc-status aria-label="Filtrar documentos"><option ${state.status === 'Todos' ? 'selected' : ''}>Todos</option><option value="Activos" ${state.status === 'Activos' ? 'selected' : ''}>Visibles</option><option value="Archivados" ${state.status === 'Archivados' ? 'selected' : ''}>Ocultos</option></select></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Documento</th><th>Uso</th><th>Fecha límite</th><th>Entregas</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>${rows}<tr data-doc-no-results hidden><td colspan="6" class="empty">No hay documentos que coincidan con esos filtros.</td></tr></tbody></table></div></section>${selected ? `<section class="panel doc-submissions"><div class="panel-title"><h3>Entregas · ${esc(selected.titulo)}</h3><button class="text-link" data-doc-submissions-close>Cerrar</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Residente</th><th>Archivo</th><th>Fecha de entrega</th><th>Acción</th></tr></thead><tbody>${selectedSubmissions || '<tr><td colspan="4" class="empty">Aún no se han recibido entregas.</td></tr>'}</tbody></table></div></section>` : ''}`;
    }
    const docs = state.documents.filter(doc => doc.activo).map(doc => {
      const submission = state.submissions.find(item => item.documento_id === doc.id);
      const isForm = doc.modalidad === 'diligenciar';
      const overdue = isForm && doc.fecha_limite && doc.fecha_limite < new Date().toISOString().slice(0, 10);
      const searchText = `${doc.titulo} ${doc.descripcion || ''} ${doc.archivo_nombre}`.toLocaleLowerCase('es-CO');
      return `<article class="doc-card" data-doc-filter-card data-doc-search-text="${esc(searchText)}" data-doc-delivered="${!!submission}"><div class="doc-icon" aria-hidden="true">${isForm ? '✎' : '▤'}</div><div class="doc-card-body"><div class="doc-card-top"><span class="eyebrow">${isForm ? 'DILIGENCIAR Y ENTREGAR' : 'SOLO CONSULTA'}</span>${isForm ? `<span class="badge ${submission ? '' : overdue ? 'closed' : 'pending'}">${submission ? 'Entregado' : overdue ? 'Vencido' : 'Pendiente'}</span>` : ''}</div><h3>${esc(doc.titulo)}</h3><p>${esc(doc.descripcion || 'Documento compartido por la administración.')}</p><small>Archivo: ${esc(doc.archivo_nombre)}${doc.fecha_limite ? ` · Fecha límite: ${esc(formatDate(doc.fecha_limite))}` : ''}</small><div class="doc-card-actions"><button class="btn-secondary" data-doc-download="${esc(doc.id)}">Ver documento</button>${isForm && !overdue ? `<form class="doc-submit-form" data-doc-submit-form="${esc(doc.id)}"><label class="doc-file-label">${submission ? 'Elegir versión actualizada' : 'Seleccionar archivo diligenciado'}<input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" required></label><button class="btn-primary" type="submit">${submission ? 'Reemplazar entrega' : 'Entregar documento'}</button></form>` : ''}${submission ? `<button class="text-link" data-doc-submission-download="${esc(submission.id)}">Ver mi entrega</button><small class="doc-submitted-date">Entregado ${esc(formatDateTime(submission.entregado_en))}</small>` : ''}</div></div></article>`;
    }).join('');
    return `${heading}${state.error ? `<p class="auth-error">No se pudieron cargar todos los documentos: ${esc(state.error)}</p>` : ''}<section class="panel"><div class="doc-filters"><input class="inline-search" type="search" data-doc-search placeholder="⌕ Buscar documento…" value="${esc(state.search)}"><select class="inline-search" data-doc-status aria-label="Filtrar por estado"><option ${state.status === 'Todos' ? 'selected' : ''}>Todos</option><option ${state.status === 'Pendientes' ? 'selected' : ''}>Pendientes</option><option ${state.status === 'Entregados' ? 'selected' : ''}>Entregados</option></select></div><div class="doc-list">${docs}<div class="doc-empty" data-doc-no-results ${docs ? 'hidden' : ''}><b>No hay documentos que coincidan</b><p>Prueba con otro filtro o vuelve más tarde.</p></div></div></section>`;
  }

  async function download(path) {
    const popup = window.open('about:blank', '_blank');
    const { data, error } = await db().storage.from(BUCKET).createSignedUrl(path, 90);
    if (error) { popup?.close(); window.portalAdminNotify?.(`No se pudo abrir el archivo: ${error.message}`); return; }
    if (popup) { popup.opener = null; popup.location = data.signedUrl; }
    else window.location.assign(data.signedUrl);
  }

  function applyFilters() {
    const query = state.search.trim().toLocaleLowerCase('es-CO');
    let shown = 0;
    if (ctx().role === 'administrador') {
      document.querySelectorAll('[data-doc-filter-row]').forEach(row => {
        const activeMatches = state.status === 'Todos' || (state.status === 'Activos' ? row.dataset.docActive === 'true' : row.dataset.docActive === 'false');
        row.hidden = !activeMatches || !row.dataset.docSearchText.includes(query);
        if (!row.hidden) shown++;
      });
      const empty = document.querySelector('[data-doc-no-results]'); if (empty) empty.hidden = shown > 0;
    } else {
      document.querySelectorAll('[data-doc-filter-card]').forEach(card => {
        const statusMatches = state.status === 'Todos' || (state.status === 'Entregados' ? card.dataset.docDelivered === 'true' : card.dataset.docDelivered === 'false');
        card.hidden = !statusMatches || !card.dataset.docSearchText.includes(query);
        if (!card.hidden) shown++;
      });
      const empty = document.querySelector('[data-doc-no-results]'); if (empty) empty.hidden = shown > 0;
    }
    const count = document.querySelector('.doc-count'); if (count) count.textContent = `${shown} documento(s)`;
  }

  function openUploadDialog(doc = null) {
    const dialog = document.getElementById('adminDataDialog');
    if (!dialog) return;
    const editing = !!doc;
    dialog.innerHTML = `<div class="dialog-head"><div><span class="eyebrow">BIBLIOTECA DE DOCUMENTOS</span><h2>${editing ? 'Editar documento' : 'Cargar documento'}</h2></div><button class="icon-button" type="button" data-doc-dialog-close aria-label="Cerrar">×</button></div><p class="muted">${editing ? 'Actualiza los datos del registro. Si seleccionas un archivo nuevo, reemplazará el actual.' : 'El archivo será privado y quedará disponible según el uso que elijas.'} PDF, Word, Excel o imagen; máximo 10 MB.</p><form class="doc-admin-form" data-doc-admin-form="${esc(doc?.id || '')}"><div class="field"><label for="docTitle">Nombre del documento</label><input id="docTitle" name="titulo" maxlength="120" required placeholder="Ej. Actualización de datos del residente" value="${esc(doc?.titulo || '')}"></div><div class="field"><label for="docDescription">Instrucciones para el residente (opcional)</label><textarea id="docDescription" name="descripcion" maxlength="500" placeholder="Indica qué debe hacer">${esc(doc?.descripcion || '')}</textarea></div><div class="field"><label for="docMode">¿Cómo lo usará el residente?</label><select id="docMode" name="modalidad"><option value="consulta" ${doc?.modalidad === 'consulta' ? 'selected' : ''}>Solo consulta</option><option value="diligenciar" ${doc?.modalidad === 'diligenciar' ? 'selected' : ''}>Diligenciar y entregar</option></select></div><div class="field"><label for="docDueDate">Fecha límite (opcional)</label><input id="docDueDate" name="fecha_limite" type="date" value="${esc(doc?.fecha_limite || '')}"></div><div class="field"><label for="docFile">${editing ? 'Reemplazar archivo (opcional)' : 'Archivo'}</label>${editing ? `<small class="muted">Archivo actual: ${esc(doc.archivo_nombre)}</small>` : ''}<input id="docFile" name="archivo" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" ${editing ? '' : 'required'}></div><p class="auth-error" data-doc-form-error hidden></p><div class="form-actions"><button class="btn-secondary" type="button" data-doc-dialog-close>Cancelar</button><button class="btn-primary" type="submit">${editing ? 'Guardar cambios' : 'Publicar documento'}</button></div></form>`;
    dialog.showModal();
  }

  async function saveDocument(form) {
    const errorBox = form.querySelector('[data-doc-form-error]');
    const button = form.querySelector('[type="submit"]');
    const documentId = form.dataset.docAdminForm;
    const existing = documentId ? state.documents.find(item => item.id === documentId) : null;
    const file = form.elements.archivo.files[0] || null;
    if (documentId && !existing) { errorBox.textContent = 'No se encontró el documento para editar. Actualiza la lista e inténtalo de nuevo.'; errorBox.hidden = false; return; }
    if (!existing && !file) { errorBox.textContent = 'Selecciona un archivo.'; errorBox.hidden = false; return; }
    if (file) { const problem = validateFile(file); if (problem) { errorBox.textContent = problem; errorBox.hidden = false; return; } }
    const title = form.elements.titulo.value.trim();
    const mode = form.elements.modalidad.value;
    if (!title || !['consulta', 'diligenciar'].includes(mode)) { errorBox.textContent = 'Completa el nombre y el uso del documento.'; errorBox.hidden = false; return; }
    button.disabled = true; button.textContent = existing ? 'Guardando…' : 'Publicando…'; errorBox.hidden = true;
    const client = db(), id = existing?.id || crypto.randomUUID();
    let path = existing?.archivo_ruta || '';
    if (file) {
      path = `formatos/${id}/${crypto.randomUUID()}.${extension(file.name)}`;
      const { error: uploadError } = await client.storage.from(BUCKET).upload(path, file, { contentType: contentType(file), upsert: false });
      if (uploadError) { errorBox.textContent = `No se pudo cargar el archivo: ${uploadError.message}`; errorBox.hidden = false; button.disabled = false; button.textContent = existing ? 'Guardar cambios' : 'Publicar documento'; return; }
    }
    const values = { titulo: title, descripcion: form.elements.descripcion.value.trim() || null, modalidad: mode, archivo_nombre: file?.name || existing.archivo_nombre, archivo_ruta: path, fecha_limite: form.elements.fecha_limite.value || null };
    const result = existing
      ? await client.from('documentos_residentes').update(values).eq('id', id)
      : await client.from('documentos_residentes').insert({ id, ...values, creado_por: ctx().profile.id });
    if (result.error) {
      if (file) await client.storage.from(BUCKET).remove([path]);
      errorBox.textContent = `No se pudieron guardar los cambios: ${result.error.message}`; errorBox.hidden = false; button.disabled = false; button.textContent = existing ? 'Guardar cambios' : 'Publicar documento'; return;
    }
    let cleanupFailed = false;
    if (file && existing?.archivo_ruta) {
      const { error } = await client.storage.from(BUCKET).remove([existing.archivo_ruta]);
      cleanupFailed = !!error;
    }
    document.getElementById('adminDataDialog').close();
    window.portalAdminNotify?.(cleanupFailed ? 'Cambios guardados; no se pudo retirar el archivo anterior.' : existing ? 'Documento actualizado.' : 'Documento publicado para los residentes.');
    await load(true);
  }

  async function submitResidentFile(form) {
    const docId = form.dataset.docSubmitForm, file = form.querySelector('input[type="file"]').files[0];
    const problem = validateFile(file);
    if (problem) { window.portalAdminNotify?.(problem); return; }
    const doc = state.documents.find(item => item.id === docId && item.activo && item.modalidad === 'diligenciar');
    if (!doc) { window.portalAdminNotify?.('Este documento ya no está disponible para entrega.'); await load(true); return; }
    if (doc.fecha_limite && doc.fecha_limite < new Date().toISOString().slice(0, 10)) { window.portalAdminNotify?.('La fecha límite de entrega ya pasó.'); await load(true); return; }
    const button = form.querySelector('[type="submit"]'); button.disabled = true; button.textContent = 'Enviando…';
    const client = db(), userId = ctx().profile.id, old = state.submissions.find(item => item.documento_id === docId && item.usuario_id === userId);
    const path = `diligenciados/${userId}/${docId}/${crypto.randomUUID()}.${extension(file.name)}`;
    const { error: uploadError } = await client.storage.from(BUCKET).upload(path, file, { contentType: contentType(file), upsert: false });
    if (uploadError) { window.portalAdminNotify?.(`No se pudo subir el archivo: ${uploadError.message}`); button.disabled = false; button.textContent = old ? 'Reemplazar entrega' : 'Entregar documento'; return; }
    const { error: saveError } = await client.from('documentos_diligenciados').upsert({ documento_id: docId, usuario_id: userId, archivo_nombre: file.name, archivo_ruta: path, entregado_en: new Date().toISOString() }, { onConflict: 'documento_id,usuario_id' });
    if (saveError) {
      await client.storage.from(BUCKET).remove([path]);
      window.portalAdminNotify?.(`No se pudo registrar la entrega: ${saveError.message}`); button.disabled = false; button.textContent = old ? 'Reemplazar entrega' : 'Entregar documento'; return;
    }
    if (old?.archivo_ruta) await client.storage.from(BUCKET).remove([old.archivo_ruta]);
    window.portalAdminNotify?.('Documento entregado a administración.');
    await load(true);
  }

  document.addEventListener('click', async event => {
    if (!['administrador', 'residente'].includes(ctx().role) || !ctx().live) return;
    if (event.target.closest('[data-doc-new]')) { if (ctx().role === 'administrador') openUploadDialog(); return; }
    if (event.target.closest('[data-doc-dialog-close]')) { document.getElementById('adminDataDialog')?.close(); return; }
    if (event.target.closest('[data-doc-reload]')) { state.loaded = false; await load(true); return; }
    const editButton = event.target.closest('[data-doc-edit]');
    if (editButton && ctx().role === 'administrador') { const doc = state.documents.find(item => item.id === editButton.dataset.docEdit); if (doc) openUploadDialog(doc); return; }
    const downloadButton = event.target.closest('[data-doc-download]');
    if (downloadButton) { const doc = state.documents.find(item => item.id === downloadButton.dataset.docDownload); if (doc) await download(doc.archivo_ruta); return; }
    const submissionButton = event.target.closest('[data-doc-submission-download]');
    if (submissionButton) { const submission = state.submissions.find(item => item.id === submissionButton.dataset.docSubmissionDownload); if (submission) await download(submission.archivo_ruta); return; }
    const toggleButton = event.target.closest('[data-doc-toggle]');
    if (toggleButton && ctx().role === 'administrador') {
      const { error } = await db().from('documentos_residentes').update({ activo: toggleButton.dataset.docNext === 'true' }).eq('id', toggleButton.dataset.docToggle);
      if (error) window.portalAdminNotify?.(`No se pudo actualizar el documento: ${error.message}`);
      else { window.portalAdminNotify?.(toggleButton.dataset.docNext === 'true' ? 'Documento visible para los residentes.' : 'Documento oculto a los residentes.'); await load(true); }
      return;
    }
    const submissionsButton = event.target.closest('[data-doc-submissions]');
    if (submissionsButton && ctx().role === 'administrador') { state.selectedDocumentId = submissionsButton.dataset.docSubmissions; refresh(); return; }
    if (event.target.closest('[data-doc-submissions-close]')) { state.selectedDocumentId = ''; refresh(); }
  });

  document.addEventListener('submit', async event => {
    const adminForm = event.target.closest('[data-doc-admin-form]');
    if (adminForm) { event.preventDefault(); if (ctx().role === 'administrador' && ctx().live) await saveDocument(adminForm); return; }
    const residentForm = event.target.closest('[data-doc-submit-form]');
    if (residentForm) { event.preventDefault(); if (ctx().role === 'residente' && ctx().live) await submitResidentFile(residentForm); }
  });

  document.addEventListener('input', event => { if (event.target.matches('[data-doc-search]')) { state.search = event.target.value; applyFilters(); } });
  document.addEventListener('change', event => { if (event.target.matches('[data-doc-status]')) { state.status = event.target.value; applyFilters(); } });

  window.portalDocumentsPage = page;
  window.portalDocumentsConnect = () => { state.loaded = false; state.documents = []; state.submissions = []; state.users = []; state.selectedDocumentId = ''; state.search = ''; state.status = 'Todos'; return load(true); };
  window.portalDocumentsLoad = load;
  window.portalDocumentsBind = applyFilters;
})();
