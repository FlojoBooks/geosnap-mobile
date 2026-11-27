// Leaflet map, camera cone editing, and geographic helpers.
function initMap() {
  if (state.map || !window.L) return;
  const center = state.gps.latitude != null ? [state.gps.latitude, state.gps.longitude] : [52.08, 4.7];
  state.map = L.map('camera-map', { center, zoom: 18 });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20,
    attribution: 'Tiles Esri'
  }).addTo(state.map);
  
  const downloadBtn = document.getElementById('btn-download-map');
  if (downloadBtn) downloadBtn.style.display = 'inline-block';
}

function centerMapOnGps(lat, lng, accuracy) {
  if (!window.L) return;

  if (state.startupMap) {
    state.startupMap.setView([lat, lng], 17);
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
  if (!hasCameraPhotos) {
    state.map.setView(point, 19);
    state.mapCenteredOnGps = true;
    $('map-status').textContent = `Kaart gecentreerd op GPS (+/-${Math.round(accuracy || 0)}m).`;
  } else if (!state.mapCenteredOnGps) {
    state.mapCenteredOnGps = true;
  }
  setTimeout(() => state.map.invalidateSize(), 80);
}

function renderMap() {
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
  ).sort();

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

  if (!allMapPhotos.length) {
    if (state.gps.latitude != null) {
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

  if (bounds.length) state.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 19 });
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

  const uniqueFloors = floors || Array.from(new Set(photos.map(p => p.floor || 'Begane grond'))).sort();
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
  if (redraw) renderMap();
  updateConePrompt();
}

function updateSelectedConeFromControls() {
  const photo = state.photos.find(p => p.id === state.selectedPhotoId);
  if (!photo) return;
  photo.heading = Number($('heading-slider').value);
  photo.fov = Number($('fov-slider').value);
  photo.range = Number($('range-slider').value);
  updateConeLabels();
  renderMap();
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
  
  if (state.gps.latitude != null) {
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
