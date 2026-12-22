// ZIP export, CSV/notes generation, map PNG rendering, and tile cache IO.

function getSessionExportStatus(session) {
  if (!session || !session.exported_at) return 'none';
  const exportedTs = new Date(session.exported_at).getTime();
  if (Number.isNaN(exportedTs)) return 'none';
  const updatedTs = new Date(session.updated_at || session.created_at || 0).getTime();
  if (!Number.isNaN(updatedTs) && updatedTs - exportedTs > 5000) {
    return 'changed';
  }
  return 'exported';
}

function formatShortExportDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderSessionExportBadgeHtml(session) {
  const status = getSessionExportStatus(session);
  const when = formatShortExportDate(session?.exported_at);
  if (status === 'exported') {
    const label = when ? `✓ Geëxporteerd (${when})` : '✓ Geëxporteerd';
    return `<span class="export-badge exported">${escapeHtml(label)}</span>`;
  }
  if (status === 'changed') {
    const label = when ? `⚠ Gewijzigd na export (${when})` : '⚠ Gewijzigd na export';
    return `<span class="export-badge changed">${escapeHtml(label)}</span>`;
  }
  return '<span class="export-badge pending">Niet geëxporteerd</span>';
}

async function scanAndSyncRetroactiveExports(options = {}) {
  const silent = Boolean(options.silent);
  const nativeZip = typeof getNativeZipPlugin === 'function' ? getNativeZipPlugin() : (window.Capacitor?.Plugins?.NativeZip || null);
  if (!isNativeMobileApp() || !nativeZip || typeof nativeZip.scanExportedSessions !== 'function') {
    if (!silent) showToast('Automatisch scannen van eerdere ZIP-exports werkt op de Android-tablet (je kunt sessies wel handmatig afvinken)');
    return { scanned: 0, matched: 0 };
  }

  try {
    if (!silent) showToast('Eerdere exports in Documenten scannen...');
    const scanRes = await nativeZip.scanExportedSessions();
    const matches = Array.isArray(scanRes?.matches) ? scanRes.matches : [];
    const scannedCount = Number(scanRes?.scannedZipCount || 0);

    if (!matches.length) {
      if (!silent) showToast(`Geen eerdere GeoSnap-ZIP's gevonden (${scannedCount} ZIP's gescand)`);
      return { scanned: scannedCount, matched: 0 };
    }

    const sessionsRes = await localApi.listSessions();
    const sessions = sessionsRes.success ? (sessionsRes.data || []) : [];
    const byId = new Map();
    const bySlug = new Map();
    sessions.forEach(s => {
      byId.set(s.id, s);
      const slug = sanitizeFileName(s.name || '').toLowerCase();
      if (slug) {
        if (!bySlug.has(slug)) bySlug.set(slug, []);
        bySlug.get(slug).push(s);
      }
    });

    // Verzamel per sessie de meest recente gevonden export
    const bestMatchBySessionId = new Map();
    for (const m of matches) {
      let targetSession = m.sessionId ? byId.get(m.sessionId) : null;
      if (!targetSession && m.sessionName) {
        const slug = sanitizeFileName(m.sessionName).toLowerCase();
        const candidates = bySlug.get(slug) || [];
        if (candidates.length === 1) targetSession = candidates[0];
      }
      if (!targetSession) continue;

      const incomingTs = new Date(m.exportedAt || 0).getTime() || Date.now();
      const prev = bestMatchBySessionId.get(targetSession.id);
      if (!prev || incomingTs > prev.ts) {
        bestMatchBySessionId.set(targetSession.id, {
          ts: incomingTs,
          exportedAt: m.exportedAt || new Date(incomingTs).toISOString(),
          fileName: m.fileName || '',
          photoCount: Number.isFinite(Number(m.photoCount)) ? Number(m.photoCount) : -1
        });
      }
    }

    let newlyMarked = 0;
    for (const [sessionId, best] of bestMatchBySessionId.entries()) {
      const res = await localApi.markSessionExported(sessionId, {
        exported_at: best.exportedAt,
        file_name: best.fileName,
        photo_count: best.photoCount,
        source: 'scan',
        onlyIfNewer: true,
        incrementCount: false
      });
      if (res?.success && res.updated) {
        newlyMarked++;
        if (state.session && state.session.id === sessionId) {
          state.session = { ...state.session, ...res.data };
        }
      }
    }

    if (newlyMarked > 0) {
      if (typeof updateActiveSessionDisplay === 'function') updateActiveSessionDisplay();
      if (typeof loadSessions === 'function') await loadSessions(state.session?.id || '');
      showToast(`${newlyMarked} eerder geëxporteerde sessie${newlyMarked === 1 ? '' : 's'} herkend uit Documenten`);
    } else if (!silent) {
      showToast(`Scan klaar (${scannedCount} ZIP's gecontroleerd, ${bestMatchBySessionId.size} sessie${bestMatchBySessionId.size === 1 ? '' : 's'} al up-to-date)`);
    }

    return { scanned: scannedCount, matched: bestMatchBySessionId.size, newlyMarked };
  } catch (err) {
    if (!silent) showToast(`Scannen mislukt: ${err?.message || err}`);
    return { scanned: 0, matched: 0, error: err?.message || String(err) };
  }
}

async function openExportModal(options = {}) {
  const selectAllByDefault = Boolean(options && options.selectAll);
  const slider = $('export-marker-size');
  if (slider) slider.value = Number(state.exportMarkerSize || 18);
  updateExportMarkerSizeLabel();

  const listEl = $('export-sessions-list');
  if (listEl) listEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; margin: 0;">Sessies laden...</p>';

  $('export-modal').classList.add('open');
  document.body.classList.add('modal-open');

  try {
    const [sessionsRes, allPhotos] = await Promise.all([
      localApi.listSessions(),
      localGetAll('photos').catch(() => [])
    ]);
    const sessions = sessionsRes.success ? (sessionsRes.data || []) : [];
    const photoCounts = new Map();
    (allPhotos || []).forEach(photo => {
      photoCounts.set(photo.session_id, (photoCounts.get(photo.session_id) || 0) + 1);
    });

    if (!sessions.length) {
      if (listEl) listEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; margin: 0;">Geen sessies gevonden om te exporteren.</p>';
      updateExportSelectionSummary();
      return;
    }

    if (listEl) {
      const clients = typeof getClients === 'function' ? getClients() : [];
      const exportClientSelect = $('export-filter-client');
      if (exportClientSelect) {
        let opts = '<option value="all">Alle klanten</option><option value="__none__">Zonder klant</option>';
        opts += clients.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
        exportClientSelect.innerHTML = opts;
        exportClientSelect.value = 'all';
      }
      if ($('export-filter-search')) $('export-filter-search').value = '';
      if ($('export-filter-status')) $('export-filter-status').value = 'all';

      // Slimme standaardselectie bij bulk-export: selecteer eerst alleen niet-geëxporteerde (of gewijzigde) sessies met foto's
      const hasUnexportedWithPhotos = sessions.some(s => (photoCounts.get(s.id) || 0) > 0 && getSessionExportStatus(s) !== 'exported');

      listEl.innerHTML = '';
      sessions.forEach(session => {
        const count = photoCounts.get(session.id) || 0;
        const date = new Date(session.updated_at || session.created_at).toLocaleDateString('nl-NL');
        const client = session.client_id ? clients.find(c => c.id === session.client_id) : null;
        const clientName = client ? client.name : '';
        const exportStatus = getSessionExportStatus(session);
        const isChecked = selectAllByDefault
          ? (count > 0 && (!hasUnexportedWithPhotos || exportStatus !== 'exported'))
          : Boolean(state.session && state.session.id === session.id);

        const row = document.createElement('label');
        row.className = `export-session-row status-${exportStatus}`;
        row.dataset.clientId = session.client_id || '';
        row.dataset.exportStatus = exportStatus;
        row.dataset.photoCount = String(count);
        row.dataset.searchText = `${session.name || ''} ${session.location || ''} ${session.surveyor || ''} ${clientName}`.toLowerCase();
        const metaParts = [
          clientName || null,
          session.location || 'zonder locatie',
          date,
          `${count} foto's`
        ].filter(Boolean);
        row.innerHTML = `
          <input type="checkbox" class="export-session-checkbox" value="${escapeHtml(session.id)}" ${isChecked ? 'checked' : ''} />
          <div class="export-session-meta">
            <div class="export-session-title-row">
              <strong>${escapeHtml(session.name || 'Naamloze sessie')}</strong>
              ${renderSessionExportBadgeHtml(session)}
            </div>
            <span>${escapeHtml(metaParts.join(' · '))}</span>
          </div>
        `;
        row.querySelector('input').addEventListener('change', updateExportSelectionSummary);
        listEl.appendChild(row);
      });
    }
    updateExportSelectionSummary();
  } catch (err) {
    if (listEl) listEl.innerHTML = `<p class="muted" style="font-size: 0.8rem; margin: 0;">Sessies laden mislukt: ${escapeHtml(err.message || err)}</p>`;
  }
}

function filterExportSessionsList() {
  const search = ($('export-filter-search')?.value || '').trim().toLowerCase();
  const clientFilter = $('export-filter-client')?.value || 'all';
  const statusFilter = $('export-filter-status')?.value || 'all';
  document.querySelectorAll('#export-sessions-list .export-session-row').forEach(row => {
    const cid = row.dataset.clientId || '';
    const text = row.dataset.searchText || '';
    const st = row.dataset.exportStatus || 'none';
    let visible = true;
    if (clientFilter === '__none__' && cid) visible = false;
    else if (clientFilter !== 'all' && clientFilter !== '__none__' && cid !== clientFilter) visible = false;
    if (visible && statusFilter === 'unexported' && st === 'exported') visible = false;
    if (visible && statusFilter === 'exported' && st !== 'exported') visible = false;
    if (visible && search && !text.includes(search)) visible = false;
    row.style.display = visible ? 'flex' : 'none';
  });
  updateExportSelectionSummary();
}

function selectOnlyUnexportedExportSessions() {
  document.querySelectorAll('#export-sessions-list .export-session-row').forEach(row => {
    const cb = row.querySelector('.export-session-checkbox');
    if (!cb) return;
    const isVisible = row.style.display !== 'none';
    const st = row.dataset.exportStatus || 'none';
    const count = Number(row.dataset.photoCount || 0);
    cb.checked = isVisible && count > 0 && st !== 'exported';
  });
  updateExportSelectionSummary();
}

function getSelectedExportSessionIds() {
  return Array.from(document.querySelectorAll('.export-session-checkbox:checked'))
    .map(cb => cb.value)
    .filter(Boolean);
}

function updateExportSelectionSummary() {
  const checkboxes = Array.from(document.querySelectorAll('.export-session-checkbox'));
  const selectedCount = checkboxes.filter(cb => cb.checked).length;
  const summaryEl = $('export-sessions-summary');
  const toggleBtn = $('btn-export-toggle-all');
  const startBtn = $('btn-start-export');

  if (summaryEl) {
    summaryEl.textContent = selectedCount === 1
      ? '1 sessie geselecteerd (standaard ZIP)'
      : selectedCount > 1
        ? `${selectedCount} sessies geselecteerd (1 grote ZIP met eigen submap per sessie)`
        : 'Selecteer minstens 1 sessie om te exporteren';
  }
  if (toggleBtn) {
    const allSelected = checkboxes.length > 0 && selectedCount === checkboxes.length;
    toggleBtn.textContent = allSelected ? 'Niets selecteren' : 'Alles selecteren';
  }
  if (startBtn) {
    startBtn.disabled = selectedCount === 0;
    startBtn.textContent = selectedCount > 1
      ? `Exporteer ${selectedCount} sessies (ZIP)`
      : 'Exporteer ZIP';
  }
}

function toggleSelectAllExportSessions() {
  const visibleRows = Array.from(document.querySelectorAll('#export-sessions-list .export-session-row'))
    .filter(row => row.style.display !== 'none');
  const checkboxes = visibleRows.map(row => row.querySelector('.export-session-checkbox')).filter(Boolean);
  if (!checkboxes.length) return;
  const allSelected = checkboxes.every(cb => cb.checked);
  checkboxes.forEach(cb => {
    cb.checked = !allSelected;
  });
  updateExportSelectionSummary();
}

function closeExportModal() {
  $('export-modal').classList.remove('open');
  document.body.classList.remove('modal-open');
}

function updateExportMarkerSizeLabel() {
  const slider = $('export-marker-size');
  const value = Math.max(10, Math.min(34, Number(slider?.value || state.exportMarkerSize || 18)));
  state.exportMarkerSize = value;
  const label = $('export-marker-size-value');
  if (label) label.textContent = `${value}px`;
  const preview = $('export-marker-preview');
  if (preview) {
    preview.style.setProperty('--export-marker-diameter', `${value * 2}px`);
    preview.style.setProperty('--export-marker-font-size', `${Math.max(10, Math.round(value * .95))}px`);
  }
}

function exportSessionFromModal() {
  const selectedIds = getSelectedExportSessionIds();
  if (!selectedIds.length) {
    return showToast('Selecteer minstens één sessie om te exporteren');
  }
  updateExportMarkerSizeLabel();
  closeExportModal();
  exportSessions(selectedIds, { markerSize: state.exportMarkerSize });
}

async function exportSession(options = {}) {
  if (!state.session) return showToast('Open of start eerst een sessie');
  return await exportSessions([state.session.id], options);
}

function getNativeZipPlugin() {
  return window.Capacitor?.Plugins?.NativeZip || null;
}

function createExportZipWriter(fileName) {
  const nativeZip = isNativeMobileApp() ? getNativeZipPlugin() : null;

  if (nativeZip) {
    // 1.2 MB chunks (veelvoud van 3 bytes zodat base64 exact aansluit)
    const INLINE_LIMIT = 1228800;
    const CHUNK_SIZE = 1228800;
    let opened = false;

    return {
      isNative: true,
      async open() {
        const res = await nativeZip.beginZip({ fileName });
        opened = true;
        return res;
      },
      async addText(entryPath, text) {
        await nativeZip.addTextEntry({ entryPath, text: String(text ?? '') });
      },
      async addBlob(entryPath, blob) {
        if (!blob) return;
        if (blob.size <= INLINE_LIMIT) {
          const base64 = await blobChunkToBase64(blob);
          await nativeZip.addBinaryEntry({ entryPath, base64 });
          return;
        }
        await nativeZip.beginBinaryEntry({ entryPath });
        let offset = 0;
        while (offset < blob.size) {
          const slice = blob.slice(offset, offset + CHUNK_SIZE);
          const base64 = await blobChunkToBase64(slice);
          await nativeZip.appendBinaryChunk({ base64 });
          offset += CHUNK_SIZE;
        }
        await nativeZip.commitBinaryEntry();
      },
      async finish() {
        if (!opened) return null;
        opened = false;
        return await nativeZip.finishZip();
      },
      async abort() {
        if (!opened) return;
        opened = false;
        try { await nativeZip.abortZip(); } catch {}
      }
    };
  }

  // Fallback voor desktop-browser (JSZip)
  if (!window.JSZip) throw new Error('ZIP module niet geladen');
  const zip = new JSZip();
  return {
    isNative: false,
    async open() {
      return { fileName };
    },
    async addText(entryPath, text) {
      zip.file(entryPath, String(text ?? ''), { compression: 'DEFLATE' });
    },
    async addBlob(entryPath, blob) {
      if (!blob) return;
      zip.file(entryPath, blob, { compression: 'STORE' });
    },
    async finish() {
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const saved = await saveZipBlob(fileName, zipBlob, { shareNow: true });
      return {
        fileName: saved?.fileName || fileName,
        uri: saved?.uri || '',
        sizeBytes: zipBlob.size
      };
    },
    async abort() {}
  };
}

async function addSessionToZipWriter(writer, folderPrefix, session, options = {}) {
  const photos = withReferenceNumbers(session.photos || []);
  if (!photos.length) return { exported: false, reason: 'Geen foto\'s', photoCount: 0 };

  const prefix = folderPrefix ? `${folderPrefix.replace(/\/+$/, '')}/` : '';
  const entry = (relPath) => `${prefix}${relPath}`;

  const cameraPhotos = photos.filter(photo => photo.type === 'beeld' && photo.latitude != null && photo.longitude != null);
  const parkingPhotos = photos.filter(photo => photo.special_kind === 'parking' && photo.latitude != null && photo.longitude != null);
  const centralPhotos = photos.filter(photo => photo.special_kind === 'central' && photo.latitude != null && photo.longitude != null);
  const switchPhotos = photos.filter(photo => photo.special_kind && photo.special_kind.startsWith('switch_') && photo.latitude != null && photo.longitude != null);
  const center = getMapExportCenter([...cameraPhotos, ...parkingPhotos, ...centralPhotos, ...switchPhotos]);
  const centerPx = lonLatToWorldPixel(center.lng, center.lat, TILE_ZOOM);
  const origin = { x: centerPx.x - 1397 / 2, y: centerPx.y - 1000 / 2 };

  const cleanSession = stripSessionForExport(session);
  const cleanPhotos = photos.map(p => stripPhotoForExport(p, origin));
  const markerSize = Number(options.markerSize || state.exportMarkerSize || 18);

  const maps = await buildExportMapPngs(session, cleanPhotos, { markerSize });

  await writer.addBlob(entry('kaart/kaart_met_cones.png'), maps.withCones);
  maps.withCones = null;
  await writer.addBlob(entry('kaart/kaart_zonder_cones.png'), maps.sessionOnly);
  maps.sessionOnly = null;

  const floorPhotosManifest = {};
  for (const [floor, floorMap] of Object.entries(maps.floors)) {
    const metConesPath = `kaart/kaart_${floor}_met_cones.png`;
    const zonderConesPath = `kaart/kaart_${floor}_zonder_cones.png`;
    await writer.addBlob(entry(metConesPath), floorMap.withCones);
    floorMap.withCones = null;
    await writer.addBlob(entry(zonderConesPath), floorMap.sessionOnly);
    floorMap.sessionOnly = null;
    floorPhotosManifest[floor] = {
      with_cones: metConesPath,
      without_cones: zonderConesPath
    };
  }

  await writer.addText(entry('manifest.json'), JSON.stringify({
    export_version: 1,
    export_date: new Date().toISOString(),
    app: 'Alphatron GeoSnap Mobile',
    session: cleanSession,
    photos: cleanPhotos,
    map_photos: {
      with_cones: 'kaart/kaart_met_cones.png',
      without_cones: 'kaart/kaart_zonder_cones.png',
      floors: floorPhotosManifest
    }
  }, null, 2));

  await writer.addText(entry('photos.csv'), buildPhotosCsv(cleanPhotos));
  await writer.addText(entry('opmerkingen.txt'), buildNotesText(session, cleanPhotos));
  await writer.addText(entry('kaart/camera_cones.geojson'), JSON.stringify(buildCameraGeoJson(cleanPhotos), null, 2));

  // Stream elke foto direct weg naar de ZIP op schijf (geen volledige ZIP in RAM)
  for (const photo of photos) {
    if (!photo.blob) continue;
    const name = photoExportName(photo);
    await writer.addBlob(entry(`fotos/${name}`), photo.blob);
  }

  if (Array.isArray(session.custom_maps)) {
    for (const cm of session.custom_maps) {
      if (!cm.blob) continue;
      const floorSlug = sanitizeFileName(cm.floor === 'all' ? 'algemeen' : cm.floor);
      await writer.addBlob(entry(`kaart/custom_kaart_${floorSlug}.jpg`), cm.blob);
    }
  }

  const uniqueCameras = [];
  const seenCams = new Set();
  for (const p of cameraPhotos) {
    if (p.camera_number && !seenCams.has(p.camera_number)) {
      seenCams.add(p.camera_number);
      uniqueCameras.push(p);
    }
  }

  for (const camPhoto of uniqueCameras) {
    try {
      const cropBlob = await renderCameraLocationMapPng(session, photos, camPhoto, {
        width: 300,
        height: 300,
        zoom: TILE_ZOOM,
        markerSize
      });
      if (cropBlob) {
        await writer.addBlob(entry(`locatie_kaarten/camera_${camPhoto.camera_number}.png`), cropBlob);
      }
    } catch (err) {
      console.error('Fout bij genereren locatiekaart voor camera ' + camPhoto.camera_number, err);
    }
  }

  return {
    exported: true,
    session: cleanSession,
    photoCount: photos.length
  };
}

async function exportSessions(sessionIds, options = {}) {
  const ids = Array.isArray(sessionIds) ? sessionIds.filter(Boolean) : [];
  if (!ids.length) return showToast('Selecteer minstens één sessie om te exporteren');
  if (!isNativeMobileApp() && !window.JSZip) return showToast('ZIP module niet geladen');
  if (state.exportBusy) return showToast('Export is al bezig, even geduld...');

  state.exportBusy = true;
  if (typeof logAppBreadcrumb === 'function') {
    logAppBreadcrumb('EXPORT_START', `${ids.length} sessie(s) geselecteerd (1 gecombineerde ZIP)`);
  }

  let writer = null;
  try {
    const isBatch = ids.length > 1;
    const batchStamp = formatExportStamp(new Date());
    const exportedEntries = [];
    const skippedEntries = [];
    const usedFolders = new Set();

    // Bepaal bestandsnaam van de ZIP
    let zipFileName;
    let firstSessionPrefetch = null;
    if (isBatch) {
      zipFileName = `GeoSnap-Export-${batchStamp}.zip`;
    } else {
      firstSessionPrefetch = await localApi.getSession(ids[0]);
      if (!firstSessionPrefetch.success || !firstSessionPrefetch.data) {
        return showToast('Sessie niet gevonden');
      }
      const slug = sanitizeFileName(firstSessionPrefetch.data.name || 'sessie');
      zipFileName = `${slug}-${batchStamp}.zip`;
    }

    writer = createExportZipWriter(zipFileName);
    await writer.open();
    if (typeof logAppBreadcrumb === 'function') {
      logAppBreadcrumb('EXPORT_OPEN', `${zipFileName} (${writer.isNative ? 'NativeZip streaming' : 'JSZip'})`);
    }

    // Stream sessie voor sessie rechtstreeks in 1 grote ZIP (RAM blijft minimaal)
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const result = (i === 0 && firstSessionPrefetch) ? firstSessionPrefetch : await localApi.getSession(id);
      firstSessionPrefetch = null;
      if (!result.success || !result.data) {
        skippedEntries.push({ id, reason: 'Sessie niet gevonden' });
        continue;
      }
      const session = result.data;
      try {
        if (typeof logAppBreadcrumb === 'function') {
          logAppBreadcrumb('EXPORT_SESSION', `${i + 1}/${ids.length} "${session.name || ''}" (${(session.photos || []).length} foto's)`);
        }
        showToast(
          isBatch
            ? `Sessie ${i + 1}/${ids.length} toevoegen aan ZIP: ${session.name || 'Sessie'}...`
            : 'ZIP export maken...'
        );

        let folderPrefix = '';
        if (isBatch) {
          const prefixNum = String(exportedEntries.length + 1).padStart(2, '0');
          const baseSlug = sanitizeFileName(session.name || `sessie-${exportedEntries.length + 1}`);
          let candidate = `${prefixNum}_${baseSlug}`;
          let suffix = 2;
          while (usedFolders.has(candidate)) {
            candidate = `${prefixNum}_${baseSlug}_${suffix++}`;
          }
          folderPrefix = candidate;
        }

        const outcome = await addSessionToZipWriter(writer, folderPrefix, session, options);
        if (!outcome.exported) {
          skippedEntries.push({
            id: session.id,
            name: session.name || '',
            reason: outcome.reason || 'Geen foto\'s'
          });
          continue;
        }
        if (folderPrefix) usedFolders.add(folderPrefix);

        exportedEntries.push({
          id: session.id,
          name: session.name || '',
          client_name: outcome.session?.client_name || '',
          location: session.location || '',
          folder: folderPrefix || '/',
          photo_count: outcome.photoCount
        });
      } finally {
        (session.photos || []).forEach(photo => {
          if (photo.filename) URL.revokeObjectURL(photo.filename);
        });
        // Geef Android WebView GC kort ruimte tussen sessies
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    }

    if (!exportedEntries.length) {
      await writer.abort();
      writer = null;
      return showToast('Geen foto\'s gevonden in de geselecteerde sessie(s)');
    }

    if (isBatch) {
      await writer.addText('overzicht.json', JSON.stringify({
        export_version: 2,
        export_date: new Date().toISOString(),
        app: 'Alphatron GeoSnap Mobile',
        session_count: exportedEntries.length,
        sessions: exportedEntries,
        skipped_sessions: skippedEntries
      }, null, 2));
    }

    const done = await writer.finish();
    writer = null;

    // Markeer elke geëxporteerde sessie direct in IndexedDB
    const exportedNow = new Date().toISOString();
    const savedFileName = done?.fileName || zipFileName;
    for (const entry of exportedEntries) {
      try {
        const markRes = await localApi.markSessionExported(entry.id, {
          exported_at: exportedNow,
          file_name: savedFileName,
          photo_count: entry.photo_count,
          source: 'app'
        });
        if (markRes?.success && state.session && state.session.id === entry.id) {
          state.session = { ...state.session, ...markRes.data };
        }
      } catch {}
    }
    if (typeof updateActiveSessionDisplay === 'function') updateActiveSessionDisplay();
    if (typeof loadSessions === 'function') await loadSessions(state.session?.id || '');

    const sizeMb = done?.sizeBytes ? ` (${(done.sizeBytes / (1024 * 1024)).toFixed(1)} MB)` : '';
    if (typeof logAppBreadcrumb === 'function') {
      logAppBreadcrumb('EXPORT_DONE', `${zipFileName}${sizeMb} — ${exportedEntries.length} sessie(s)`);
    }

    if (done && isNativeMobileApp() && done.uri) {
      const share = window.Capacitor?.Plugins?.Share;
      if (share) {
        try {
          await share.share({
            title: isBatch
              ? `GeoSnap export (${exportedEntries.length} sessies)`
              : 'GeoSnap sessie export',
            text: `${done.fileName || zipFileName}${sizeMb}`,
            url: done.uri,
            dialogTitle: isBatch
              ? `Deel ZIP (${exportedEntries.length} sessies)`
              : 'Exporteer ZIP'
          });
        } catch {
          // Gebruiker annuleerde delen; ZIP staat veilig in Documenten
        }
      }
      const skipMsg = skippedEntries.length ? ` (${skippedEntries.length} lege overgeslagen)` : '';
      showToast(
        isBatch
          ? `1 grote ZIP met ${exportedEntries.length} sessies opgeslagen in Documenten/${done.fileName || zipFileName}${sizeMb}${skipMsg}`
          : `ZIP opgeslagen: ${done.fileName || zipFileName}${sizeMb}`
      );
    } else if (!isNativeMobileApp() && isBatch) {
      const skipMsg = skippedEntries.length ? ` (${skippedEntries.length} lege overgeslagen)` : '';
      showToast(`1 grote ZIP met ${exportedEntries.length} sessies gedownload${sizeMb}${skipMsg}`);
    }
  } catch (err) {
    if (writer) {
      try { await writer.abort(); } catch {}
    }
    if (typeof recordJsError === 'function') {
      recordJsError('exportSessions', err);
    }
    showToast(err.message || 'ZIP export mislukt');
  } finally {
    state.exportBusy = false;
  }
}

function withReferenceNumbers(photos) {
  const references = photos
    .filter(photo => photo.type === 'referentie')
    .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
  const used = new Set(references
    .map(photo => Number(photo.reference_number || 0))
    .filter(number => number > 0));
  let next = 1;
  const assigned = new Map();
  references.forEach(photo => {
    const current = Number(photo.reference_number || 0);
    if (current > 0) {
      assigned.set(photo.id, current);
      return;
    }
    while (used.has(next)) next += 1;
    used.add(next);
    assigned.set(photo.id, next);
  });
  return photos.map(photo => photo.type === 'referentie'
    ? { ...photo, reference_number: assigned.get(photo.id) || Number(photo.reference_number || 1) }
    : photo);
}

function stripSessionForExport(session) {
  const { photos, custom_maps, ...clean } = session;
  if (Array.isArray(custom_maps) && custom_maps.length) {
    clean.custom_maps = custom_maps.map(({ blob, ...meta }) => meta);
  }
  if (clean.client_id && typeof getClients === 'function') {
    const clients = getClients();
    const client = clients.find(c => c.id === clean.client_id);
    if (client) {
      clean.client_name = client.name;
    }
  }
  if (clean.quote_config) {
    if (clean.quote_config.subswitch_needed === 'nee') {
      clean.quote_config.subswitch_qty = 0;
    }
  }
  return clean;
}

function stripPhotoForExport(photo, origin) {
  const { blob, filename, ...clean } = photo;
  
  let appX = null;
  let appY = null;
  let appLength = null;
  
  if (photo.latitude != null && photo.longitude != null && origin) {
    const marker = latLngToCanvas(photo.latitude, photo.longitude, origin, TILE_ZOOM);
    appX = Math.round(marker.x);
    appY = Math.round(marker.y);
    
    // destinationPoint function is globally defined in app-map.js
    if (typeof destinationPoint === 'function') {
      const dest = destinationPoint(photo.latitude, photo.longitude, photo.heading || 0, photo.range || 20);
      const destPx = latLngToCanvas(dest[0], dest[1], origin, TILE_ZOOM);
      appLength = Math.round(Math.sqrt(Math.pow(destPx.x - marker.x, 2) + Math.pow(destPx.y - marker.y, 2)));
    }
  }
  
  const isCamera = photo.type !== 'referentie' && !photo.special_kind && photo.camera_number > 0;
  const cameraId = isCamera ? `Cam_${String(photo.camera_number).padStart(2, '0')}` : '';
  
  return {
    ...clean,
    Camera_ID: cameraId,
    App_X: appX,
    App_Y: appY,
    App_Rotation: photo.type === 'referentie' ? null : (photo.heading || 0),
    App_FOV: photo.type === 'referentie' ? null : (photo.fov || 90),
    App_Length: photo.type === 'referentie' ? null : (appLength || 0),
    export_filename: photoExportName(photo)
  };
}

function photoExportName(photo) {
  if (photo.special_kind && photo.special_kind.startsWith('switch_')) {
    const swIdx = photo.special_kind.split('_')[1];
    return `SWITCH-${swIdx}-${padCam(photo.reference_number || 1)}.jpg`;
  }
  if (photo.special_kind === 'central') {
    return `CENTRALE-APPARATUUR-${padCam(photo.reference_number || 1)}.jpg`;
  }
  if (photo.special_kind === 'parking') {
    return `PARKEERMOGELIJKHEID-${padCam(photo.reference_number || 1)}.jpg`;
  }
  if (photo.type === 'referentie') {
    return `REFERENTIE-${padCam(photo.reference_number || 1)}.jpg`;
  }
  const cam = padCam(photo.camera_number || 1);
  const type = sanitizeFileName(photo.type || 'foto');
  const floor = sanitizeFileName(photo.floor || 'BG');
  return `CAM-${cam}_${floor}_${type}.jpg`;
}

function sanitizeFileName(value) {
  return String(value || 'export')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'export';
}

function formatExportStamp(date) {
  const pad = value => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('') + '-' + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('');
}

function formatPhotoStamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatExportStamp(new Date());
  return formatExportStamp(date);
}

function buildPhotosCsv(photos) {
  const headers = [
    'camera_number',
    'type',
    'floor',
    'latitude',
    'longitude',
    'accuracy',
    'heading',
    'fov',
    'range',
    'source',
    'note',
    'reference_number',
    'reference_text',
    'special_kind',
    'special_answer',
    'created_at',
    'export_filename',
    'Camera_ID',
    'App_X',
    'App_Y',
    'App_Rotation',
    'App_FOV',
    'App_Length',
    'cable_type',
    'cable_length',
    'connected_to'
  ];
  const rows = photos.map(photo => headers.map(key => csvCell(photo[key])).join(','));
  return `${headers.join(',')}\n${rows.join('\n')}\n`;
}

function csvCell(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildNotesText(session, photos) {
  const cameras = new Map();
  photos
    .filter(photo => photo.type !== 'referentie')
    .forEach(photo => {
      const cam = Number(photo.camera_number || 1);
      if (!cameras.has(cam)) cameras.set(cam, []);
      if (photo.note) cameras.get(cam).push(`${photo.type}: ${photo.note}`);
    });
  const cameraNumbers = Array.from(new Set([
    ...photos.filter(photo => photo.type !== 'referentie').map(photo => Number(photo.camera_number || 1)),
    ...cameras.keys()
  ])).sort((a, b) => a - b);
  const lines = [
    `Sessie: ${session.name || '-'}`,
    `Locatie: ${session.location || '-'}`,
    `Export: ${new Date().toLocaleString('nl-NL')}`,
    '',
    'Camera opmerkingen'
  ];
  if (!cameraNumbers.length) lines.push('Geen camera\'s vastgelegd.');
  cameraNumbers.forEach(cam => {
    const notes = cameras.get(cam) || [];
    lines.push(`CAM-${padCam(cam)}: ${notes.length ? notes.join(' | ') : '-'}`);
  });
  const references = photos.filter(photo => photo.type === 'referentie' && !photo.special_kind);
  lines.push('', 'Referentiefoto\'s');
  if (!references.length) lines.push('-');
  references.forEach(photo => {
    const details = [photo.reference_text, photo.note].filter(Boolean).join(' | ');
    lines.push(`Referentie ${photo.reference_number || 1}: ${details || '-'}`);
  });
  const specials = photos.filter(photo => photo.special_kind);
  lines.push('', 'Speciale referenties');
  if (!specials.length) lines.push('-');
  specials.forEach(photo => {
    const answer = photo.special_answer || '-';
    lines.push(`${photoDisplayLabel(photo)}: ${answer}`);
  });
  return `${lines.join('\n')}\n`;
}

function buildCameraGeoJson(photos) {
  const features = photos
    .filter(photo => photo.type === 'beeld' && photo.latitude != null && photo.longitude != null)
    .map(photo => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [Number(photo.longitude), Number(photo.latitude)]
      },
      properties: {
        camera_number: Number(photo.camera_number || 1),
        floor: photo.floor || 'BG',
        heading: Number(photo.heading || 0),
        fov: Number(photo.fov || 90),
        range: Number(photo.range || 20),
        photo_id: photo.id,
        export_filename: photo.export_filename
      }
    }));
  return { type: 'FeatureCollection', features };
}

async function buildExportMapPngs(session, photos, options = {}) {
  const floors = Array.from(
    new Set(
      photos.filter(p => p.floor).map(p => p.floor)
    )
  ).sort(typeof compareFloors === 'function' ? compareFloors : undefined);
  if (floors.length === 0) floors.push('BG');
  
  const withCones = await renderMapPng(session, photos, { cones: true, markerSize: options.markerSize });
  const sessionOnly = await renderMapPng(session, photos, { cones: false });
  
  const floorMaps = {};
  for (const floor of floors) {
    floorMaps[floor] = {
      withCones: await renderMapPng(session, photos, { cones: true, markerSize: options.markerSize, floor: floor }),
      sessionOnly: await renderMapPng(session, photos, { cones: false, floor: floor })
    };
  }
  
  return { withCones, sessionOnly, floors: floorMaps };
}

async function renderMapPng(session, photos, options = {}) {
  const width = 1397;
  const height = 1000;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  
  const floorFilter = options.floor;
  
  const cameraPhotos = photos.filter(photo => 
    photo.type === 'beeld' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter)
  );
  
  const parkingPhotos = photos.filter(photo => 
    photo.special_kind === 'parking' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );
  
  const centralPhotos = photos.filter(photo => 
    photo.special_kind === 'central' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );

  const switchPhotos = photos.filter(photo => 
    photo.special_kind && photo.special_kind.startsWith('switch_') && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );
  
  const center = getMapExportCenter([...cameraPhotos, ...parkingPhotos, ...centralPhotos, ...switchPhotos]);
  const centerPx = lonLatToWorldPixel(center.lng, center.lat, TILE_ZOOM);
  const origin = { x: centerPx.x - width / 2, y: centerPx.y - height / 2 };

  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, width, height);

  const exportCustomMap = typeof getActiveCustomMap === 'function'
    ? getActiveCustomMap(floorFilter || 'all', session)
    : null;
  if (exportCustomMap && exportCustomMap.blob && typeof getCustomMapBounds === 'function') {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    try {
      const bitmap = await createImageBitmap(exportCustomMap.blob);
      const mapOrigin = getCustomMapOrigin(session);
      const mapBounds = getCustomMapBounds(exportCustomMap, mapOrigin);
      const swPx = lonLatToWorldPixel(mapBounds[0][1], mapBounds[0][0], TILE_ZOOM);
      const nePx = lonLatToWorldPixel(mapBounds[1][1], mapBounds[1][0], TILE_ZOOM);
      const drawX = swPx.x - origin.x;
      const drawY = nePx.y - origin.y;
      const drawW = nePx.x - swPx.x;
      const drawH = swPx.y - nePx.y;
      ctx.drawImage(bitmap, drawX, drawY, drawW, drawH);
      bitmap.close?.();
    } catch {
      await drawSatelliteTiles(ctx, origin, width, height, TILE_ZOOM);
    }
  } else {
    await drawSatelliteTiles(ctx, origin, width, height, TILE_ZOOM);
  }
  if (options.cones) {
    drawExportCones(ctx, cameraPhotos, origin, options);
    drawExportParking(ctx, parkingPhotos, origin);
    drawExportCentral(ctx, centralPhotos, origin);
    drawExportSwitches(ctx, switchPhotos, origin);
  }
  const pngBlob = await canvasToPngBlob(canvas);
  canvas.width = 0;
  canvas.height = 0;
  return pngBlob;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob(blob => resolve(blob || new Blob()), 'image/png');
  });
}

function getMapExportCenter(cameraPhotos) {
  if (cameraPhotos.length) {
    const lat = cameraPhotos.reduce((sum, photo) => sum + Number(photo.latitude), 0) / cameraPhotos.length;
    const lng = cameraPhotos.reduce((sum, photo) => sum + Number(photo.longitude), 0) / cameraPhotos.length;
    return { lat, lng };
  }
  return {
    lat: state.gps.latitude != null ? state.gps.latitude : 52.08,
    lng: state.gps.longitude != null ? state.gps.longitude : 4.7
  };
}

async function drawSatelliteTiles(ctx, origin, width, height, zoom) {
  const startX = Math.floor(origin.x / TILE_SIZE);
  const endX = Math.floor((origin.x + width) / TILE_SIZE);
  const startY = Math.floor(origin.y / TILE_SIZE);
  const endY = Math.floor((origin.y + height) / TILE_SIZE);
  for (let x = startX; x <= endX; x++) {
    for (let y = startY; y <= endY; y++) {
      try {
        const blob = await getTileBlob(zoom, x, y);
        if (!blob) continue;
        await drawBlobImage(ctx, blob, x * TILE_SIZE - origin.x, y * TILE_SIZE - origin.y, TILE_SIZE, TILE_SIZE);
      } catch {}
    }
  }
}

async function drawBlobImage(ctx, blob, x, y, width, height) {
  if ('createImageBitmap' in window) {
    const bitmap = await createImageBitmap(blob);
    ctx.drawImage(bitmap, x, y, width, height);
    bitmap.close?.();
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    ctx.drawImage(img, x, y, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawMapTitle(ctx, session, width) {
  const title = session.name || 'GeoSnap sessie';
  ctx.save();
  ctx.fillStyle = 'rgba(8, 13, 26, .86)';
  ctx.fillRect(28, 28, Math.min(width - 56, 620), 82);
  ctx.strokeStyle = 'rgba(255, 255, 255, .28)';
  ctx.strokeRect(28, 28, Math.min(width - 56, 620), 82);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px Arial, sans-serif';
  ctx.fillText(title, 54, 80);
  ctx.restore();
}

function drawExportCones(ctx, photos, origin, options = {}) {
  const markerRadius = Math.max(10, Math.min(34, Number(options.markerSize || 18)));
  const fontSize = Math.max(10, Math.round(markerRadius * .95));
  photos.forEach(photo => {
    const cone = computeCone(photo).map(point => latLngToCanvas(point[0], point[1], origin, TILE_ZOOM));
    const marker = latLngToCanvas(photo.latitude, photo.longitude, origin, TILE_ZOOM);
    ctx.save();
    ctx.beginPath();
    cone.forEach((point, idx) => {
      if (idx === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(91, 92, 240, .32)';
    ctx.strokeStyle = '#5b5cf0';
    ctx.lineWidth = 4;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, markerRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#111827';
    ctx.font = `700 ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Number(photo.camera_number || 1)), marker.x, marker.y + 1);
    ctx.restore();
  });
}

function drawExportParking(ctx, photos, origin) {
  photos.forEach(photo => {
    const marker = latLngToCanvas(photo.latitude, photo.longitude, origin, TILE_ZOOM);
    ctx.save();
    ctx.fillStyle = '#2563eb';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    const size = 44;
    ctx.fillRect(marker.x - size / 2, marker.y - size / 2, size, size);
    ctx.strokeRect(marker.x - size / 2, marker.y - size / 2, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', marker.x, marker.y + 1);
    ctx.restore();
  });
}

function drawExportCentral(ctx, photos, origin) {
  photos.forEach(photo => {
    const marker = latLngToCanvas(photo.latitude, photo.longitude, origin, TILE_ZOOM);
    ctx.save();
    ctx.fillStyle = '#c32032';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    const width = 66;
    const height = 44;
    ctx.fillRect(marker.x - width / 2, marker.y - height / 2, width, height);
    ctx.strokeRect(marker.x - width / 2, marker.y - height / 2, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('230V', marker.x, marker.y + 1);
    ctx.restore();
  });
}

function drawExportSwitches(ctx, photos, origin) {
  photos.forEach(photo => {
    const marker = latLngToCanvas(photo.latitude, photo.longitude, origin, TILE_ZOOM);
    ctx.save();
    ctx.fillStyle = '#c32032';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    const width = 66;
    const height = 44;
    ctx.fillRect(marker.x - width / 2, marker.y - height / 2, width, height);
    ctx.strokeRect(marker.x - width / 2, marker.y - height / 2, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = `SW${photo.special_kind.split('_')[1]}`;
    ctx.fillText(label, marker.x, marker.y + 1);
    ctx.restore();
  });
}

function latLngToCanvas(lat, lng, origin, zoom) {
  const point = lonLatToWorldPixel(Number(lng), Number(lat), zoom);
  return { x: point.x - origin.x, y: point.y - origin.y };
}

function lonLatToWorldPixel(lng, lat, zoom) {
  const sinLat = Math.sin(Number(lat) * Math.PI / 180);
  const scale = TILE_SIZE * Math.pow(2, zoom);
  return {
    x: (Number(lng) + 180) / 360 * scale,
    y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale
  };
}

function worldPixelToTile(point) {
  return {
    x: Math.floor(point.x / TILE_SIZE),
    y: Math.floor(point.y / TILE_SIZE)
  };
}

function tileKey(zoom, x, y) {
  return `${zoom}/${x}/${y}`;
}

function tileUrl(zoom, x, y) {
  return TILE_URL_TEMPLATE
    .replace('{z}', zoom)
    .replace('{x}', x)
    .replace('{y}', y);
}

async function getTileBlob(zoom, x, y) {
  const key = tileKey(zoom, x, y);
  const cached = await localGet('tiles', key);
  if (cached?.blob) return cached.blob;
  if (!navigator.onLine) return null;
  const response = await fetch(tileUrl(zoom, x, y), { cache: 'force-cache' });
  if (!response.ok) return null;
  const blob = await response.blob();
  await localPut('tiles', { key, zoom, x, y, blob, updated_at: new Date().toISOString() });
  return blob;
}

async function preloadMapTilesForGps(lat, lng) {
  if (state.mapPreloadBusy || lat == null || lng == null || !navigator.onLine) return;
  const centerTile = worldPixelToTile(lonLatToWorldPixel(lng, lat, TILE_ZOOM));
  const preloadKey = `${TILE_ZOOM}/${centerTile.x}/${centerTile.y}`;
  if (state.mapPreloadKey === preloadKey) return;
  state.mapPreloadKey = preloadKey;
  state.mapPreloadBusy = true;
  const status = $('map-status');
  const previousStatus = status?.textContent;
  if (status) status.textContent = 'Satellietkaart rond GPS vooraf downloaden...';
  try {
    const tasks = [];
    for (let x = centerTile.x - TILE_PRELOAD_RADIUS; x <= centerTile.x + TILE_PRELOAD_RADIUS; x++) {
      for (let y = centerTile.y - TILE_PRELOAD_RADIUS; y <= centerTile.y + TILE_PRELOAD_RADIUS; y++) {
        tasks.push(getTileBlob(TILE_ZOOM, x, y).catch(() => null));
      }
    }
    await Promise.all(tasks);
    if (status) status.textContent = 'Satellietkaart lokaal beschikbaar voor UNV wifi.';
  } finally {
    state.mapPreloadBusy = false;
    if (previousStatus) setTimeout(() => {
      if (status && status.textContent === 'Satellietkaart lokaal beschikbaar voor UNV wifi.') status.textContent = previousStatus;
    }, 3000);
  }
}

function blobChunkToBase64(chunk) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Kon bestandsdeel niet lezen'));
    reader.readAsDataURL(chunk);
  });
}

async function writeBlobToAndroidFile(filePath, blob) {
  const filesystem = window.Capacitor?.Plugins?.Filesystem;
  if (!filesystem) throw new Error('Filesystem plugin niet beschikbaar');

  // 1.5 MB chunks (veelvoud van 3 bytes zodat base64-blokken exact aansluiten zonder paddingfouten)
  const CHUNK_SIZE = 1536 * 1024;
  let offset = 0;
  let first = true;
  let lastUri = '';

  while (offset < blob.size || first) {
    const slice = blob.slice(offset, offset + CHUNK_SIZE);
    const base64Chunk = await blobChunkToBase64(slice);
    if (first) {
      const saved = await filesystem.writeFile({
        path: filePath,
        data: base64Chunk,
        directory: 'DOCUMENTS',
        recursive: true
      });
      lastUri = saved?.uri || '';
      first = false;
    } else {
      await filesystem.appendFile({
        path: filePath,
        data: base64Chunk,
        directory: 'DOCUMENTS'
      });
    }
    offset += CHUNK_SIZE;
  }

  try {
    const uriResult = await filesystem.getUri({ path: filePath, directory: 'DOCUMENTS' });
    if (uriResult?.uri) lastUri = uriResult.uri;
  } catch {}
  return lastUri;
}

async function saveZipBlob(fileName, blob, options = {}) {
  const shareNow = options.shareNow !== false;
  const filesystem = window.Capacitor?.Plugins?.Filesystem;
  const share = window.Capacitor?.Plugins?.Share;

  if (isNativeMobileApp() && filesystem) {
    const uri = await writeBlobToAndroidFile(fileName, blob);
    if (shareNow && share && uri) {
      await share.share({
        title: 'GeoSnap sessie export',
        text: fileName,
        url: uri,
        dialogTitle: 'Exporteer ZIP'
      });
      showToast('ZIP export klaar om te delen');
    } else if (shareNow) {
      showToast(`ZIP opgeslagen: ${fileName}`);
    }
    return { uri, fileName };
  }

  const downloadName = fileName.includes('/') ? fileName.split('/').pop() : fileName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  if (shareNow) showToast('ZIP download gestart');
  return { uri: '', fileName: downloadName };
}

async function saveZipFile(fileName, base64) {
  return await saveZipBlob(fileName, base64ToBlob(base64, 'application/zip'), { shareNow: true });
}

function base64ToBlob(base64, type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function renderCameraLocationMapPng(session, photos, targetPhoto, options = {}) {
  const width = options.width || 300;
  const height = options.height || 300;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  
  const floorFilter = targetPhoto.floor;
  
  const cameraPhotos = photos.filter(photo => 
    photo.type === 'beeld' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter)
  );
  
  const parkingPhotos = photos.filter(photo => 
    photo.special_kind === 'parking' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );
  
  const centralPhotos = photos.filter(photo => 
    photo.special_kind === 'central' && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );

  const switchPhotos = photos.filter(photo => 
    photo.special_kind && photo.special_kind.startsWith('switch_') && 
    photo.latitude != null && 
    photo.longitude != null &&
    (!floorFilter || photo.floor === floorFilter || (!photo.floor && floorFilter === 'BG'))
  );

  const targetPx = lonLatToWorldPixel(targetPhoto.longitude, targetPhoto.latitude, TILE_ZOOM);
  const origin = { x: targetPx.x - width / 2, y: targetPx.y - height / 2 };

  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, width, height);

  const exportCustomMap = typeof getActiveCustomMap === 'function'
    ? getActiveCustomMap(floorFilter || 'all', session)
    : null;
  if (exportCustomMap && exportCustomMap.blob && typeof getCustomMapBounds === 'function') {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    try {
      const bitmap = await createImageBitmap(exportCustomMap.blob);
      const mapOrigin = getCustomMapOrigin(session);
      const mapBounds = getCustomMapBounds(exportCustomMap, mapOrigin);
      const swPx = lonLatToWorldPixel(mapBounds[0][1], mapBounds[0][0], TILE_ZOOM);
      const nePx = lonLatToWorldPixel(mapBounds[1][1], mapBounds[1][0], TILE_ZOOM);
      const drawX = swPx.x - origin.x;
      const drawY = nePx.y - origin.y;
      const drawW = nePx.x - swPx.x;
      const drawH = swPx.y - nePx.y;
      ctx.drawImage(bitmap, drawX, drawY, drawW, drawH);
      bitmap.close?.();
    } catch {
      await drawSatelliteTiles(ctx, origin, width, height, TILE_ZOOM);
    }
  } else {
    await drawSatelliteTiles(ctx, origin, width, height, TILE_ZOOM);
  }
  
  drawExportCones(ctx, cameraPhotos, origin, options);
  drawExportParking(ctx, parkingPhotos, origin);
  drawExportCentral(ctx, centralPhotos, origin);
  drawExportSwitches(ctx, switchPhotos, origin);
  
  const cropBlob = await canvasToPngBlob(canvas);
  canvas.width = 0;
  canvas.height = 0;
  return cropBlob;
}
