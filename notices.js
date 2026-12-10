(() => {
  const state = { rows: [], loading: false, loaded: false, error: '', channel: null, schemaReady: true };
  const ctx = () => window.portalAdminContext?.() || { live: false, role: '', profile: null };
  const db = () => window.portalSupabase;
  const refresh = () => window.portalAdminRender?.();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  async function load() {
    if (!ctx().live || state.loading) return;
    state.loading = true; state.error = ''; state.schemaReady = true;
    const isAdmin = ctx().role === 'administrador';
    let query = db().from('comunicados').select('id,titulo,contenido,fecha_envio,activo').order('fecha_envio', { ascending: false });
    if (!isAdmin) query = query.eq('activo', true);
    let result = await query;
    if (result.error && /activo|column/i.test(`${result.error.message} ${result.error.details || ''}`)) {
      state.schemaReady = false;
      result = await db().from('comunicados').select('id,titulo,contenido,fecha_envio').order('fecha_envio', { ascending: false });
    }
    state.loading = false; state.loaded = true;
    if (result.error) { state.error = result.error.message; state.rows = []; }
    else state.rows = result.data || [];
    if (window.portalCurrentPage?.() === 'comunicados') refresh();
  }

  function page() {
    const live = ctx().live, isAdmin = ctx().role === 'administrador';
    if (!live) return null;
    if (state.loading) return `${window.portalAdminHead('VIDA EN COMUNIDAD', 'Comunicados', 'Información publicada para Condominio Palo Alto.')}<section class="panel"><p class="muted">Cargando comunicados…</p></section>`;
    const actions = isAdmin ? '<button class="btn-primary" data-action="notice">＋ Nuevo comunicado</button>' : '';
    const cards = state.rows.map(item => {
      const active = item.activo !== false;
      const controls = isAdmin && state.schemaReady ? `<div class="notice-admin-actions"><span class="notice-status ${active ? 'is-active' : 'is-inactive'}">${active ? 'Publicado' : 'Desactivado'}</span><button class="btn-secondary" type="button" data-notice-toggle="${esc(item.id)}" data-active="${active}">${active ? 'Desactivar publicación' : 'Activar publicación'}</button><button class="btn-danger" type="button" data-notice-delete="${esc(item.id)}">Eliminar</button></div>` : '';
      return `<article class="panel"><div class="announcement" style="border:0"><span class="ann-icon">▱</span><div><h4>${esc(item.titulo)}</h4><p>${esc(item.contenido)}</p><p style="margin-top:12px">${item.fecha_envio ? esc(new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.fecha_envio))) : ''}</p>${controls}</div></div></article>`;
    }).join('');
    const setupMessage = isAdmin && !state.schemaReady ? '<p class="notice-setup-message">Para activar, desactivar o eliminar comunicados, primero ejecuta el script SQL 16 en el proyecto Supabase de Condominio.</p>' : '';
    const empty = isAdmin ? 'Aún no hay comunicados.' : 'No hay comunicados publicados.';
    return `${window.portalAdminHead('VIDA EN COMUNIDAD', 'Comunicados', 'Información publicada para Condominio Palo Alto.', actions)}${state.error ? `<p class="auth-error">No se pudieron cargar los comunicados: ${esc(state.error)}</p>` : ''}${setupMessage}<div class="lower-grid">${cards || `<section class="panel"><p class="empty">${empty}</p></section>`}</div>`;
  }

  async function connect() {
    if (!ctx().live) return;
    if (state.channel) db().removeChannel(state.channel);
    state.rows = []; state.loaded = false;
    await load();
    state.channel = db().channel(`comunicados-${ctx().profile.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'comunicados' }, () => { state.loaded = false; load(); }).subscribe();
  }

  async function create(title, content) {
    if (ctx().role !== 'administrador') { window.portalAdminNotify?.('Solo administración puede publicar comunicados.'); return false; }
    if (!title.trim() || !content.trim()) { window.portalAdminNotify?.('Completa el título y el mensaje.'); return false; }
    const { error } = await db().from('comunicados').insert({ titulo: title.trim(), contenido: content.trim(), fecha_envio: new Date().toISOString() });
    if (error) { window.portalAdminNotify?.(`No se pudo publicar el comunicado: ${error.message}`); return false; }
    state.loaded = false; await load(); window.portalAdminNotify?.('Comunicado publicado para la comunidad.'); return true;
  }

  async function setActive(id, active) {
    if (ctx().role !== 'administrador') return;
    const { error } = await db().from('comunicados').update({ activo: active }).eq('id', id);
    if (error) { window.portalAdminNotify?.(`No se pudo ${active ? 'activar' : 'desactivar'} el comunicado: ${error.message}`); return; }
    state.loaded = false; await load(); window.portalAdminNotify?.(active ? 'Comunicado activado y visible para residentes.' : 'Comunicado desactivado; ya no está visible para residentes.');
  }

  async function remove(id) {
    if (ctx().role !== 'administrador' || !window.confirm('¿Eliminar este comunicado definitivamente? Esta acción no se puede deshacer.')) return;
    const { error } = await db().from('comunicados').delete().eq('id', id);
    if (error) { window.portalAdminNotify?.(`No se pudo eliminar el comunicado: ${error.message}`); return; }
    state.loaded = false; await load(); window.portalAdminNotify?.('Comunicado eliminado.');
  }

  function bind() {
    document.querySelectorAll('[data-notice-toggle]').forEach(button => button.onclick = () => setActive(button.dataset.noticeToggle, button.dataset.active !== 'true'));
    document.querySelectorAll('[data-notice-delete]').forEach(button => button.onclick = () => remove(button.dataset.noticeDelete));
  }

  window.portalNoticesPage = page;
  window.portalNoticesConnect = connect;
  window.portalNoticesLoad = load;
  window.portalNoticeCreate = create;
  window.portalNoticesBind = bind;
})();
