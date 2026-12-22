// Session drawer, creation, and opening flow.
async function createSession() {
  await createSessionFromValues({
    name: $('session-name').value.trim(),
    location: $('session-location').value.trim(),
    surveyor: $('session-surveyor').value.trim(),
    client_id: $('session-client-id').value
  });
}

async function createSessionFromModal() {
  await createSessionFromValues({
    name: $('modal-session-name').value.trim(),
    location: $('modal-session-location').value.trim(),
    surveyor: $('modal-session-surveyor').value.trim(),
    client_id: $('modal-session-client-id').value
  });
  closeSessionModal();
}

async function createSessionFromValues(body) {
  const data = await localApi.createSession(body);
  if (!data.success) return showToast(data.error || 'Sessie aanmaken mislukt');
  state.session = data.data;
  state.photos = [];
  state.selectedPhotoId = null;
  state.selectedGalleryPhotoId = null;
  state.pendingConePhotoId = null;
  closeWorkflowModal(true);
  closeMissingImageModal(true);
  state.retakeResume = null;
  closeConeOverlay();
  state.retakePhotoId = null;
  state.referenceCaptureActive = false;
  state.specialCaptureKind = '';
  state.pendingSpecialQuestionPhotoId = null;
  state.pendingParkingPhotoId = null;
  state.pendingCentralPhotoId = null;
  state.mapUserInteracted = false;
  state.mapCenteredOnGps = false;
  updateActiveSessionDisplay();
  $('camera-number').value = 1;
  setMode('beeld');
  updateWorkflowStatus();
  renderGallery();
  renderMap({ forceFitBounds: true });
  updateSwitchButtonVisibility();
  await loadSessions(state.session.id);
  closeDrawer();
  closeSessionModal();
  showToast('Sessie gestart');
}

async function loadSessions(selectedId = state.session?.id || '') {
  const list = $('session-list');
  if (!list) return;
  try {
    const data = await localApi.listSessions();
    if (!data.success) throw new Error(data.error || 'Sessie lijst mislukt');
    state.allSessions = data.data || [];
    populateSessionFilterClientSelect();
    renderFilteredSessions(selectedId);
  } catch (err) {
    list.innerHTML = '<p class="muted">Laden mislukt</p>';
    showToast(err.message);
  }
}

function getSessionClientName(session) {
  if (!session || !session.client_id || typeof getClients !== 'function') return '';
  const clients = getClients();
  const match = clients.find(c => c.id === session.client_id);
  return match ? match.name : '';
}

function populateSessionFilterClientSelect() {
  const selectEl = $('session-filter-client');
  if (!selectEl || typeof getClients !== 'function') return;
  const current = selectEl.value || 'all';
  const clients = getClients();
  let html = '<option value="all">Alle klanten</option>';
  html += '<option value="__none__">Zonder klant</option>';
  html += clients.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  selectEl.innerHTML = html;
  selectEl.value = current;
  if (selectEl.value !== current) selectEl.value = 'all';
}

function matchesSessionDateFilter(session, dateMode, fromVal, toVal) {
  if (!dateMode || dateMode === 'all') return true;
  const stamp = new Date(session.created_at || session.updated_at || 0);
  if (Number.isNaN(stamp.getTime())) return false;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (dateMode === 'today') {
    return stamp >= startOfToday;
  }
  if (dateMode === '7d') {
    const cutoff = new Date(startOfToday);
    cutoff.setDate(cutoff.getDate() - 6);
    return stamp >= cutoff;
  }
  if (dateMode === '30d') {
    const cutoff = new Date(startOfToday);
    cutoff.setDate(cutoff.getDate() - 29);
    return stamp >= cutoff;
  }
  if (dateMode === 'month') {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return stamp >= startOfMonth;
  }
  if (dateMode === 'custom') {
    if (fromVal) {
      const fromDate = new Date(`${fromVal}T00:00:00`);
      if (!Number.isNaN(fromDate.getTime()) && stamp < fromDate) return false;
    }
    if (toVal) {
      const toDate = new Date(`${toVal}T23:59:59.999`);
      if (!Number.isNaN(toDate.getTime()) && stamp > toDate) return false;
    }
    return true;
  }
  return true;
}

function renderFilteredSessions(selectedId = state.session?.id || '') {
  const list = $('session-list');
  if (!list) return;

  const all = Array.isArray(state.allSessions) ? state.allSessions : [];
  const search = ($('session-filter-search')?.value || '').trim().toLowerCase();
  const clientFilter = $('session-filter-client')?.value || 'all';
  const dateMode = $('session-filter-date')?.value || 'all';
  const exportFilter = $('session-filter-export')?.value || 'all';
  const fromVal = $('session-filter-date-from')?.value || '';
  const toVal = $('session-filter-date-to')?.value || '';
  const sortMode = $('session-filter-sort')?.value || 'newest';

  const rangeRow = $('session-filter-date-range');
  if (rangeRow) rangeRow.style.display = dateMode === 'custom' ? 'grid' : 'none';

  const hasActiveFilters = Boolean(search) || clientFilter !== 'all' || dateMode !== 'all' || exportFilter !== 'all';
  const resetBtn = $('btn-reset-session-filters');
  if (resetBtn) resetBtn.style.display = hasActiveFilters ? 'inline-flex' : 'none';

  const filtered = all.filter(session => {
    const clientName = getSessionClientName(session);
    const expStatus = typeof getSessionExportStatus === 'function' ? getSessionExportStatus(session) : 'none';
    if (clientFilter === '__none__' && session.client_id) return false;
    if (clientFilter !== 'all' && clientFilter !== '__none__' && session.client_id !== clientFilter) return false;
    if (exportFilter === 'unexported' && expStatus === 'exported') return false;
    if (exportFilter === 'exported' && expStatus !== 'exported') return false;
    if (exportFilter === 'changed' && expStatus !== 'changed') return false;
    if (!matchesSessionDateFilter(session, dateMode, fromVal, toVal)) return false;
    if (search) {
      const haystack = `${session.name || ''} ${session.location || ''} ${session.surveyor || ''} ${clientName}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === 'oldest') {
      return new Date(a.created_at || 0) - new Date(b.created_at || 0);
    }
    if (sortMode === 'name') {
      return String(a.name || '').localeCompare(String(b.name || ''), 'nl');
    }
    if (sortMode === 'client') {
      const ca = getSessionClientName(a) || '\uffff';
      const cb = getSessionClientName(b) || '\uffff';
      const cmp = ca.localeCompare(cb, 'nl');
      return cmp !== 0 ? cmp : new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at);
    }
    return new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at);
  });

  const countEl = $('session-filter-count');
  if (countEl) {
    const exportedCount = all.filter(s => typeof getSessionExportStatus === 'function' && getSessionExportStatus(s) === 'exported').length;
    countEl.textContent = all.length
      ? (hasActiveFilters
          ? `${filtered.length} van ${all.length} sessies (${exportedCount} geëxporteerd)`
          : `${all.length} sessie${all.length === 1 ? '' : 's'} · ${exportedCount} geëxporteerd`)
      : '';
  }

  list.innerHTML = '';
  if (!all.length) {
    list.innerHTML = '<p class="muted">Geen sessies</p>';
    return;
  }
  if (!filtered.length) {
    list.innerHTML = '<p class="muted">Geen sessies gevonden voor dit filter.</p>';
    return;
  }

  filtered.forEach(session => {
    const expStatus = typeof getSessionExportStatus === 'function' ? getSessionExportStatus(session) : 'none';
    const badgeHtml = typeof renderSessionExportBadgeHtml === 'function' ? renderSessionExportBadgeHtml(session) : '';

    const row = document.createElement('div');
    row.className = `session-item-wrap status-${expStatus}`;
    if (selectedId === session.id) row.classList.add('active');

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'session-item';
    if (selectedId === session.id) item.classList.add('active');
    const date = new Date(session.created_at).toLocaleDateString('nl-NL');
    const clientName = getSessionClientName(session);
    const metaParts = [
      clientName || null,
      session.location || 'zonder locatie',
      session.surveyor || null,
      date
    ].filter(Boolean);
    item.innerHTML = `
      <div class="session-item-head">
        <strong>${escapeHtml(session.name)}</strong>
        ${badgeHtml}
      </div>
      <span>${escapeHtml(metaParts.join(' · '))}</span>
    `;
    item.addEventListener('click', () => openSessionById(session.id));

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `session-export-toggle ${expStatus === 'exported' ? 'is-exported' : ''}`;
    toggleBtn.title = expStatus === 'exported'
      ? 'Markeer als niet geëxporteerd'
      : 'Markeer handmatig als geëxporteerd';
    toggleBtn.setAttribute('aria-label', toggleBtn.title);
    toggleBtn.textContent = expStatus === 'exported' ? '✓' : '○';
    toggleBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await toggleSessionExportedManual(session.id, expStatus !== 'exported');
    });

    row.appendChild(item);
    row.appendChild(toggleBtn);
    list.appendChild(row);
  });
}

async function toggleSessionExportedManual(sessionId, markExported) {
  try {
    const res = await localApi.setSessionExportedManual(sessionId, markExported);
    if (!res.success) throw new Error(res.error || 'Status aanpassen mislukt');
    if (state.session && state.session.id === sessionId) {
      state.session = { ...state.session, ...res.data };
      updateActiveSessionDisplay();
    }
    await loadSessions(state.session?.id || '');
    showToast(markExported ? 'Sessie gemarkeerd als geëxporteerd' : 'Exportmarkering verwijderd');
  } catch (err) {
    showToast(err.message || 'Exportstatus wijzigen mislukt');
  }
}

function resetSessionFilters() {
  if ($('session-filter-search')) $('session-filter-search').value = '';
  if ($('session-filter-client')) $('session-filter-client').value = 'all';
  if ($('session-filter-date')) $('session-filter-date').value = 'all';
  if ($('session-filter-export')) $('session-filter-export').value = 'all';
  if ($('session-filter-date-from')) $('session-filter-date-from').value = '';
  if ($('session-filter-date-to')) $('session-filter-date-to').value = '';
  renderFilteredSessions();
}

async function openSessionById(id) {
  if (!id) return showToast('Geen sessie geselecteerd');
  const data = await localApi.getSession(id);
  if (!data.success) return showToast(data.error || 'Sessie openen mislukt');
  const { photos, ...sessionData } = data.data;
  state.session = sessionData;
  state.photos = photos || [];
  state.selectedPhotoId = null;
  state.selectedGalleryPhotoId = null;
  state.pendingConePhotoId = null;
  closeWorkflowModal(true);
  closeMissingImageModal(true);
  state.retakeResume = null;
  closeConeOverlay();
  state.retakePhotoId = null;
  state.referenceCaptureActive = false;
  state.specialCaptureKind = '';
  state.pendingSpecialQuestionPhotoId = null;
  state.pendingParkingPhotoId = null;
  state.pendingCentralPhotoId = null;
  state.mapUserInteracted = false;
  state.mapCenteredOnGps = false;
  updateActiveSessionDisplay();
  const next = getNextWorkflowStep();
  $('camera-number').value = next.cameraNumber;
  setMode(next.mode);
  renderGallery();
  renderMap({ forceFitBounds: true });
  updateWorkflowStatus();
  updateSwitchButtonVisibility();
  if (typeof populateSessionClientSelects === 'function') populateSessionClientSelects(state.session.client_id);
  await loadSessions(state.session.id);
  closeDrawer();
  showToast('Sessie geopend');
}

function updateActiveSessionDisplay() {
  const el = $('active-session');
  const editBtn = $('btn-edit-session');
  if (!state.session) {
    if (el) el.textContent = 'Geen sessie actief';
    if (editBtn) editBtn.style.display = 'none';
    return;
  }
  const clients = typeof getClients === 'function' ? getClients() : [];
  const client = state.session.client_id ? clients.find(c => c.id === state.session.client_id) : null;
  const parts = [state.session.name || 'Naamloze sessie'];
  if (state.session.location) parts.push(state.session.location);
  const details = [];
  if (client) details.push(`Klant: ${client.name}`);
  if (state.session.surveyor) details.push(`Schouwer: ${state.session.surveyor}`);
  if (el) {
    const badgeHtml = typeof renderSessionExportBadgeHtml === 'function'
      ? `<div style="margin-top: 6px;">${renderSessionExportBadgeHtml(state.session)}</div>`
      : '';
    el.innerHTML = `${escapeHtml(parts.join(' - '))}${details.length ? `<br><span style="font-size: 0.78rem; opacity: 0.85;">${escapeHtml(details.join(' · '))}</span>` : ''}${badgeHtml}`;
  }
  if (editBtn) editBtn.style.display = 'block';
}

function openEditSessionModal() {
  if (!state.session) return showToast('Start of open eerst een sessie');
  if (typeof populateSessionClientSelects === 'function') populateSessionClientSelects(state.session.client_id || '');
  const editClientEl = $('edit-session-client-id');
  if (editClientEl) {
    editClientEl.value = state.session.client_id || '';
    editClientEl.dataset.prevVal = editClientEl.value;
  }
  $('edit-session-name').value = state.session.name || '';
  $('edit-session-location').value = state.session.location || '';
  $('edit-session-surveyor').value = state.session.surveyor || '';
  $('edit-session-modal').classList.add('open');
  document.body.classList.add('modal-open');
}

function closeEditSessionModal() {
  $('edit-session-modal')?.classList.remove('open');
  document.body.classList.remove('modal-open');
}

async function saveEditSession() {
  if (!state.session) return showToast('Geen sessie actief');
  const name = $('edit-session-name').value.trim();
  const location = $('edit-session-location').value.trim();
  const surveyor = $('edit-session-surveyor').value.trim();
  const clientId = $('edit-session-client-id') ? $('edit-session-client-id').value : (state.session.client_id || '');

  if (!name) return showToast('Vul een sessienaam in');

  try {
    const res = await localApi.updateSession(state.session.id, {
      name,
      location,
      surveyor,
      client_id: clientId === '__new__' ? '' : clientId
    });
    if (!res.success) throw new Error(res.error || 'Opslaan mislukt');
    state.session = { ...state.session, ...res.data };
    updateActiveSessionDisplay();
    renderGallery();
    await loadSessions(state.session.id);
    if (typeof populateSessionClientSelects === 'function') populateSessionClientSelects(state.session.client_id);
    closeEditSessionModal();
    showToast('Schouwgegevens opgeslagen');
  } catch (err) {
    showToast(err.message || 'Schouwgegevens opslaan mislukt');
  }
}

function openDrawer() {
  $('drawer').classList.add('open');
  $('drawer-backdrop').classList.add('open');
  loadSessions();
}

function closeDrawer() {
  $('drawer').classList.remove('open');
  $('drawer-backdrop').classList.remove('open');
}

function openSessionModal() {
  if (typeof populateSessionClientSelects === 'function') populateSessionClientSelects();
  $('modal-session-name').value = $('session-name').value.trim() || `Schouw ${new Date().toLocaleDateString('nl-NL')}`;
  $('modal-session-location').value = $('session-location').value.trim();
  const defaultSurveyor = typeof getAppSettings === 'function' ? (getAppSettings().defaultSurveyor || 'CHS') : 'CHS';
  $('modal-session-surveyor').value = $('session-surveyor').value.trim() || defaultSurveyor;
  $('session-modal').classList.add('open');
}

function closeSessionModal() {
  $('session-modal').classList.remove('open');
}

function updateSwitchButtonVisibility() {
  const btn = $('btn-switch-equipment');
  if (!btn) return;
  const config = state.session?.quote_config;
  if (config && config.subswitch_needed === 'ja' && Number(config.subswitch_qty || 0) > 0) {
    btn.style.display = 'inline-block';
  } else {
    btn.style.display = 'none';
  }
}

