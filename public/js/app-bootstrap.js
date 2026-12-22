// Browser bootstrap and UI event wiring.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

function bindUI() {
  $('btn-phone').addEventListener('click', () => setMode('locatie'));
  $('btn-unv').addEventListener('click', () => setMode('beeld'));
  $('btn-refresh').addEventListener('click', () => refreshUnvFrame(true));
  $('btn-reference-photo').addEventListener('click', startReferenceCapture);
  $('btn-central-equipment').addEventListener('click', () => startSpecialReferenceCapture('central'));
  $('btn-switch-equipment').addEventListener('click', () => {
    const qty = state.session?.quote_config?.subswitch_qty || 1;
    if (qty <= 1) {
      startSpecialReferenceCapture('switch_1');
    } else {
      const choice = prompt('Welke switch wil je vastleggen? (1 of 2)', '1');
      if (choice === '1' || choice === '2') {
        startSpecialReferenceCapture('switch_' + choice);
      } else {
        if (choice !== null) showToast('Ongeldige keuze, kies 1 of 2');
      }
    }
  });
  $('btn-reload-devices').addEventListener('click', loadPhoneDevices);
  $('phone-device').addEventListener('change', () => {
    state.phoneDeviceId = $('phone-device').value;
    localStorage.setItem(PHONE_DEVICE_KEY, state.phoneDeviceId);
    if (state.mode === 'locatie') startPhoneCamera(true);
  });
  $('btn-capture').addEventListener('click', captureCurrent);
  $('mobile-photo-input').addEventListener('change', handleMobilePhotoInput);
  $('gallery').addEventListener('click', handleGalleryClick);
  $('btn-session').addEventListener('click', createSession);
  $('btn-save-camera-modal').addEventListener('click', saveCameraSettingsFromModal);
  $('btn-close-camera-modal').addEventListener('click', closeCameraModal);
  $('btn-download-startup-map').addEventListener('click', downloadStartupMapTiles);
  $('btn-skip-startup-map').addEventListener('click', () => {
    closeStartupMapModal();
    openCameraModal();
  });
  $('btn-create-session-modal').addEventListener('click', createSessionFromModal);
  $('btn-close-session-modal').addEventListener('click', closeSessionModal);
  $('btn-edit-session')?.addEventListener('click', openEditSessionModal);
  $('btn-close-edit-session-modal')?.addEventListener('click', closeEditSessionModal);
  $('btn-save-edit-session')?.addEventListener('click', saveEditSession);
  $('btn-save-note').addEventListener('click', savePhotoNote);
  $('btn-close-note-modal').addEventListener('click', closeNoteModal);
  $('btn-close-photo-viewer').addEventListener('click', closePhotoViewer);
  $('btn-viewer-edit-photo')?.addEventListener('click', () => {
    if (state.viewerPhotoId) {
      const id = state.viewerPhotoId;
      closePhotoViewer();
      openNoteModal(id);
    }
  });
  $('btn-workflow-continue').addEventListener('click', continueWorkflowToNextCamera);
  $('btn-workflow-retake-beeld').addEventListener('click', () => continueWorkflowWithRetake('beeld'));
  $('btn-workflow-retake-locatie').addEventListener('click', () => continueWorkflowWithRetake('locatie'));
  $('btn-missing-image-make').addEventListener('click', continueMissingImageWithPhoto);
  $('btn-missing-image-continue').addEventListener('click', continueMissingImageToNextCamera);
  $('btn-refresh-sessions').addEventListener('click', () => loadSessions());
  $('btn-scan-old-exports')?.addEventListener('click', () => {
    if (typeof scanAndSyncRetroactiveExports === 'function') scanAndSyncRetroactiveExports({ silent: false });
  });
  $('session-filter-search')?.addEventListener('input', () => renderFilteredSessions());
  $('session-filter-client')?.addEventListener('change', () => renderFilteredSessions());
  $('session-filter-date')?.addEventListener('change', () => renderFilteredSessions());
  $('session-filter-export')?.addEventListener('change', () => renderFilteredSessions());
  $('session-filter-date-from')?.addEventListener('change', () => renderFilteredSessions());
  $('session-filter-date-to')?.addEventListener('change', () => renderFilteredSessions());
  $('session-filter-sort')?.addEventListener('change', () => renderFilteredSessions());
  $('btn-reset-session-filters')?.addEventListener('click', resetSessionFilters);
  $('export-filter-search')?.addEventListener('input', filterExportSessionsList);
  $('export-filter-client')?.addEventListener('change', filterExportSessionsList);
  $('export-filter-status')?.addEventListener('change', filterExportSessionsList);
  $('btn-export-select-unexported')?.addEventListener('click', selectOnlyUnexportedExportSessions);
  $('btn-show-quote').addEventListener('click', openQuoteModal);
  $('btn-close-quote-modal').addEventListener('click', closeQuoteModal);
  $('btn-configure-quote').addEventListener('click', openConfigureModal);
  $('btn-open-configure').addEventListener('click', openConfigureModal);
  $('btn-close-configure-modal').addEventListener('click', closeConfigureModal);
  $('btn-save-configure').addEventListener('click', saveConfigureSettings);
  $('btn-download-excel-csv').addEventListener('click', downloadExcelCsv);
  $('btn-trigger-import-csv').addEventListener('click', () => {
    $('csv-file-input').click();
  });
  $('csv-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      importExcelCsv(file);
      e.target.value = '';
    }
  });
  $('tab-btn-excel').addEventListener('click', () => setQuoteTab('excel'));
  $('cfg-std-cams').addEventListener('input', () => syncConfigureCameraCounts('std'));
  $('cfg-lift-cams').addEventListener('input', () => syncConfigureCameraCounts('lift'));
  $('cfg-subswitch-qty').addEventListener('input', updateConfigureModalVisibility);
  document.querySelectorAll('input[name="cfg-subswitch-needed"]').forEach(input => {
    input.addEventListener('change', updateConfigureModalVisibility);
  });
  $('btn-export-session').addEventListener('click', () => openExportModal());
  $('btn-export-session-bottom').addEventListener('click', () => openExportModal());
  $('btn-export-multiple-sessions')?.addEventListener('click', () => {
    closeDrawer();
    openExportModal({ selectAll: true });
  });
  $('btn-export-toggle-all')?.addEventListener('click', toggleSelectAllExportSessions);
  $('btn-close-export-modal').addEventListener('click', closeExportModal);
  $('btn-start-export').addEventListener('click', exportSessionFromModal);
  $('export-marker-size').addEventListener('input', updateExportMarkerSizeLabel);
  $('btn-refresh-map').addEventListener('click', () => renderMap({ forceFitBounds: true }));
  $('btn-custom-map')?.addEventListener('click', openCustomMapModal);
  $('btn-close-custom-map-modal')?.addEventListener('click', closeCustomMapModal);
  $('btn-toggle-map-source')?.addEventListener('click', toggleMapSource);
  $('btn-custom-map-gallery')?.addEventListener('click', () => $('custom-map-gallery-input')?.click());
  $('btn-custom-map-camera')?.addEventListener('click', () => $('custom-map-camera-input')?.click());
  $('custom-map-gallery-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleCustomMapFile(file);
  });
  $('custom-map-camera-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleCustomMapFile(file);
  });
  $('btn-search-custom-map-address')?.addEventListener('click', searchCustomMapAddress);
  $('custom-map-address-query')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchCustomMapAddress();
    }
  });
  $('btn-open-settings')?.addEventListener('click', openSettingsModal);
  $('btn-open-settings-drawer')?.addEventListener('click', openSettingsModal);
  $('btn-close-settings-modal')?.addEventListener('click', closeSettingsModal);
  $('btn-save-settings')?.addEventListener('click', saveSettingsFromModal);
  $('btn-reset-settings')?.addEventListener('click', resetSettingsFromModal);
  $('btn-check-updates-now')?.addEventListener('click', () => {
    if ($('set-github-token')) {
      saveAppSettings({
        autoCheckUpdates: $('set-auto-updates') ? $('set-auto-updates').checked : true,
        githubToken: $('set-github-token').value.trim()
      });
    }
    if (typeof checkForAppUpdates === 'function') checkForAppUpdates({ silent: false });
  });
  $('btn-start-app-update')?.addEventListener('click', () => {
    if (typeof startAppUpdateDownload === 'function') startAppUpdateDownload();
  });
  $('btn-close-update-modal')?.addEventListener('click', () => {
    if (typeof closeUpdateModal === 'function') closeUpdateModal();
  });
  $('btn-open-crash-drawer')?.addEventListener('click', () => {
    closeDrawer();
    if (typeof openCrashReportModal === 'function') openCrashReportModal();
  });
  $('btn-open-crash-report')?.addEventListener('click', () => {
    if (typeof closeSettingsModal === 'function') closeSettingsModal();
    if (typeof openCrashReportModal === 'function') openCrashReportModal();
  });
  $('btn-quick-copy-crash')?.addEventListener('click', () => {
    if (typeof copyCrashReportToClipboard === 'function') copyCrashReportToClipboard();
  });
  $('btn-banner-open-crash')?.addEventListener('click', () => {
    const banner = $('crash-detected-banner');
    const summary = banner?.dataset?.summary || '';
    if (banner) banner.style.display = 'none';
    if (typeof openCrashReportModal === 'function') openCrashReportModal({ detectedCrash: true, summary });
  });
  $('btn-banner-dismiss-crash')?.addEventListener('click', () => {
    const banner = $('crash-detected-banner');
    if (banner) banner.style.display = 'none';
    if (typeof closeCrashReportModal === 'function') closeCrashReportModal(true);
  });
  $('btn-close-crash-report')?.addEventListener('click', () => {
    if (typeof closeCrashReportModal === 'function') closeCrashReportModal(true);
  });
  $('btn-share-crash-report')?.addEventListener('click', () => {
    if (typeof shareCrashReport === 'function') shareCrashReport();
  });
  $('btn-copy-crash-report')?.addEventListener('click', () => {
    if (typeof copyCrashReportToClipboard === 'function') copyCrashReportToClipboard();
  });
  $('btn-clear-crash-reports')?.addEventListener('click', () => {
    if (typeof clearCrashReports === 'function') clearCrashReports();
  });
  $('crash-report-user-note')?.addEventListener('input', async () => {
    if (typeof buildCrashReportText === 'function' && $('crash-report-preview')) {
      $('crash-report-preview').value = await buildCrashReportText($('crash-report-user-note').value);
    }
  });
  $('set-server-16-min')?.addEventListener('input', updateSettingsServerPreview);
  $('set-server-32-min')?.addEventListener('input', updateSettingsServerPreview);
  $('btn-wf-add-cable')?.addEventListener('click', () => addCableSegmentRow('wf-cable-segments-list', 'wf-cable-total'));
  $('btn-note-add-cable')?.addEventListener('click', () => addCableSegmentRow('note-cable-segments-list', 'note-cable-total'));
  $('map-floor-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'all') {
      const allFloors = Object.keys(state.floorLayerGroups || {});
      state.activeFloorLayers = new Set(allFloors);
      allFloors.forEach(f => {
        if (state.floorLayerGroups[f] && !state.map.hasLayer(state.floorLayerGroups[f])) {
          state.floorLayerGroups[f].addTo(state.map);
        }
      });
    } else {
      state.activeFloorLayers = new Set([val]);
      Object.keys(state.floorLayerGroups || {}).forEach(f => {
        if (f === val) {
          if (!state.map.hasLayer(state.floorLayerGroups[f])) state.floorLayerGroups[f].addTo(state.map);
        } else {
          if (state.map.hasLayer(state.floorLayerGroups[f])) state.map.removeLayer(state.floorLayerGroups[f]);
        }
      });
    }
    renderFloorLayersBar();
    if (typeof applyCustomMapOverlay === 'function') applyCustomMapOverlay(val === 'all' ? null : val);
    updateMapBoundsForActiveLayers();
  });
  $('btn-download-map')?.addEventListener('click', downloadVisibleTiles);
  $('btn-parking-photo').addEventListener('click', () => startSpecialReferenceCapture('parking'));
  $('btn-close-cone-overlay').addEventListener('click', closeConeOverlay);
  $('btn-save-cone').addEventListener('click', saveSelectedCone);
  ['heading-slider', 'fov-slider', 'range-slider'].forEach(id => {
    $(id).addEventListener('input', updateSelectedConeFromControls);
  });
  document.querySelectorAll('.btn-step').forEach(btn => {
    btn.addEventListener('click', () => {
      const sliderId = btn.getAttribute('data-slider');
      const step = Number(btn.getAttribute('data-step'));
      const slider = $(sliderId);
      if (slider) {
        let val = Number(slider.value) + step;
        const min = Number(slider.min || 0);
        const max = Number(slider.max || 100);
        if (val < min) val = min;
        if (val > max) val = max;
        slider.value = val;
        slider.dispatchEvent(new Event('input'));
      }
    });
  });
  $('btn-menu').addEventListener('click', openDrawer);
  $('btn-close-menu').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  $('btn-test').addEventListener('click', () => refreshUnvFrame(true));
  $('btn-diagnose').addEventListener('click', diagnoseCamera);
  $('btn-save-special-question').addEventListener('click', saveSpecialQuestion);
  $('btn-skip-special-question').addEventListener('click', skipSpecialQuestion);
  ['camera-ip', 'camera-user', 'camera-pass'].forEach(id => {
    $(id).addEventListener('change', saveCameraSettings);
  });
  $('camera-number').addEventListener('input', updateWorkflowStatus);
  $('floor').addEventListener('change', updateWorkflowStatus);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.Capacitor?.Plugins?.App?.addListener?.('appStateChange', ({ isActive }) => {
    if (isActive) recoverCameraAfterResume();
    else suspendCameraForBackground();
  });
}

async function checkServer() {
  try {
    const data = await localApi.health();
    $('server-status').textContent = data.success ? 'Mobiel lokaal' : 'Opslag fout';
  } catch {
    $('server-status').textContent = 'Lokale opslag fout';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  registerServiceWorker();
  bindUI();
  $('app-version').textContent = `v${APP_VERSION}`;
  const defaultSurveyor = typeof getAppSettings === 'function' ? getAppSettings().defaultSurveyor : '';
  if (defaultSurveyor && $('session-surveyor')) $('session-surveyor').value = defaultSurveyor;
  restoreCameraSettings();
  syncCameraModalFields();
  await checkServer();
  await loadPhoneDevices();
  await loadSessions();
  startGps();
  if (typeof initQuote === 'function') initQuote();
  if (typeof initClients === 'function') initClients();
  setMode('beeld');
  openStartupMapModal();
  setTimeout(() => {
    if (typeof logAppBreadcrumb === 'function') {
      logAppBreadcrumb('APP_START', `v${APP_VERSION} gestart`);
    }
    if (typeof checkStartupCrashReport === 'function') {
      checkStartupCrashReport();
    }
    if (typeof scanAndSyncRetroactiveExports === 'function') {
      scanAndSyncRetroactiveExports({ silent: true });
    }
  }, 1200);
  setTimeout(() => {
    if (typeof checkForAppUpdates === 'function' && getAppSettings().autoCheckUpdates !== false) {
      checkForAppUpdates({ silent: true });
    }
  }, 2000);
});

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    recoverCameraAfterResume();
    return;
  }
  suspendCameraForBackground();
}
