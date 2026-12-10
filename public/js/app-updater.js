// Automatic in-app APK update checker & native Android installer bridge.

function getAppUpdaterPlugin() {
  return window.Capacitor?.Plugins?.AppUpdater || null;
}

function normalizeVersionStr(v) {
  return String(v || '').trim().replace(/^v/i, '');
}

function compareSemverStrings(a, b) {
  const pa = normalizeVersionStr(a).split('.').map(n => Number(n) || 0);
  const pb = normalizeVersionStr(b).split('.').map(n => Number(n) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function fetchGithubJson(url, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AlphatronGeoSnapMobile/1.0'
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const http = typeof getCapacitorHttp === 'function' ? getCapacitorHttp() : null;
  if (typeof isNativeMobileApp === 'function' && isNativeMobileApp() && http) {
    const res = await http.get({ url, headers, connectTimeout: 10000, readTimeout: 10000 });
    const data = typeof res.data === 'string' ? JSON.parse(res.data || '{}') : (res.data || {});
    return { ok: res.status >= 200 && res.status < 300, status: res.status, data };
  }

  const res = await fetch(url, { headers, cache: 'no-store' });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return { ok: res.ok, status: res.status, data };
}

async function getCurrentInstalledVersion() {
  const plugin = getAppUpdaterPlugin();
  if (plugin) {
    try {
      const info = await plugin.getAppInfo();
      if (info && info.versionName) {
        return {
          version: normalizeVersionStr(info.versionName),
          versionCode: Number(info.versionCode || 0),
          canInstallPackages: Boolean(info.canInstallPackages)
        };
      }
    } catch {}
  }
  return {
    version: normalizeVersionStr(typeof APP_VERSION !== 'undefined' ? APP_VERSION : '0.0.0'),
    versionCode: 0,
    canInstallPackages: true
  };
}

async function checkForAppUpdates(options = {}) {
  const silent = Boolean(options.silent);
  const settings = getAppSettings();
  const repo = (settings.githubRepo || 'FlojoBooks/geosnap-mobile').trim();
  const token = (settings.githubToken || '').trim();
  const statusEl = $('settings-update-status');

  if (!navigator.onLine) {
    if (!silent) showToast('Geen internetverbinding om op updates te controleren');
    if (statusEl && !silent) statusEl.textContent = 'Offline — maak eerst verbinding met wifi/4G.';
    return null;
  }

  if (silent && !token) {
    return null;
  }

  if (statusEl && !silent) statusEl.textContent = 'Controleren op nieuwe versie...';

  try {
    const current = await getCurrentInstalledVersion();
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const res = await fetchGithubJson(apiUrl, token);

    if (!res.ok) {
      if (res.status === 404 || res.status === 401 || res.status === 403) {
        const msg = !token
          ? 'Vul een GitHub-token in (privé repository) om updates op te halen.'
          : (res.status === 404
              ? 'Nog geen GitHub Release gevonden (of token heeft geen leestoegang).'
              : `Geen toegang tot GitHub Release (HTTP ${res.status}). Controleer je token.`);
        if (!silent) showToast(msg);
        if (statusEl) statusEl.textContent = msg;
        return null;
      }
      throw new Error(`GitHub API fout (HTTP ${res.status})`);
    }

    const release = res.data || {};
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const apkAsset = assets.find(a => /\.apk$/i.test(a.name || ''));
    if (!apkAsset) {
      if (!silent) showToast('Nieuwste release bevat nog geen APK-bestand');
      if (statusEl) statusEl.textContent = 'Nieuwste release bevat nog geen APK-bestand.';
      return null;
    }

    const remoteVersion = normalizeVersionStr(release.tag_name || release.name || '');
    const isNewer = remoteVersion && compareSemverStrings(remoteVersion, current.version) > 0;

    if (!isNewer) {
      if (!silent) showToast(`Je gebruikt al de nieuwste versie (v${current.version})`);
      if (statusEl) statusEl.textContent = `Up-to-date (huidige versie: v${current.version}).`;
      return null;
    }

    const updateInfo = {
      currentVersion: current.version,
      version: remoteVersion,
      apkName: apkAsset.name,
      apkUrl: token ? apkAsset.url : apkAsset.browser_download_url,
      browserUrl: apkAsset.browser_download_url,
      notes: (release.body || release.name || '').trim(),
      publishedAt: release.published_at || ''
    };

    state.availableUpdate = updateInfo;
    if (statusEl) statusEl.textContent = `Nieuwe versie beschikbaar: v${updateInfo.version} (huidige: v${current.version})`;
    openUpdateModal(updateInfo);
    return updateInfo;
  } catch (err) {
    if (!silent) showToast(err.message || 'Controleren op updates mislukt');
    if (statusEl && !silent) statusEl.textContent = `Fout: ${err.message || err}`;
    return null;
  }
}

function openUpdateModal(updateInfo = state.availableUpdate) {
  if (!updateInfo) return;
  $('update-version-summary').textContent = `Huidige versie: v${updateInfo.currentVersion} → Nieuw: v${updateInfo.version}`;
  $('update-release-notes').textContent = updateInfo.notes || `Nieuwe versie v${updateInfo.version} staat klaar om te installeren.`;
  $('update-progress-wrap').style.display = 'none';
  $('update-progress-bar').style.width = '0%';
  $('update-progress-text').textContent = '';

  const btn = $('btn-start-app-update');
  if (btn) {
    btn.disabled = false;
    btn.textContent = `⬇️ Update naar v${updateInfo.version}`;
  }

  $('update-modal').classList.add('open');
  document.body.classList.add('modal-open');
}

function closeUpdateModal() {
  $('update-modal')?.classList.remove('open');
  document.body.classList.remove('modal-open');
}

async function startAppUpdateDownload() {
  const update = state.availableUpdate;
  if (!update) return;

  const settings = getAppSettings();
  const token = (settings.githubToken || '').trim();
  const plugin = getAppUpdaterPlugin();
  const btn = $('btn-start-app-update');
  const progressWrap = $('update-progress-wrap');
  const progressBar = $('update-progress-bar');
  const progressText = $('update-progress-text');

  if (!plugin) {
    if (update.browserUrl) window.open(update.browserUrl, '_blank');
    showToast('Download gestart in browser');
    return;
  }

  let listenerHandle = null;
  try {
    const info = await plugin.getAppInfo();
    if (info && info.canInstallPackages === false) {
      showToast('Sta eerst "Onbekende apps installeren" toe voor Alphatron GeoSnap en druk daarna nogmaals op Update.');
      await plugin.openInstallPermissionSettings();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Downloaden...';
    }
    if (progressWrap) progressWrap.style.display = 'block';
    if (progressText) progressText.textContent = 'APK downloaden...';

    if (typeof plugin.addListener === 'function') {
      listenerHandle = await plugin.addListener('downloadProgress', (ev) => {
        const pct = Math.max(0, Math.min(100, Number(ev.percent || 0)));
        if (progressBar) progressBar.style.width = `${pct}%`;
        if (progressText) progressText.textContent = `Downloaden... ${pct}%`;
      });
    }

    const result = await plugin.downloadAndInstallApk({
      url: update.apkUrl,
      token
    });

    if (result && result.needsPermission) {
      showToast('Sta eerst "Onbekende apps installeren" toe en probeer opnieuw.');
      await plugin.openInstallPermissionSettings();
      return;
    }

    if (progressBar) progressBar.style.width = '100%';
    if (progressText) progressText.textContent = 'Installatiescherm geopend — tik op Updaten.';
    showToast('Tik op "Updaten" om de nieuwe versie te installeren');
  } catch (err) {
    showToast(err.message || 'Update downloaden mislukt');
    if (progressText) progressText.textContent = `Fout: ${err.message || err}`;
  } finally {
    if (listenerHandle && typeof listenerHandle.remove === 'function') {
      try { await listenerHandle.remove(); } catch {}
    }
    if (btn) {
      btn.disabled = false;
      btn.textContent = `⬇️ Update naar v${update.version}`;
    }
  }
}
