// Leaflet map, camera cone editing, and geographic helpers.
function createGpsCenterControl(onClick) {
  let buttonEl = null;
  const GpsControl = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control leaflet-control-gps-center');
      const btn = L.DomUtil.create('button', 'leaflet-gps-center-btn', container);
      btn.type = 'button';
      btn.title = 'Centreer op huidige GPS-locatie';
      btn.setAttribute('aria-label', 'Centreer op huidige GPS-locatie');
      btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4"></circle>
        <circle cx="12" cy="12" r="7.5" stroke-opacity="0.35"></circle>
        <line x1="12" y1="2" x2="12" y2="5"></line>
        <line x1="12" y1="19" x2="12" y2="22"></line>
        <line x1="2" y1="12" x2="5" y2="12"></line>
        <line x1="19" y1="12" x2="22" y2="12"></line>
      </svg>`;
      L.DomEvent.disableClickPropagation(container);
      L.DomEvent.disableScrollPropagation(container);
      L.DomEvent.on(btn, 'click', (e) => {
        L.DomEvent.preventDefault(e);
        onClick();
      });
      buttonEl = btn;
      return container;
    }
  });
  return {
    control: new GpsControl(),
    getButton: () => buttonEl
  };
}

function centerMapManuallyOnGps() {
  initMap();
  if (!state.map) return;
  if (state.gps.latitude == null || state.gps.longitude == null) {
    showToast('Wachten op GPS-signaal...');
    if (typeof startGps === 'function') startGps();
    return;
  }
  const targetZoom = Math.max(state.map.getZoom() || 18, 19);
  state.map.setView([state.gps.latitude, state.gps.longitude], targetZoom, { animate: true });
  state.mapCenteredOnGps = true;
  state.mapUserInteracted = false;
  state.gpsCenterBtnEl?.classList.add('centered');
  $('map-status').textContent = `Kaart gecentreerd op GPS (+/-${Math.round(state.gps.accuracy || 0)}m).`;
}

function centerStartupMapManuallyOnGps() {
  if (!state.startupMap) return;
  if (state.gps.latitude == null || state.gps.longitude == null) {
    showToast('Wachten op GPS-signaal...');
    if (typeof startGps === 'function') startGps();
    return;
  }
  const targetZoom = Math.max(state.startupMap.getZoom() || 17, 17);
  state.startupMap.setView([state.gps.latitude, state.gps.longitude], targetZoom, { animate: true });
  state.startupMapCenteredOnGps = true;
  state.startupMapUserInteracted = false;
  state.startupGpsCenterBtnEl?.classList.add('centered');
}

function initMap() {
  if (state.map || !window.L) return;
  const center = state.gps.latitude != null ? [state.gps.latitude, state.gps.longitude] : [52.08, 4.7];
  state.map = L.map('camera-map', { center, zoom: 18 });
  state.tileLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20,
    attribution: 'Tiles Esri'
  }).addTo(state.map);

  const gpsCtrl = createGpsCenterControl(centerMapManuallyOnGps);
  gpsCtrl.control.addTo(state.map);
  state.gpsCenterBtnEl = gpsCtrl.getButton();

  state.map.on('dragstart', () => {
    state.mapUserInteracted = true;
    state.gpsCenterBtnEl?.classList.remove('centered');
  });
  
  const downloadBtn = document.getElementById('btn-download-map');
  if (downloadBtn) downloadBtn.style.display = 'inline-block';
}

function getCustomMapOrigin(session = state.session) {
  if (session?.custom_map_origin && session.custom_map_origin.lat != null && session.custom_map_origin.lng != null) {
    return session.custom_map_origin;
  }
  const firstCam = state.photos.find(p => p.latitude != null && p.longitude != null);
  if (firstCam) return { lat: Number(firstCam.latitude), lng: Number(firstCam.longitude) };
  if (state.gps.latitude != null && state.gps.longitude != null) {
    return { lat: Number(state.gps.latitude), lng: Number(state.gps.longitude) };
  }
  const c = state.map?.getCenter?.();
  if (c) return { lat: c.lat, lng: c.lng };
  return { lat: 52.08, lng: 4.7 };
}

function getCustomMapBounds(customMap, origin = getCustomMapOrigin()) {
  const widthMeters = Math.max(10, Number(customMap?.widthMeters || 80));
  const aspect = (customMap?.imgHeight && customMap?.imgWidth)
    ? (customMap.imgHeight / customMap.imgWidth)
    : 0.75;
  const heightMeters = widthMeters * aspect;
  const latDelta = (heightMeters / 2) / 111320;
  const cosLat = Math.max(0.1, Math.cos((origin.lat * Math.PI) / 180));
  const lngDelta = (widthMeters / 2) / (111320 * cosLat);
  return [
    [origin.lat - latDelta, origin.lng - lngDelta],
    [origin.lat + latDelta, origin.lng + lngDelta]
  ];
}

function getActiveCustomMap(floorHint = null, session = state.session) {
  const maps = session?.custom_maps;
  if (!Array.isArray(maps) || !maps.length) return null;
  if (floorHint && floorHint !== 'all') {
    const exact = maps.find(m => m.floor === floorHint);
    if (exact) return exact;
  }
  if (!floorHint && state.activeFloorLayers && state.activeFloorLayers.size === 1) {
    const onlyFloor = Array.from(state.activeFloorLayers)[0];
    const exact = maps.find(m => m.floor === onlyFloor);
    if (exact) return exact;
  }
  return maps.find(m => m.floor === 'all') || maps[0] || null;
}

function isLatLngInsideBounds(lat, lng, bounds) {
  if (lat == null || lng == null || !bounds) return false;
  return lat >= bounds[0][0] && lat <= bounds[1][0] && lng >= bounds[0][1] && lng <= bounds[1][1];
}

function applyCustomMapOverlay(floorHint = null) {
  if (!state.map) return null;
  const mapEl = $('camera-map');
  const toggleBtn = $('btn-toggle-map-source');
  const activeCustom = getActiveCustomMap(floorHint);

  if (state.customMapOverlay) {
    state.map.removeLayer(state.customMapOverlay);
    state.customMapOverlay = null;
  }
  if (state.customMapObjectUrl) {
    URL.revokeObjectURL(state.customMapObjectUrl);
    state.customMapObjectUrl = null;
  }

  if (activeCustom && activeCustom.blob && state.useCustomMap) {
    if (state.tileLayer && state.map.hasLayer(state.tileLayer)) {
      state.map.removeLayer(state.tileLayer);
    }
    const origin = getCustomMapOrigin();
    const bounds = getCustomMapBounds(activeCustom, origin);
    const url = URL.createObjectURL(activeCustom.blob);
    state.customMapObjectUrl = url;
    state.customMapOverlay = L.imageOverlay(url, bounds, { interactive: false, opacity: 1 }).addTo(state.map);
    state.customMapOverlay.bringToBack();
    mapEl?.classList.add('custom-map-active');
    if (toggleBtn) {
      toggleBtn.style.display = 'inline-flex';
      toggleBtn.textContent = '🛰️ Satelliet';
    }
    return { customMap: activeCustom, bounds, origin };
  }

  if (state.tileLayer && !state.map.hasLayer(state.tileLayer)) {
    state.tileLayer.addTo(state.map);
  }
  mapEl?.classList.remove('custom-map-active');
  if (toggleBtn) {
    if (activeCustom) {
      toggleBtn.style.display = 'inline-flex';
      toggleBtn.textContent = '🗺️ Custom kaart';
    } else {
      toggleBtn.style.display = 'none';
    }
  }
  return null;
}

function toggleMapSource() {
  state.useCustomMap = !state.useCustomMap;
  renderMap({ forceFitBounds: true });
  showToast(state.useCustomMap ? 'Custom kaart actief' : 'Satellietkaart actief');
}

function openCustomMapModal() {
  if (!state.session) {
    openSessionModal();
    return showToast('Start of open eerst een sessie');
  }
  const floorSelect = $('custom-map-floor');
  if (floorSelect) {
    const activeFloor = (state.activeFloorLayers && state.activeFloorLayers.size === 1)
      ? Array.from(state.activeFloorLayers)[0]
      : 'all';
    floorSelect.value = activeFloor;
    if (!floorSelect.value) floorSelect.value = 'all';
  }
  const addrInput = $('custom-map-address-query');
  if (addrInput && !addrInput.value.trim() && state.session.location) {
    addrInput.value = state.session.location;
  }
  const resultsEl = $('custom-map-address-results');
  if (resultsEl) resultsEl.innerHTML = '';
  renderCustomMapsList();
  $('custom-map-modal').classList.add('open');
  document.body.classList.add('modal-open');
}

function closeCustomMapModal() {
  $('custom-map-modal')?.classList.remove('open');
  document.body.classList.remove('modal-open');
}

function renderCustomMapsList() {
  const listEl = $('custom-maps-list');
  if (!listEl) return;
  const maps = state.session?.custom_maps || [];
  if (!maps.length) {
    listEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; margin: 0;">Nog geen custom kaart toegevoegd voor deze sessie.</p>';
    return;
  }
  listEl.innerHTML = '';
  maps.forEach(item => {
    const row = document.createElement('div');
    row.className = 'custom-map-item';
    const thumbUrl = item.blob ? URL.createObjectURL(item.blob) : '';
    const floorLabel = item.floor === 'all' ? 'Alle verdiepingen' : item.floor;
    row.innerHTML = `
      <img src="${thumbUrl}" alt="${escapeHtml(item.name || 'Custom kaart')}" />
      <div style="min-width: 0;">
        <strong style="font-size: 0.84rem; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(floorLabel)}</strong>
        <span class="muted" style="font-size: 0.76rem;">Breedte: ${Number(item.widthMeters || 80)}m · ${item.imgWidth || '?'}×${item.imgHeight || '?'}px</span>
      </div>
      <button class="secondary danger" type="button" style="min-height: 32px; padding: 0 10px; font-size: 0.78rem;">Verwijder</button>
    `;
    row.querySelector('img')?.addEventListener('load', () => {
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    });
    row.querySelector('button')?.addEventListener('click', () => deleteCustomMap(item.id));
    listEl.appendChild(row);
  });
}

async function handleCustomMapFile(file) {
  if (!file || !state.session) return;
  try {
    showToast('Custom kaart verwerken...');
    const processedBlob = typeof limitImageBlob === 'function'
      ? await limitImageBlob(file, 2400, 0.90)
      : file;
    const bitmap = await createImageBitmap(processedBlob);
    const imgWidth = bitmap.width;
    const imgHeight = bitmap.height;
    bitmap.close?.();

    const floor = $('custom-map-floor')?.value || 'all';
    const widthMeters = Math.max(10, Math.min(500, Number($('custom-map-width-m')?.value || 80)));
    const origin = getCustomMapOrigin();
    const existing = Array.isArray(state.session.custom_maps) ? state.session.custom_maps.filter(m => m.floor !== floor) : [];
    const newItem = {
      id: uuid(),
      floor,
      widthMeters,
      imgWidth,
      imgHeight,
      name: file.name || `custom-kaart-${floor}.jpg`,
      blob: processedBlob,
      created_at: new Date().toISOString()
    };
    const updatedMaps = [...existing, newItem];
    const res = await localApi.updateSession(state.session.id, {
      custom_maps: updatedMaps,
      custom_map_origin: origin
    });
    if (!res.success) throw new Error(res.error || 'Custom kaart opslaan mislukt');
    state.session.custom_maps = updatedMaps;
    state.session.custom_map_origin = origin;
    state.useCustomMap = true;
    state.mapUserInteracted = false;

    renderCustomMapsList();
    renderMap({ forceFitBounds: true });
    closeCustomMapModal();
    showToast('Custom kaart toegevoegd en geactiveerd');
  } catch (err) {
    showToast(err.message || 'Custom kaart laden mislukt');
  }
}

async function deleteCustomMap(mapId) {
  if (!state.session) return;
  const updatedMaps = (state.session.custom_maps || []).filter(m => m.id !== mapId);
  const res = await localApi.updateSession(state.session.id, { custom_maps: updatedMaps });
  if (!res.success) return showToast(res.error || 'Verwijderen mislukt');
  state.session.custom_maps = updatedMaps;
  renderCustomMapsList();
  renderMap({ forceFitBounds: true });
  showToast('Custom kaart verwijderd');
}

async function fetchJsonWithFallback(url) {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    const http = typeof getCapacitorHttp === 'function' ? getCapacitorHttp() : null;
    if (typeof isNativeMobileApp === 'function' && isNativeMobileApp() && http) {
      const nativeRes = await http.get({
        url,
        headers: { Accept: 'application/json', 'User-Agent': 'AlphatronGeoSnapMobile/1.0' }
      });
      if (nativeRes.status >= 200 && nativeRes.status < 300) {
        return typeof nativeRes.data === 'string' ? JSON.parse(nativeRes.data) : nativeRes.data;
      }
    }
    throw err;
  }
}

async function searchCustomMapAddress() {
  const input = $('custom-map-address-query');
  const resultsEl = $('custom-map-address-results');
  const btn = $('btn-search-custom-map-address');
  const query = input ? input.value.trim() : '';
  if (!query) return showToast('Vul een straatnaam en plaats in');
  if (!navigator.onLine) return showToast('Internetverbinding is nodig om adressen te zoeken');

  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }
  if (resultsEl) {
    resultsEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; margin: 0;">Adres zoeken...</p>';
  }

  try {
    let matches = [];

    // 1. Probeer PDOK Locatieserver (snel en zeer nauwkeurig voor Nederlandse adressen)
    try {
      const pdokUrl = `https://api.pdok.nl/bzk/locatieserver/search/v3_1/free?q=${encodeURIComponent(query)}&rows=5&fq=${encodeURIComponent('type:(adres OR weg OR woonplaats OR perceel)')}`;
      const pdok = await fetchJsonWithFallback(pdokUrl);
      const docs = pdok?.response?.docs || [];
      matches = docs
        .map(doc => {
          const m = /POINT\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/i.exec(doc.centroide_ll || '');
          if (!m) return null;
          return {
            label: doc.weergavenaam || query,
            type: doc.type || 'adres',
            lng: Number(m[1]),
            lat: Number(m[2])
          };
        })
        .filter(Boolean);
    } catch {}

    // 2. Fallback naar OpenStreetMap Nominatim (o.a. buitenland of als PDOK niets vond)
    if (!matches.length) {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(query)}`;
      const nom = await fetchJsonWithFallback(nomUrl);
      if (Array.isArray(nom)) {
        matches = nom.map(item => ({
          label: item.display_name || query,
          type: item.type || 'locatie',
          lat: Number(item.lat),
          lng: Number(item.lon)
        })).filter(m => !Number.isNaN(m.lat) && !Number.isNaN(m.lng));
      }
    }

    if (!resultsEl) return;
    if (!matches.length) {
      resultsEl.innerHTML = '<p class="muted" style="font-size: 0.8rem; margin: 0;">Geen locaties gevonden. Probeer straatnaam + plaatsnaam.</p>';
      return;
    }

    resultsEl.innerHTML = '';
    matches.forEach(item => {
      const row = document.createElement('div');
      row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface);';
      row.innerHTML = `
        <div style="min-width: 0; flex: 1;">
          <strong style="font-size: 0.82rem; display: block; line-height: 1.25;">${escapeHtml(item.label)}</strong>
          <span class="muted" style="font-size: 0.74rem;">${item.lat.toFixed(5)}, ${item.lng.toFixed(5)}</span>
        </div>
        <button type="button" style="min-height: 34px; padding: 0 10px; font-size: 0.78rem; white-space: nowrap;">📥 Download</button>
      `;
      const dlBtn = row.querySelector('button');
      dlBtn.addEventListener('click', () => downloadCustomMapForLocation(item, dlBtn));
      resultsEl.appendChild(row);
    });
  } catch (err) {
    if (resultsEl) {
      resultsEl.innerHTML = `<p class="muted" style="font-size: 0.8rem; margin: 0;">Zoeken mislukt: ${escapeHtml(err.message || err)}</p>`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Zoek';
    }
  }
}

async function fetchCustomTileBlob(style, z, x, y) {
  if (style === 'satellite' && typeof getTileBlob === 'function') {
    return await getTileBlob(z, x, y);
  }
  const url = style === 'street'
    ? `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
    : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  try {
    const res = await fetch(url, { cache: 'force-cache' });
    if (res.ok) return await res.blob();
  } catch {}
  const http = typeof getCapacitorHttp === 'function' ? getCapacitorHttp() : null;
  if (typeof isNativeMobileApp === 'function' && isNativeMobileApp() && http) {
    const nativeRes = await http.get({
      url,
      responseType: 'arraybuffer',
      headers: { 'User-Agent': 'AlphatronGeoSnapMobile/1.0' }
    });
    if (nativeRes.status >= 200 && nativeRes.status < 300 && typeof capacitorResponseToBlob === 'function') {
      return capacitorResponseToBlob(nativeRes);
    }
  }
  return null;
}

async function downloadCustomMapForLocation(location, triggerBtn) {
  if (!state.session) return showToast('Start of open eerst een sessie');
  if (!navigator.onLine) return showToast('Internetverbinding is nodig om de kaart te downloaden');

  const floor = $('custom-map-floor')?.value || 'all';
  const requestedWidth = Math.max(10, Math.min(1000, Number($('custom-map-width-m')?.value || 80)));
  // Laad altijd minimaal 200m boven, 200m onder, 200m links en 200m rechts rondom de locatie (400m x 400m)
  const marginMeters = 200;
  const totalWidthMeters = Math.max(marginMeters * 2, requestedWidth + marginMeters * 2);
  const tileStyle = $('custom-map-tile-style')?.value || 'satellite';
  const origin = { lat: Number(location.lat), lng: Number(location.lng) };
  const aspect = 1; // Vierkant gebied: evenveel meter boven/onder als links/rechts
  const zoom = totalWidthMeters <= 520 ? 19 : totalWidthMeters <= 900 ? 18 : 17;

  const tempMeta = { widthMeters: totalWidthMeters, imgWidth: 2400, imgHeight: Math.round(2400 * aspect) };
  const bounds = getCustomMapBounds(tempMeta, origin);
  const swPx = lonLatToWorldPixel(bounds[0][1], bounds[0][0], zoom);
  const nePx = lonLatToWorldPixel(bounds[1][1], bounds[1][0], zoom);

  const rawW = Math.max(1, nePx.x - swPx.x);
  const rawH = Math.max(1, swPx.y - nePx.y);
  const startX = Math.floor(swPx.x / TILE_SIZE);
  const endX = Math.floor(nePx.x / TILE_SIZE);
  const startY = Math.floor(nePx.y / TILE_SIZE);
  const endY = Math.floor(swPx.y / TILE_SIZE);

  const tiles = [];
  for (let x = startX; x <= endX; x++) {
    for (let y = startY; y <= endY; y++) {
      tiles.push({ x, y });
    }
  }

  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = `⏳ 0/${tiles.length}`;
  }

  try {
    const outW = Math.min(2400, Math.max(1200, Math.round(rawW)));
    const outH = Math.round(outW * (rawH / rawW));
    const scaleX = outW / rawW;
    const scaleY = outH / rawH;

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 0, outW, outH);

    let done = 0;
    let loadedCount = 0;
    const batchSize = 6;
    for (let i = 0; i < tiles.length; i += batchSize) {
      const batch = tiles.slice(i, i + batchSize);
      await Promise.all(batch.map(async ({ x, y }) => {
        try {
          const blob = await fetchCustomTileBlob(tileStyle, zoom, x, y);
          if (!blob) return;
          const drawX = (x * TILE_SIZE - swPx.x) * scaleX;
          const drawY = (y * TILE_SIZE - nePx.y) * scaleY;
          const drawW = TILE_SIZE * scaleX + 0.5;
          const drawH = TILE_SIZE * scaleY + 0.5;
          await drawBlobImage(ctx, blob, drawX, drawY, drawW, drawH);
          loadedCount += 1;
        } catch {}
      }));
      done += batch.length;
      if (triggerBtn) triggerBtn.textContent = `⏳ ${done}/${tiles.length}`;
    }

    if (loadedCount === 0) {
      throw new Error('Geen kaarttegels kunnen downloaden voor deze locatie');
    }

    const imageBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.90));
    if (!imageBlob) throw new Error('Kaartafbeelding kon niet worden aangemaakt');

    const existing = Array.isArray(state.session.custom_maps)
      ? state.session.custom_maps.filter(m => m.floor !== floor)
      : [];
    const newItem = {
      id: uuid(),
      floor,
      widthMeters: totalWidthMeters,
      imgWidth: outW,
      imgHeight: outH,
      isAddressMap: true,
      name: location.label || `Locatie ${origin.lat.toFixed(4)}, ${origin.lng.toFixed(4)}`,
      blob: imageBlob,
      created_at: new Date().toISOString()
    };
    const updatedMaps = [...existing, newItem];
    const res = await localApi.updateSession(state.session.id, {
      custom_maps: updatedMaps,
      custom_map_origin: origin
    });
    if (!res.success) throw new Error(res.error || 'Custom kaart opslaan mislukt');

    state.session.custom_maps = updatedMaps;
    state.session.custom_map_origin = origin;
    state.useCustomMap = true;
    state.mapUserInteracted = false;

    renderCustomMapsList();
    renderMap({ fitBounds: false });
    if (state.map) {
      state.map.setView([origin.lat, origin.lng], 19, { animate: false });
      setTimeout(() => state.map?.invalidateSize(), 100);
    }
    closeCustomMapModal();
    showToast(`Kaart (${totalWidthMeters}m × ${totalWidthMeters}m) gedownload voor ${location.label}`);
  } catch (err) {
    showToast(err.message || 'Downloaden van kaart mislukt');
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = '📥 Download';
    }
  }
}

function centerMapOnGps(lat, lng, accuracy) {
  if (!window.L) return;

  if (state.startupMap) {
    if (!state.startupMapCenteredOnGps && !state.startupMapUserInteracted) {
      state.startupMap.setView([lat, lng], 17);
      state.startupMapCenteredOnGps = true;
      state.startupGpsCenterBtnEl?.classList.add('centered');
    }
    if (state.startupGpsMarker) {
      state.startupGpsMarker.setLatLng([lat, lng]);
      state.startupGpsMarker.setRadius(Math.max(10, Number(accuracy || 0)));
    } else {
      state.startupGpsMarker = L.circle([lat, lng], {
        radius: Math.max(10, Number(accuracy || 0)),
        color: '#10b981',
        weight: 1,
        fillColor: '#10b981',
        fillOpacity: .12
      }).addTo(state.startupMap);
    }
  }

  initMap();
  if (!state.map) return;
  state.gpsItems.forEach(item => item.remove());
  state.gpsItems = [];
  const hasCameraPhotos = state.photos.some(photo => photo.type === 'beeld' && photo.latitude != null && photo.longitude != null);
  const point = [lat, lng];
  const dot = L.circleMarker(point, {
    radius: 7,
    color: '#ffffff',
    weight: 2,
    fillColor: '#10b981',
    fillOpacity: 1
  }).addTo(state.map);
  const circle = L.circle(point, {
    radius: Math.max(3, Number(accuracy || 0)),
    color: '#10b981',
    weight: 1,
    fillColor: '#10b981',
    fillOpacity: .12
  }).addTo(state.map);
  state.gpsItems.push(circle, dot);

  // Centreer alleen automatisch de eerste keer (voorkomt rubberbanding bij schuiven)
  if (!hasCameraPhotos && !state.mapCenteredOnGps && !state.mapUserInteracted) {
    state.map.setView(point, 19);
    state.mapCenteredOnGps = true;
    state.gpsCenterBtnEl?.classList.add('centered');
    $('map-status').textContent = `Kaart gecentreerd op GPS (+/-${Math.round(accuracy || 0)}m).`;
  } else if (!state.mapCenteredOnGps && hasCameraPhotos) {
    state.mapCenteredOnGps = true;
  }
}

function renderMap(options = {}) {
  const { fitBounds = true, forceFitBounds = false } = (options && typeof options === 'object' && !options.target) ? options : {};
  if (!window.L) {
    $('map-status').textContent = 'Kaartbibliotheek niet geladen. Internet is nodig voor de kaartweergave.';
    updateConePrompt();
    return;
  }
  initMap();
  if (!state.map) return;
  state.mapItems.forEach(item => item.remove());
  state.mapItems = [];

  const allMapPhotos = state.photos.filter(photo => 
    photo.latitude != null && photo.longitude != null &&
    (photo.type === 'beeld' || photo.special_kind === 'parking' || photo.special_kind === 'central' || (photo.special_kind && photo.special_kind.startsWith('switch_')))
  );

  const uniqueFloors = Array.from(
    new Set(allMapPhotos.map(p => p.floor || 'Begane grond'))
  ).sort(compareFloors);

  if (!state.activeFloorLayers || !state.activeFloorLayers.size) {
    state.activeFloorLayers = new Set(uniqueFloors.length ? uniqueFloors : ['Begane grond']);
  }

  // Clear previous layer groups and controls
  if (state.floorLayerGroups) {
    Object.values(state.floorLayerGroups).forEach(group => {
      if (state.map.hasLayer(group)) state.map.removeLayer(group);
      group.clearLayers();
    });
  }
  state.floorLayerGroups = {};
  if (state.mapLayerControl) {
    state.map.removeControl(state.mapLayerControl);
    state.mapLayerControl = null;
  }

  // Create an L.layerGroup per floor
  uniqueFloors.forEach(floor => {
    state.floorLayerGroups[floor] = L.layerGroup();
  });

  // Populate map-floor-select dropdown
  const floorSelect = $('map-floor-select');
  if (floorSelect) {
    let html = '<option value="all">Alle verdiepingen</option>';
    uniqueFloors.forEach(f => {
      html += `<option value="${f}">${f}</option>`;
    });
    floorSelect.innerHTML = html;
    if (state.activeFloorLayers.size === uniqueFloors.length && uniqueFloors.length > 0) {
      floorSelect.value = 'all';
    } else if (state.activeFloorLayers.size === 1) {
      floorSelect.value = Array.from(state.activeFloorLayers)[0];
    } else {
      floorSelect.value = 'all';
    }
  }

  const cameraPhotos = allMapPhotos.filter(p => p.type === 'beeld');
  const parkingPhotos = allMapPhotos.filter(p => p.special_kind === 'parking');
  const centralPhotos = allMapPhotos.filter(p => p.special_kind === 'central');
  const switchPhotos = allMapPhotos.filter(p => p.special_kind && p.special_kind.startsWith('switch_'));

  const activeFloorHint = (state.activeFloorLayers && state.activeFloorLayers.size === 1)
    ? Array.from(state.activeFloorLayers)[0]
    : null;
  const customOverlayInfo = applyCustomMapOverlay(activeFloorHint);

  if (!allMapPhotos.length) {
    if (customOverlayInfo) {
      if (forceFitBounds || (fitBounds && !state.mapUserInteracted)) {
        if (customOverlayInfo.customMap?.isAddressMap) {
          state.map.setView([customOverlayInfo.origin.lat, customOverlayInfo.origin.lng], 19, { animate: false });
        } else {
          state.map.fitBounds(customOverlayInfo.bounds, { padding: [20, 20], maxZoom: 20 });
        }
      }
      $('map-status').textContent = 'Custom kaart actief. Maak foto\'s om camera cones op de plattegrond te plaatsen.';
    } else if (state.gps.latitude != null) {
      centerMapOnGps(state.gps.latitude, state.gps.longitude, state.gps.accuracy);
    } else {
      $('map-status').textContent = 'GPS zoeken voor kaartlocatie.';
    }
    $('selected-camera').textContent = 'Geen camera geselecteerd';
    renderFloorLayersBar(uniqueFloors, allMapPhotos);
    updateConePrompt();
    return;
  }

  const pending = state.pendingConePhotoId ? state.photos.find(photo => photo.id === state.pendingConePhotoId) : null;
  const pendingParking = state.pendingParkingPhotoId ? state.photos.find(photo => photo.id === state.pendingParkingPhotoId) : null;
  const pendingCentral = state.pendingCentralPhotoId ? state.photos.find(photo => photo.id === state.pendingCentralPhotoId) : null;
  const pendingLabel = pendingCentral ? (pendingCentral.special_kind === 'central' ? '230V' : `SW${pendingCentral.special_kind.split('_')[1]}`) : '';
  $('map-status').textContent = pendingCentral
    ? `Sleep het ${pendingLabel} icoon naar de juiste locatie.`
    : pendingParking
    ? 'Sleep de blauwe P naar de parkeermogelijkheid.'
    : pending
    ? `${cameraPhotos.length} camera's op kaart. Alleen CAM-${padCam(pending.camera_number)} is nu bewerkbaar.`
    : `${cameraPhotos.length} camera's, ${parkingPhotos.length} parkeerpunt(en), ${centralPhotos.length} centrale en ${switchPhotos.length} switch(es) op kaart. Sleep markers om posities te corrigeren.`;

  // Add all items into their respective floor layer group
  cameraPhotos.forEach(photo => {
    const floor = photo.floor || 'Begane grond';
    addCameraToMap(photo, state.floorLayerGroups[floor]);
  });
  parkingPhotos.forEach(photo => {
    const floor = photo.floor || 'Begane grond';
    addSpecialMarkerToMap(photo, state.floorLayerGroups[floor]);
  });
  centralPhotos.forEach(photo => {
    const floor = photo.floor || 'Begane grond';
    addSpecialMarkerToMap(photo, state.floorLayerGroups[floor]);
  });
  switchPhotos.forEach(photo => {
    const floor = photo.floor || 'Begane grond';
    addSpecialMarkerToMap(photo, state.floorLayerGroups[floor]);
  });

  // Attach active layer groups to map and compute visible bounds
  const bounds = [];
  uniqueFloors.forEach(floor => {
    const group = state.floorLayerGroups[floor];
    if (state.activeFloorLayers.has(floor)) {
      group.addTo(state.map);
      allMapPhotos.filter(p => (p.floor || 'Begane grond') === floor).forEach(p => {
        bounds.push([p.latitude, p.longitude]);
      });
    }
  });

  // Add Leaflet layer control on map
  if (uniqueFloors.length > 0) {
    const overlayLayers = {};
    uniqueFloors.forEach(f => {
      overlayLayers[`Verdieping: ${f}`] = state.floorLayerGroups[f];
    });
    state.mapLayerControl = L.control.layers(null, overlayLayers, { collapsed: true, position: 'topright' }).addTo(state.map);
  }

  // Render quick interactive floor chips bar
  renderFloorLayersBar(uniqueFloors, allMapPhotos);

  if (customOverlayInfo && !customOverlayInfo.customMap?.isAddressMap && (forceFitBounds || (!bounds.length && !state.mapUserInteracted))) {
    const fitTarget = bounds.length ? [...bounds, customOverlayInfo.bounds[0], customOverlayInfo.bounds[1]] : customOverlayInfo.bounds;
    state.map.fitBounds(fitTarget, { padding: [24, 24], maxZoom: 20 });
  } else if (bounds.length && (forceFitBounds || (fitBounds && !state.mapUserInteracted))) {
    state.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 19 });
  }
  setTimeout(() => state.map.invalidateSize(), 80);
  updateConePrompt();
}

function renderFloorLayersBar(floors, allPhotos) {
  const bar = $('map-floor-layers-bar');
  if (!bar) return;
  const photos = allPhotos || state.photos.filter(photo => 
    photo.latitude != null && photo.longitude != null &&
    (photo.type === 'beeld' || photo.special_kind === 'parking' || photo.special_kind === 'central' || (photo.special_kind && photo.special_kind.startsWith('switch_')))
  );

  const uniqueFloors = floors || Array.from(new Set(photos.map(p => p.floor || 'Begane grond'))).sort(compareFloors);
  if (!uniqueFloors.length) {
    bar.innerHTML = '';
    return;
  }

  const allActive = uniqueFloors.every(f => state.activeFloorLayers && state.activeFloorLayers.has(f));

  let html = `
    <span style="font-size: 0.75rem; font-weight: 600; color: var(--muted); margin-right: 4px;">Lagen:</span>
    <button type="button" class="floor-layer-chip${allActive ? ' active' : ''}" onclick="toggleAllFloorLayers()">
      Alle lagen
    </button>
  `;

  uniqueFloors.forEach(floor => {
    const isActive = state.activeFloorLayers && state.activeFloorLayers.has(floor);
    const count = photos.filter(p => (p.floor || 'Begane grond') === floor).length;
    html += `
      <button type="button" class="floor-layer-chip${isActive ? ' active' : ''}" onclick="toggleFloorLayer('${escapeHtml(floor)}')">
        ${isActive ? '✓ ' : ''}${escapeHtml(floor)} <span class="chip-count">(${count})</span>
      </button>
    `;
  });

  bar.innerHTML = html;
}

function toggleFloorLayer(floorName) {
  if (!state.activeFloorLayers) state.activeFloorLayers = new Set();
  
  if (state.activeFloorLayers.has(floorName)) {
    if (state.activeFloorLayers.size > 1) {
      state.activeFloorLayers.delete(floorName);
      if (state.floorLayerGroups[floorName] && state.map.hasLayer(state.floorLayerGroups[floorName])) {
        state.map.removeLayer(state.floorLayerGroups[floorName]);
      }
    } else {
      showToast('Minstens één verdiepingslaag moet zichtbaar zijn');
      return;
    }
  } else {
    state.activeFloorLayers.add(floorName);
    if (state.floorLayerGroups[floorName] && !state.map.hasLayer(state.floorLayerGroups[floorName])) {
      state.floorLayerGroups[floorName].addTo(state.map);
    }
  }

  renderFloorLayersBar();
  syncFloorSelectFromActiveLayers();
  applyCustomMapOverlay();
  updateMapBoundsForActiveLayers();
}

function toggleAllFloorLayers() {
  const uniqueFloors = Object.keys(state.floorLayerGroups);
  if (!uniqueFloors.length) return;
  const allActive = uniqueFloors.every(f => state.activeFloorLayers && state.activeFloorLayers.has(f));

  if (allActive && uniqueFloors.length > 1) {
    const first = uniqueFloors[0];
    state.activeFloorLayers = new Set([first]);
    uniqueFloors.forEach(f => {
      if (f !== first && state.map.hasLayer(state.floorLayerGroups[f])) {
        state.map.removeLayer(state.floorLayerGroups[f]);
      }
    });
  } else {
    state.activeFloorLayers = new Set(uniqueFloors);
    uniqueFloors.forEach(f => {
      if (!state.map.hasLayer(state.floorLayerGroups[f])) {
        state.floorLayerGroups[f].addTo(state.map);
      }
    });
  }

  renderFloorLayersBar();
  syncFloorSelectFromActiveLayers();
  applyCustomMapOverlay();
  updateMapBoundsForActiveLayers();
}

function syncFloorSelectFromActiveLayers() {
  const floorSelect = $('map-floor-select');
  if (!floorSelect) return;
  const uniqueFloors = Object.keys(state.floorLayerGroups);
  if (state.activeFloorLayers.size === uniqueFloors.length) {
    floorSelect.value = 'all';
  } else if (state.activeFloorLayers.size === 1) {
    floorSelect.value = Array.from(state.activeFloorLayers)[0];
  }
}

function updateMapBoundsForActiveLayers() {
  const bounds = [];
  state.photos.forEach(photo => {
    if (photo.latitude != null && photo.longitude != null) {
      const f = photo.floor || 'Begane grond';
      if (state.activeFloorLayers && state.activeFloorLayers.has(f)) {
        bounds.push([photo.latitude, photo.longitude]);
      }
    }
  });
  if (bounds.length && state.map) {
    state.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 19 });
  }
}

function ensureFloorLayerVisible(floorName) {
  const f = floorName || 'Begane grond';
  if (!state.activeFloorLayers) state.activeFloorLayers = new Set();
  if (!state.activeFloorLayers.has(f)) {
    state.activeFloorLayers.add(f);
    if (state.floorLayerGroups && state.floorLayerGroups[f] && state.map && !state.map.hasLayer(state.floorLayerGroups[f])) {
      state.floorLayerGroups[f].addTo(state.map);
    }
    renderFloorLayersBar();
    syncFloorSelectFromActiveLayers();
  }
}

function addCameraToMap(photo, layerGroup) {
  const selected = photo.id === state.selectedPhotoId;
  const pending = state.pendingConePhotoId ? state.photos.find(item => item.id === state.pendingConePhotoId) : null;
  const locked = Boolean(pending) && pending.id !== photo.id;
  const marker = L.marker([photo.latitude, photo.longitude], {
    draggable: !locked,
    interactive: !locked,
    icon: L.divIcon({
      html: `<div class="cam-marker${selected ? ' active' : ''}${locked ? ' locked' : ''}">${Number(photo.camera_number || 1)}</div>`,
      className: '',
      iconSize: [32, 32],
      iconAnchor: [16, 16]
    })
  });
  const cone = L.polygon(computeCone(photo), {
    color: selected ? '#f59e0b' : '#5b5cf0',
    weight: selected ? 3 : 2,
    fillColor: selected ? '#f59e0b' : '#5b5cf0',
    fillOpacity: locked ? .12 : selected ? .32 : .24,
    dashArray: selected ? null : '5 4',
    interactive: !locked
  });

  if (layerGroup) {
    layerGroup.addLayer(cone);
    layerGroup.addLayer(marker);
  } else if (state.map) {
    cone.addTo(state.map);
    marker.addTo(state.map);
  }
  state.mapItems.push(cone, marker);

  if (!locked) {
    marker.on('click', () => selectMapPhoto(photo.id, true));
    cone.on('click', () => selectMapPhoto(photo.id, true));
  }
  marker.on('drag', () => {
    const pos = marker.getLatLng();
    photo.latitude = pos.lat;
    photo.longitude = pos.lng;
    cone.setLatLngs(computeCone(photo));
  });
  marker.on('dragend', async () => {
    const pos = marker.getLatLng();
    await updatePhoto(photo.id, { latitude: pos.lat, longitude: pos.lng });
    showToast('Camera positie opgeslagen');
  });
}

function addSpecialMarkerToMap(photo, layerGroup) {
  const pending = state.pendingParkingPhotoId === photo.id || state.pendingCentralPhotoId === photo.id;
  const isCentral = photo.special_kind === 'central';
  const isSwitch = photo.special_kind && photo.special_kind.startsWith('switch_');
  const label = isCentral ? '230V' : isSwitch ? `SW${photo.special_kind.split('_')[1]}` : 'P';
  const markerClass = (isCentral || isSwitch) ? 'central-marker' : 'parking-marker';
  const marker = L.marker([photo.latitude, photo.longitude], {
    draggable: true,
    icon: L.divIcon({
      html: `<div class="${markerClass}">${label}</div>`,
      className: '',
      iconSize: (isCentral || isSwitch) ? [48, 34] : [34, 34],
      iconAnchor: (isCentral || isSwitch) ? [24, 17] : [17, 17]
    })
  });

  if (layerGroup) {
    layerGroup.addLayer(marker);
  } else if (state.map) {
    marker.addTo(state.map);
  }
  state.mapItems.push(marker);
  marker.on('dragend', async () => {
    const pos = marker.getLatLng();
    await updatePhoto(photo.id, { latitude: pos.lat, longitude: pos.lng });
    if (state.pendingParkingPhotoId === photo.id) state.pendingParkingPhotoId = null;
    if (state.pendingCentralPhotoId === photo.id) state.pendingCentralPhotoId = null;
    renderMap();
    showToast(`${specialKindLabel(photo.special_kind)} positie opgeslagen`);
  });
  marker.on('click', () => {
    if (isCentral || isSwitch) {
      state.pendingCentralPhotoId = photo.id;
      $('map-status').textContent = `Sleep het ${label} icoon naar de juiste locatie.`;
    } else {
      state.pendingParkingPhotoId = photo.id;
      $('map-status').textContent = 'Sleep de blauwe P naar de parkeermogelijkheid.';
    }
  });
  if (pending) marker.openTooltip?.();
}

async function startSpecialMarkerPlacement(photoId) {
  const photo = state.photos.find(item => item.id === photoId);
  if (!photo) return;
  initMap();
  if (photo.latitude == null || photo.longitude == null) {
    const center = state.map?.getCenter?.();
    const latitude = state.gps.latitude != null ? state.gps.latitude : center?.lat;
    const longitude = state.gps.longitude != null ? state.gps.longitude : center?.lng;
    if (latitude != null && longitude != null) await updatePhoto(photo.id, { latitude, longitude });
  }
  const isCentralOrSwitch = photo.special_kind === 'central' || (photo.special_kind && photo.special_kind.startsWith('switch_'));
  const label = photo.special_kind === 'central' ? '230V' : (photo.special_kind && photo.special_kind.startsWith('switch_') ? `SW${photo.special_kind.split('_')[1]}` : 'P');
  if (isCentralOrSwitch) state.pendingCentralPhotoId = photo.id;
  else state.pendingParkingPhotoId = photo.id;
  renderMap();
  document.querySelector('.map-band')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast(isCentralOrSwitch ? `Sleep het ${label} icoon naar de juiste locatie` : 'Sleep de blauwe P naar de juiste parkeerplek');
}

function selectMapPhoto(photoId, redraw = false) {
  const photo = state.photos.find(p => p.id === photoId);
  if (!photo) return;
  state.selectedPhotoId = photoId;
  ensureFloorLayerVisible(photo.floor);
  $('selected-camera').textContent = `CAM-${padCam(photo.camera_number)} ${photo.floor || 'Begane grond'}`;
  $('heading-slider').value = Number(photo.heading || 0);
  $('fov-slider').value = Number(photo.fov || 90);
  $('range-slider').value = Number(photo.range || 20);
  updateConeLabels();
  if (redraw) renderMap({ fitBounds: false });
  updateConePrompt();
}

function updateSelectedConeFromControls() {
  const photo = state.photos.find(p => p.id === state.selectedPhotoId);
  if (!photo) return;
  photo.heading = Number($('heading-slider').value);
  photo.fov = Number($('fov-slider').value);
  photo.range = Number($('range-slider').value);
  updateConeLabels();
  renderMap({ fitBounds: false });
  state.selectedPhotoId = photo.id;
  selectMapPhoto(photo.id);
}

async function saveSelectedCone() {
  const photo = state.photos.find(p => p.id === state.selectedPhotoId);
  if (!photo) return showToast('Selecteer eerst een camera op de kaart');
  try {
    await updatePhoto(photo.id, {
      heading: Number($('heading-slider').value),
      fov: Number($('fov-slider').value),
      range: Number($('range-slider').value)
    });
    if (state.pendingConePhotoId === photo.id) state.pendingConePhotoId = null;
    closeConeOverlay();
    updateConePrompt();
    updateWorkflowStatus();
    renderMap();
    selectMapPhoto(photo.id);
    if (state.workflowGate && Number(photo.camera_number) === Number(state.workflowGate.completedCam)) {
      openWorkflowModal();
    } else {
      restoreRetakeResumeIfNeeded();
    }
    showToast(`Cone CAM-${padCam(photo.camera_number)} opgeslagen`);
  } catch (err) {
    showToast(err.message);
  }
}

function scrollToCaptureTop() {
  const target = document.querySelector('.topbar') || document.querySelector('.stage') || document.body;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function updatePhoto(photoId, patch) {
  const data = await localApi.updatePhoto(photoId, patch);
  if (!data.success) throw new Error(data.error || 'Foto update mislukt');
  const idx = state.photos.findIndex(p => p.id === photoId);
  if (idx >= 0) state.photos[idx] = data.data;
  return data.data;
}

function updateConeLabels() {
  $('heading-value').textContent = `${$('heading-slider').value} graden`;
  $('fov-value').textContent = `${$('fov-slider').value} graden`;
  $('range-value').textContent = `${$('range-slider').value} m`;
}

function updateConePrompt() {
  const prompt = $('cone-prompt');
  const controls = document.querySelector('.map-controls');
  if (!prompt || !controls) return;
  const selected = state.photos.find(p => p.id === state.selectedPhotoId);
  const pending = state.pendingConePhotoId ? state.photos.find(p => p.id === state.pendingConePhotoId) : null;

  controls.classList.toggle('pending-cone', Boolean(pending));
  prompt.classList.toggle('active', Boolean(pending));
  if (pending) {
    prompt.textContent = `Stel nu de cone voor CAM-${padCam(pending.camera_number)} in en klik op Cone opslaan.`;
  } else if (selected) {
    prompt.textContent = `Cone gekoppeld aan CAM-${padCam(selected.camera_number)}. Pas richting, beeldhoek of bereik aan indien nodig.`;
  } else {
    prompt.textContent = 'Maak een beeldfoto om de cone voor die camera te plaatsen.';
  }
}

function computeCone(photo) {
  const lat = Number(photo.latitude);
  const lng = Number(photo.longitude);
  const heading = Number(photo.heading || 0);
  const fov = Number(photo.fov || 90);
  const range = Number(photo.range || 20);
  const points = [[lat, lng]];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const bearing = heading - fov / 2 + (fov * i / steps);
    points.push(destinationPoint(lat, lng, bearing, range));
  }
  points.push([lat, lng]);
  return points;
}

function destinationPoint(lat, lng, bearingDeg, distanceM) {
  const radius = 6371000;
  const delta = distanceM / radius;
  const theta = bearingDeg * Math.PI / 180;
  const phi1 = lat * Math.PI / 180;
  const lambda1 = lng * Math.PI / 180;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
  const lambda2 = lambda1 + Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
  return [phi2 * 180 / Math.PI, lambda2 * 180 / Math.PI];
}

async function downloadVisibleTiles() {
  if (!state.map || !window.L) return showToast('Kaart is nog niet geladen');
  if (!navigator.onLine) return showToast('Internetverbinding is vereist om kaarten te downloaden');
  
  const btn = document.getElementById('btn-download-map');
  if (!btn) return;
  
  try {
    const bounds = state.map.getBounds();
    const northEast = bounds.getNorthEast();
    const southWest = bounds.getSouthWest();
    
    const tileTasks = [];
    const TILE_SIZE = 256;
    
    function lonLatToWorldPixelLocal(lng, lat, zoom) {
      const sinLat = Math.sin(Number(lat) * Math.PI / 180);
      const scale = TILE_SIZE * Math.pow(2, zoom);
      return {
        x: (Number(lng) + 180) / 360 * scale,
        y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale
      };
    }
    
    for (let z = 17; z <= 19; z++) {
      const swPx = lonLatToWorldPixelLocal(southWest.lng, southWest.lat, z);
      const nePx = lonLatToWorldPixelLocal(northEast.lng, northEast.lat, z);
      
      const minX = Math.min(Math.floor(swPx.x / TILE_SIZE), Math.floor(nePx.x / TILE_SIZE));
      const maxX = Math.max(Math.floor(swPx.x / TILE_SIZE), Math.floor(nePx.x / TILE_SIZE));
      const minY = Math.min(Math.floor(swPx.y / TILE_SIZE), Math.floor(nePx.y / TILE_SIZE));
      const maxY = Math.max(Math.floor(swPx.y / TILE_SIZE), Math.floor(nePx.y / TILE_SIZE));
      
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          tileTasks.push({ z, x, y });
        }
      }
    }
    
    const total = tileTasks.length;
    if (total === 0) return showToast('Geen kaarttegels gevonden in deze weergave');
    if (total > 250) {
      if (!confirm(`Je staat op het punt om ${total} kaarttegels te downloaden. Dit kan even duren. Wil je doorgaan?`)) {
        return;
      }
    }
    
    btn.disabled = true;
    btn.textContent = `⏳ 0% (0/${total})`;
    
    let completed = 0;
    const batchSize = 4;
    for (let i = 0; i < total; i += batchSize) {
      const batch = tileTasks.slice(i, i + batchSize);
      await Promise.all(batch.map(async (tile) => {
        try {
          if (typeof getTileBlob === 'function') {
            await getTileBlob(tile.z, tile.x, tile.y);
          } else {
            const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`;
            await fetch(url, { cache: 'force-cache' });
          }
        } catch (e) {
          console.error('Tile fetch failed', e);
        }
      }));
      completed += batch.length;
      const pct = Math.round((completed / total) * 100);
      btn.textContent = `⏳ ${pct}% (${completed}/${total})`;
    }
    
    btn.textContent = `✅ Regio gereed`;
    showToast(`${total} Kaarttegels succesvol offline opgeslagen!`);
    
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = `📥 Download Kaartregio`;
    }, 4000);
    
  } catch (err) {
    btn.disabled = false;
    btn.textContent = `📥 Download Kaartregio`;
    showToast(`Fout bij downloaden: ${err.message}`);
  }
}

function openStartupMapModal() {
  $('startup-map-modal').classList.add('open');
  initStartupPreviewMap();
}

function closeStartupMapModal() {
  $('startup-map-modal').classList.remove('open');
}

function initStartupPreviewMap() {
  if (state.startupMap || !window.L) return;
  const center = state.gps.latitude != null ? [state.gps.latitude, state.gps.longitude] : [52.08, 4.7];
  state.startupMap = L.map('startup-map-preview', {
    center,
    zoom: 17,
    zoomControl: true,
    attributionControl: false
  });
  
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20
  }).addTo(state.startupMap);

  const startupGpsCtrl = createGpsCenterControl(centerStartupMapManuallyOnGps);
  startupGpsCtrl.control.addTo(state.startupMap);
  state.startupGpsCenterBtnEl = startupGpsCtrl.getButton();

  state.startupMap.on('dragstart', () => {
    state.startupMapUserInteracted = true;
    state.startupGpsCenterBtnEl?.classList.remove('centered');
  });
  
  if (state.gps.latitude != null) {
    state.startupMapCenteredOnGps = true;
    state.startupGpsCenterBtnEl?.classList.add('centered');
    state.startupGpsMarker = L.circle(center, {
      radius: Math.max(10, Number(state.gps.accuracy || 20)),
      color: '#10b981',
      weight: 1,
      fillColor: '#10b981',
      fillOpacity: .12
    }).addTo(state.startupMap);
  }
  
  setTimeout(() => state.startupMap.invalidateSize(), 150);
}

async function downloadStartupMapTiles() {
  if (!state.startupMap || !window.L) return showToast('Kaart is nog niet geladen');
  if (!navigator.onLine) return showToast('Internetverbinding is vereist om kaarten te downloaden');
  
  const btn = document.getElementById('btn-download-startup-map');
  if (!btn) return;
  
  try {
    const bounds = state.startupMap.getBounds();
    const northEast = bounds.getNorthEast();
    const southWest = bounds.getSouthWest();
    
    const tileTasks = [];
    const TILE_SIZE = 256;
    
    function lonLatToWorldPixelLocal(lng, lat, zoom) {
      const sinLat = Math.sin(Number(lat) * Math.PI / 180);
      const scale = TILE_SIZE * Math.pow(2, zoom);
      return {
        x: (Number(lng) + 180) / 360 * scale,
        y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale
      };
    }
    
    for (let z = 17; z <= 19; z++) {
      const swPx = lonLatToWorldPixelLocal(southWest.lng, southWest.lat, z);
      const nePx = lonLatToWorldPixelLocal(northEast.lng, northEast.lat, z);
      
      const minX = Math.min(Math.floor(swPx.x / TILE_SIZE), Math.floor(nePx.x / TILE_SIZE));
      const maxX = Math.max(Math.floor(swPx.x / TILE_SIZE), Math.floor(nePx.x / TILE_SIZE));
      const minY = Math.min(Math.floor(swPx.y / TILE_SIZE), Math.floor(nePx.y / TILE_SIZE));
      const maxY = Math.max(Math.floor(swPx.y / TILE_SIZE), Math.floor(nePx.y / TILE_SIZE));
      
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          tileTasks.push({ z, x, y });
        }
      }
    }
    
    const total = tileTasks.length;
    if (total === 0) return showToast('Geen kaarttegels gevonden in deze weergave');
    if (total > 250) {
      if (!confirm(`Je staat op het punt om ${total} kaarttegels te downloaden. Dit kan even duren. Wil je doorgaan?`)) {
        return;
      }
    }
    
    btn.disabled = true;
    btn.textContent = `⏳ 0% (0/${total})`;
    
    let completed = 0;
    const batchSize = 4;
    for (let i = 0; i < total; i += batchSize) {
      const batch = tileTasks.slice(i, i + batchSize);
      await Promise.all(batch.map(async (tile) => {
        try {
          if (typeof getTileBlob === 'function') {
            await getTileBlob(tile.z, tile.x, tile.y);
          } else {
            const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`;
            await fetch(url, { cache: 'force-cache' });
          }
        } catch (e) {
          console.error('Tile fetch failed', e);
        }
      }));
      completed += batch.length;
      const pct = Math.round((completed / total) * 100);
      btn.textContent = `⏳ ${pct}% (${completed}/${total})`;
    }
    
    btn.textContent = `✅ Kaart Gedownload`;
    showToast(`${total} Kaarttegels succesvol offline opgeslagen!`);
    
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = `📥 Kaart downloaden`;
      closeStartupMapModal();
      openCameraModal();
    }, 1500);
    
  } catch (err) {
    btn.disabled = false;
    btn.textContent = `📥 Kaart downloaden`;
    showToast(`Fout bij downloaden: ${err.message}`);
  }
}
