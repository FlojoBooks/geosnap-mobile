// Crash reporter, global error capture, breadcrumbs, and native Android diagnostics bridge.

const CRASH_BREADCRUMBS_KEY = 'alphatron-geosnap-crash-breadcrumbs';
const CRASH_JS_ERRORS_KEY = 'alphatron-geosnap-crash-js-errors';
const CRASH_LAST_ACK_JS_TS_KEY = 'alphatron-geosnap-crash-ack-js-ts';
const CRASH_MAX_BREADCRUMBS = 120;
const CRASH_MAX_JS_ERRORS = 40;

let _crashLastDiagnostics = null;
let _crashGeneratedText = '';

function getCrashReporterPlugin() {
  return window.Capacitor?.Plugins?.CrashReporter || null;
}

function sanitizeCrashText(str) {
  let text = String(str ?? '');
  // Redact GitHub tokens, Bearer/Basic auth headers, and camera passwords
  text = text.replace(/github_pat_[A-Za-z0-9_]+/g, '[GITHUB_TOKEN_VERBORGEN]');
  text = text.replace(/ghp_[A-Za-z0-9_]+/g, '[GITHUB_TOKEN_VERBORGEN]');
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [VERBORGEN]');
  text = text.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [VERBORGEN]');
  try {
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : null;
    if (settings?.githubToken && settings.githubToken.length >= 6) {
      text = text.split(settings.githubToken).join('[GITHUB_TOKEN_VERBORGEN]');
    }
    const camPass = localStorage.getItem('geosnap_camera_pass') || ($('camera-pass')?.value || '');
    if (camPass && camPass.length >= 3) {
      text = text.split(camPass).join('[WACHTWOORD_VERBORGEN]');
    }
  } catch {}
  return text;
}

function formatCrashTime(ts = Date.now()) {
  try {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return String(ts);
  }
}

function readCrashArrayStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCrashArrayStorage(key, arr, maxLen) {
  try {
    const trimmed = arr.length > maxLen ? arr.slice(arr.length - maxLen) : arr;
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {}
}

function logAppBreadcrumb(action, detail = '', level = 'INFO') {
  try {
    const ts = Date.now();
    const detailStr = detail ? (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '';
    const msg = sanitizeCrashText(detailStr ? `${action}: ${detailStr}` : String(action || '')).slice(0, 500);
    if (!msg) return;

    const list = readCrashArrayStorage(CRASH_BREADCRUMBS_KEY);
    list.push({ ts, time: formatCrashTime(ts), level, msg });
    writeCrashArrayStorage(CRASH_BREADCRUMBS_KEY, list, CRASH_MAX_BREADCRUMBS);

    const plugin = getCrashReporterPlugin();
    if (plugin && typeof plugin.logBreadcrumb === 'function') {
      plugin.logBreadcrumb({ level, message: msg, target: 'breadcrumb' }).catch(() => {});
    }
  } catch {}
}

function recordJsError(source, errorOrMsg, extra = '') {
  try {
    const ts = Date.now();
    let message = '';
    let stack = '';
    if (errorOrMsg instanceof Error) {
      message = `${errorOrMsg.name || 'Error'}: ${errorOrMsg.message || ''}`;
      stack = errorOrMsg.stack || '';
    } else if (errorOrMsg && typeof errorOrMsg === 'object') {
      message = errorOrMsg.message || errorOrMsg.reason?.message || String(errorOrMsg);
      stack = errorOrMsg.stack || errorOrMsg.reason?.stack || '';
    } else {
      message = String(errorOrMsg || 'Onbekende fout');
    }

    const cleanMsg = sanitizeCrashText(message).slice(0, 600);
    const cleanStack = sanitizeCrashText(stack).slice(0, 1500);
    const cleanExtra = sanitizeCrashText(extra).slice(0, 300);

    const list = readCrashArrayStorage(CRASH_JS_ERRORS_KEY);
    list.push({
      ts,
      time: formatCrashTime(ts),
      source: String(source || 'js'),
      message: cleanMsg,
      stack: cleanStack,
      extra: cleanExtra
    });
    writeCrashArrayStorage(CRASH_JS_ERRORS_KEY, list, CRASH_MAX_JS_ERRORS);

    const summaryLine = `[${source}] ${cleanMsg}${cleanExtra ? ` (${cleanExtra})` : ''}`;
    logAppBreadcrumb('JS_ERROR', summaryLine, 'ERROR');

    const plugin = getCrashReporterPlugin();
    if (plugin && typeof plugin.logBreadcrumb === 'function') {
      const nativeLine = cleanStack
        ? `${summaryLine} | ${cleanStack.split('\n').slice(0, 3).join(' <- ')}`
        : summaryLine;
      plugin.logBreadcrumb({ level: 'ERROR', message: nativeLine, target: 'error' }).catch(() => {});
    }
  } catch {}
}

// Install global error hooks immediately when this file loads.
(function installGlobalCrashHooks() {
  window.addEventListener('error', (event) => {
    try {
      const err = event.error;
      const loc = event.filename ? `${event.filename.split('/').pop()}:${event.lineno}:${event.colno}` : '';
      recordJsError('window.error', err || event.message || 'Script error', loc);
    } catch {}
  });

  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event.reason;
      recordJsError('unhandledrejection', reason || 'Unhandled promise rejection');
    } catch {}
  });

  const origConsoleError = console.error;
  console.error = function (...args) {
    try {
      const text = args.map(a => {
        if (a instanceof Error) return `${a.name}: ${a.message}`;
        if (typeof a === 'object') {
          try { return JSON.stringify(a); } catch { return String(a); }
        }
        return String(a);
      }).join(' ');
      if (text && !text.includes('CrashReporter')) {
        recordJsError('console.error', text);
      }
    } catch {}
    return origConsoleError.apply(console, args);
  };
})();

async function fetchNativeCrashDiagnostics() {
  const plugin = getCrashReporterPlugin();
  if (!plugin || typeof plugin.getDiagnostics !== 'function') {
    return null;
  }
  try {
    const diag = await plugin.getDiagnostics();
    _crashLastDiagnostics = diag;
    return diag;
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

async function buildCrashReportText(userNote = '') {
  const diag = await fetchNativeCrashDiagnostics();
  const nowStr = formatCrashTime(Date.now());
  const jsErrors = readCrashArrayStorage(CRASH_JS_ERRORS_KEY);
  const breadcrumbs = readCrashArrayStorage(CRASH_BREADCRUMBS_KEY);

  let sessionCount = '?';
  let totalPhotoCount = '?';
  try {
    if (typeof localApi !== 'undefined' && typeof localApi.listSessions === 'function') {
      const sRes = await localApi.listSessions();
      if (sRes?.success && Array.isArray(sRes.data)) sessionCount = String(sRes.data.length);
    }
    if (typeof localGetAll === 'function') {
      const allP = await localGetAll('photos');
      if (Array.isArray(allP)) totalPhotoCount = String(allP.length);
    }
  } catch {}

  const lines = [];
  lines.push('==================================================');
  lines.push('ALPHATRON GEOSNAP MOBILE — CRASH- & DIAGNOSERAPPORT');
  lines.push('==================================================');
  lines.push(`Gegenereerd op : ${nowStr}`);
  lines.push(`App-versie (JS): v${typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?'}`);

  if (diag?.device) {
    const d = diag.device;
    lines.push(`APK-versie     : v${d.versionName || '?'} (versionCode ${d.versionCode ?? '?'})`);
    lines.push(`Apparaat       : ${d.manufacturer || ''} ${d.model || ''} (Android ${d.androidVersion || '?'} / API ${d.sdkInt || '?'})`);
    lines.push(`Systeem RAM    : ${d.ramAvailMb ?? '?'} MB vrij van ${d.ramTotalMb ?? '?'} MB${d.ramLowMemory ? ' [LAAG GEHEUGEN!]' : ''}`);
    lines.push(`Android JVM    : ${d.jvmUsedMb ?? '?'} MB gebruikt / ${d.jvmMaxMb ?? '?'} MB max`);
  } else {
    lines.push(`Platform       : Web / Browser (${navigator.platform || '?'})`);
  }

  if (performance?.memory) {
    const usedMb = Math.round(performance.memory.usedJSHeapSize / (1024 * 1024));
    const totalMb = Math.round(performance.memory.totalJSHeapSize / (1024 * 1024));
    const limitMb = Math.round(performance.memory.jsHeapSizeLimit / (1024 * 1024));
    lines.push(`JS Heap        : ${usedMb} MB gebruikt / ${totalMb} MB gealloceerd (limiet ${limitMb} MB)`);
  }

  lines.push(`Netwerk        : ${navigator.onLine ? 'Online' : 'Offline'}`);
  lines.push(`Scherm         : ${window.innerWidth}x${window.innerHeight} (dpr ${window.devicePixelRatio || 1})`);
  lines.push(`Opslagstatus   : ${sessionCount} sessies, ${totalPhotoCount} foto's totaal`);
  lines.push(`Actieve sessie : ${state?.session ? `"${state.session.name || ''}" (${(state.photos || []).length} foto's)` : 'Geen'}`);
  lines.push(`User-Agent     : ${navigator.userAgent || ''}`);

  if (userNote && userNote.trim()) {
    lines.push('');
    lines.push('--- BESCHRIJVING VAN GEBRUIKER ---');
    lines.push(sanitizeCrashText(userNote.trim()));
  }

  // Android historical process exit reasons (catches OOM / LOW_MEMORY / ANR / Native WebView kills)
  if (diag?.exitReasons && Array.isArray(diag.exitReasons) && diag.exitReasons.length > 0) {
    lines.push('');
    lines.push('--- ANDROID PROCES-AFSLUITINGEN (LAATSTE 8) ---');
    diag.exitReasons.forEach((ex, i) => {
      const flag = ex.abnormal ? ' [CRASH/KILL]' : '';
      lines.push(`${i + 1}. ${ex.time || ''} | ${ex.reason || ex.reasonCode}${flag}`);
      lines.push(`   RAM bij afsluiten: RSS ${ex.rssMb ?? '?'} MB, PSS ${ex.pssMb ?? '?'} MB | status=${ex.status ?? '?'}${ex.description ? ` | ${ex.description}` : ''}`);
      if (ex.trace) {
        lines.push('   Trace (eerste regels):');
        String(ex.trace).split('\n').slice(0, 15).forEach(tl => lines.push(`     ${tl}`));
      }
    });
  }

  // Native Java uncaught crashes
  if (diag?.nativeCrashes && Array.isArray(diag.nativeCrashes) && diag.nativeCrashes.length > 0) {
    lines.push('');
    lines.push(`--- NATIVE ANDROID CRASHES (${diag.nativeCrashes.length}) ---`);
    diag.nativeCrashes.forEach((nc, i) => {
      lines.push(`[${i + 1}] ${nc.name} (${nc.time || ''})`);
      lines.push(sanitizeCrashText(nc.content || '').trim());
      lines.push('');
    });
  }

  // JavaScript errors (localStorage + native disk log)
  lines.push('');
  lines.push(`--- JAVASCRIPT FOUTEN (${jsErrors.length} in geheugen) ---`);
  if (jsErrors.length === 0 && !(diag?.jsErrorsLog && diag.jsErrorsLog.trim())) {
    lines.push('(Geen JavaScript-fouten geregistreerd)');
  } else {
    jsErrors.slice(-20).forEach((e, i) => {
      lines.push(`${i + 1}. [${e.time}] (${e.source}) ${e.message}${e.extra ? ` [${e.extra}]` : ''}`);
      if (e.stack) {
        e.stack.split('\n').slice(0, 6).forEach(sl => lines.push(`   ${sl.trim()}`));
      }
    });
    if (diag?.jsErrorsLog && diag.jsErrorsLog.trim()) {
      lines.push('');
      lines.push('--- OP SCHIJF OPGESLAGEN JS-FOUTEN ---');
      lines.push(sanitizeCrashText(diag.jsErrorsLog.trim()));
    }
  }

  // Breadcrumbs (prefer native disk log because it survives sudden OOM kills; also include current localStorage tail)
  lines.push('');
  lines.push('--- LAATSTE ACTIES (BREADCRUMBS) ---');
  if (diag?.breadcrumbsLog && diag.breadcrumbsLog.trim()) {
    const diskLines = diag.breadcrumbsLog.trim().split('\n').slice(-100);
    diskLines.forEach(l => lines.push(sanitizeCrashText(l)));
  } else if (breadcrumbs.length > 0) {
    breadcrumbs.slice(-80).forEach(b => {
      lines.push(`[${b.time}] [${b.level}] ${b.msg}`);
    });
  } else {
    lines.push('(Geen recente acties geregistreerd)');
  }

  lines.push('');
  lines.push('=== EINDE CRASHRAPPORT ===');
  _crashGeneratedText = lines.join('\n');
  return _crashGeneratedText;
}

async function refreshCrashStatusInSettings() {
  const statusEl = $('settings-crash-status');
  if (!statusEl) return;
  try {
    const diag = await fetchNativeCrashDiagnostics();
    const jsErrors = readCrashArrayStorage(CRASH_JS_ERRORS_KEY);
    const nativeCount = diag?.nativeCrashes?.length || 0;
    const abnormalExits = (diag?.exitReasons || []).filter(e => e.abnormal);

    if (nativeCount > 0 || abnormalExits.length > 0) {
      const latest = diag?.latestCrashSummary || abnormalExits[0]?.reason || 'Crash gevonden';
      statusEl.textContent = `⚠️ Laatste probleem: ${latest} (${jsErrors.length} JS-fouten gelogd).`;
      statusEl.style.color = '#f59e0b';
    } else if (jsErrors.length > 0) {
      const lastErr = jsErrors[jsErrors.length - 1];
      statusEl.textContent = `ℹ️ ${jsErrors.length} JS-fout(en) gelogd (laatste: ${lastErr.time}).`;
      statusEl.style.color = '';
    } else {
      statusEl.textContent = '✅ Geen crashes gedetecteerd. Je kunt altijd een diagnoserapport sturen.';
      statusEl.style.color = '';
    }
  } catch {
    statusEl.textContent = 'Diagnose gereed.';
  }
}

async function openCrashReportModal(options = {}) {
  const modal = $('crash-report-modal');
  if (!modal) return;
  const titleEl = $('crash-report-modal-title');
  const alertEl = $('crash-report-alert');
  const noteEl = $('crash-report-user-note');
  const previewEl = $('crash-report-preview');

  if (titleEl) {
    titleEl.textContent = options.detectedCrash ? 'Onverwachte crash gedetecteerd' : 'Crash- & Diagnoserapport';
  }
  if (alertEl) {
    if (options.detectedCrash && options.summary) {
      alertEl.textContent = `⚠️ De app is vorige keer onverwacht afgesloten: ${options.summary}. Stuur dit rapport door zodat we het kunnen oplossen.`;
      alertEl.style.display = 'block';
    } else {
      alertEl.style.display = 'none';
    }
  }
  if (noteEl && !options.keepNote) noteEl.value = '';
  if (previewEl) previewEl.value = 'Diagnoserapport verzamelen...';

  modal.classList.add('open');
  document.body.classList.add('modal-open');

  const text = await buildCrashReportText(noteEl ? noteEl.value : '');
  if (previewEl) previewEl.value = text;
}

async function closeCrashReportModal(acknowledge = true) {
  const modal = $('crash-report-modal');
  if (modal) modal.classList.remove('open');
  if (typeof syncBodyModalOpenState === 'function') {
    syncBodyModalOpenState();
  } else {
    document.body.classList.remove('modal-open');
  }

  if (acknowledge) {
    const now = Date.now();
    try {
      localStorage.setItem(CRASH_LAST_ACK_JS_TS_KEY, String(now));
      const plugin = getCrashReporterPlugin();
      if (plugin && typeof plugin.acknowledgeCrash === 'function') {
        await plugin.acknowledgeCrash({ timestamp: now });
      }
    } catch {}
  }
}

async function shareCrashReport() {
  const btn = $('btn-share-crash-report');
  const noteEl = $('crash-report-user-note');
  const previewEl = $('crash-report-preview');
  const originalLabel = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Rapport voorbereiden...';
  }

  try {
    const content = await buildCrashReportText(noteEl ? noteEl.value : '');
    if (previewEl) previewEl.value = content;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `geosnap-crashrapport-${stamp}.txt`;

    const plugin = getCrashReporterPlugin();
    if (plugin && typeof plugin.shareReportFile === 'function') {
      await plugin.shareReportFile({ content, fileName });
      showToast('Crashrapport gedeeld (kopie in Documenten/GeoSnap-CrashReports)');
    } else {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Crashrapport gedownload: ${fileName}`);
    }
    await closeCrashReportModal(true);
  } catch (err) {
    showToast(`Crashrapport delen mislukt: ${err?.message || err}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalLabel || '📤 Deel crashrapport (.txt)';
    }
  }
}

async function copyCrashReportToClipboard() {
  const noteEl = $('crash-report-user-note');
  const previewEl = $('crash-report-preview');
  try {
    const content = await buildCrashReportText(noteEl ? noteEl.value : '');
    if (previewEl) previewEl.value = content;

    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(content);
        copied = true;
      } catch {}
    }
    if (!copied && previewEl) {
      previewEl.focus();
      previewEl.select();
      copied = document.execCommand('copy');
    }
    showToast(copied ? 'Crashrapport gekopieerd — je kunt het direct plakken!' : 'Selecteer de tekst in het vak en kopieer handmatig');
  } catch (err) {
    showToast(`Kopiëren mislukt: ${err?.message || err}`);
  }
}

async function clearCrashReports() {
  try {
    localStorage.removeItem(CRASH_BREADCRUMBS_KEY);
    localStorage.removeItem(CRASH_JS_ERRORS_KEY);
    localStorage.setItem(CRASH_LAST_ACK_JS_TS_KEY, String(Date.now()));
    const plugin = getCrashReporterPlugin();
    if (plugin && typeof plugin.clearLogs === 'function') {
      await plugin.clearLogs();
    }
    const previewEl = $('crash-report-preview');
    if (previewEl) {
      previewEl.value = await buildCrashReportText($('crash-report-user-note')?.value || '');
    }
    await refreshCrashStatusInSettings();
    showToast('Crashlogs gewist');
  } catch (err) {
    showToast(`Logs wissen mislukt: ${err?.message || err}`);
  }
}

async function checkStartupCrashReport() {
  try {
    const diag = await fetchNativeCrashDiagnostics();
    let hasCrash = false;
    let summary = '';

    if (diag?.hasUnseenCrash) {
      hasCrash = true;
      summary = diag.latestCrashSummary || 'Onverwachte Android-afsluiting';
    } else {
      const ackJsTs = Number(localStorage.getItem(CRASH_LAST_ACK_JS_TS_KEY) || 0);
      const jsErrors = readCrashArrayStorage(CRASH_JS_ERRORS_KEY);
      const recentFatal = jsErrors.filter(e =>
        e.ts > ackJsTs && (e.source === 'window.error' || e.source === 'unhandledrejection')
      );
      if (recentFatal.length > 0) {
        const last = recentFatal[recentFatal.length - 1];
        // Only prompt for errors from a previous run (older than 5s)
        if (Date.now() - last.ts > 5000) {
          hasCrash = true;
          summary = `JavaScript-fout (${last.time}): ${last.message.slice(0, 100)}`;
        }
      }
    }

    if (hasCrash) {
      const banner = $('crash-detected-banner');
      const bannerText = $('crash-detected-banner-text');
      if (banner && bannerText) {
        bannerText.textContent = `⚠️ Vorige sessie gecrasht: ${summary}`;
        banner.style.display = 'flex';
        banner.dataset.summary = summary;
      } else {
        openCrashReportModal({ detectedCrash: true, summary });
      }
    }
  } catch {}
}
