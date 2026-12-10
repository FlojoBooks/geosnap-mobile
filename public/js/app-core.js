// Core runtime state, constants, and small UI helpers.
const state = {
  session: null,
  mode: 'locatie',
  phoneFacing: 'environment',
  phoneDeviceId: '',
  phoneStream: null,
  gps: { latitude: null, longitude: null, accuracy: null },
  liveTimer: null,
  liveBusy: false,
  unvObjectUrl: null,
  photos: [],
  map: null,
  mapItems: [],
  gpsItems: [],
  selectedPhotoId: null,
  selectedGalleryPhotoId: null,
  pendingConePhotoId: null,
  coneOverlayOpen: false,
  pendingMobileFileCapture: null,
  captureBusy: false,
  workflowModalOpen: false,
  workflowGate: null,
  missingImageModalOpen: false,
  missingImageGate: null,
  retakeResume: null,
  retakePhotoId: null,
  referenceCaptureActive: false,
  specialCaptureKind: '',
  pendingSpecialQuestionPhotoId: null,
  pendingParkingPhotoId: null,
  pendingCentralPhotoId: null,
  referencePreviousMode: 'beeld',
  mapPreloadKey: '',
  mapPreloadBusy: false,
  mapCenteredOnGps: false,
  mapUserInteracted: false,
  startupMapCenteredOnGps: false,
  startupMapUserInteracted: false,
  gpsCenterBtnEl: null,
  startupGpsCenterBtnEl: null,
  exportMarkerSize: 18,
  unvPaintFlip: false,
  snapshotPaths: [],
  snapshotPathCacheKey: '',
  workingSnapshotPath: '',
  digestAuthCache: {},
  inflightUnvPromise: null,
  lastUnvBlob: null,
  lastUnvBlobAt: 0,
  lastUnvBlobKey: '',
  pendingBeeldCaptures: new Map(),
  tileLayer: null,
  customMapOverlay: null,
  customMapObjectUrl: null,
  useCustomMap: true,
  wakeLock: null,
  quoteModalOpen: false,
  clientsModalOpen: false,
  mapFloorFilter: 'all',
  activeFloorLayers: null,
  floorLayerGroups: {},
  mapLayerControl: null
};

const PRICING_KEY = 'alphatron-geosnap-mobile-pricing';
const DEFAULT_PRICING = {
  "Hostalliet": 4.50,
  "P25": 6.00,
  "Stalen buis": 12.50,
  "Bestaande kabelgoot": 0.00
};

function getCablePricing() {
  const saved = localStorage.getItem(PRICING_KEY);
  if (!saved) return { ...DEFAULT_PRICING };
  try {
    return JSON.parse(saved);
  } catch {
    return { ...DEFAULT_PRICING };
  }
}

function saveCablePricing(pricing) {
  localStorage.setItem(PRICING_KEY, JSON.stringify(pricing));
}

function getCableTypes() {
  return Object.keys(getCablePricing());
}

const APP_SETTINGS_KEY = 'alphatron-geosnap-mobile-app-settings';
const DEFAULT_APP_SETTINGS = {
  server16MinCams: 7,
  server32MinCams: 15,
  defaultCabinetType: 'middel',
  defaultNewInstall: 'ja',
  defaultSurveyor: 'CHS',
  defaultConeFov: 90,
  defaultConeRange: 20,
  rotateUnv180: true,
  backgroundBeeldCapture: true,
  unvLiveIntervalMs: 500,
  autoCheckUpdates: true,
  githubRepo: 'FlojoBooks/geosnap-mobile',
  githubToken: ''
};

function getAppSettings() {
  const saved = localStorage.getItem(APP_SETTINGS_KEY);
  if (!saved) return { ...DEFAULT_APP_SETTINGS };
  try {
    return { ...DEFAULT_APP_SETTINGS, ...JSON.parse(saved) };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

function saveAppSettings(nextSettings) {
  const merged = { ...getAppSettings(), ...nextSettings };
  localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(merged));
  return merged;
}

function resetAppSettings() {
  localStorage.removeItem(APP_SETTINGS_KEY);
  return { ...DEFAULT_APP_SETTINGS };
}

function getPhotoCableSegments(photo) {
  const types = getCableTypes();
  const defaultType = types[0] || 'Hostalliet';
  if (photo && Array.isArray(photo.cable_segments) && photo.cable_segments.length) {
    return photo.cable_segments.map(seg => ({
      type: seg.type || defaultType,
      length: Math.max(0, Number(seg.length || 0))
    }));
  }
  if (photo && (photo.cable_type || Number(photo.cable_length || 0) > 0)) {
    return [{
      type: photo.cable_type || defaultType,
      length: Math.max(0, Number(photo.cable_length || 0))
    }];
  }
  return [{ type: defaultType, length: 0 }];
}

function summarizeCableSegments(segments) {
  const cleaned = (Array.isArray(segments) ? segments : [])
    .map(seg => ({
      type: String(seg.type || '').trim(),
      length: Math.max(0, Number(seg.length || 0))
    }))
    .filter(seg => seg.type && seg.length > 0);
  const totalLength = cleaned.reduce((sum, seg) => sum + seg.length, 0);
  let summaryType = '';
  if (cleaned.length === 1) {
    summaryType = cleaned[0].type;
  } else if (cleaned.length > 1) {
    summaryType = cleaned.map(seg => `${seg.length}m ${seg.type}`).join(' + ');
  }
  return {
    cable_segments: cleaned,
    cable_type: summaryType,
    cable_length: totalLength
  };
}

function floorSortOrder(floor) {
  const val = String(floor || '').trim().toLowerCase();
  if (!val || val === 'bg' || val === 'begane grond') return 0;
  const negMatch = /^-(\d+)/.exec(val);
  if (negMatch) return -Number(negMatch[1]);
  const posMatch = /^(\d+)/.exec(val);
  if (posMatch) return Number(posMatch[1]);
  return 999;
}

function compareFloors(a, b) {
  const diff = floorSortOrder(a) - floorSortOrder(b);
  if (diff !== 0) return diff;
  return String(a || '').localeCompare(String(b || ''), 'nl');
}

const CLIENTS_KEY = 'alphatron-geosnap-mobile-clients';

function getClients() {
  const saved = localStorage.getItem(CLIENTS_KEY);
  if (!saved) return [];
  try {
    return JSON.parse(saved);
  } catch {
    return [];
  }
}

function saveClients(clients) {
  localStorage.setItem(CLIENTS_KEY, JSON.stringify(clients));
}

const $ = (id) => document.getElementById(id);
const DB_NAME = 'alphatron-geosnap-mobile';
const DB_VERSION = 2;
const APP_VERSION = '0.2.30';
const UNV_LIVE_INTERVAL_MS = 500;
const CAMERA_NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache'
};
const TILE_SIZE = 256;
const TILE_ZOOM = 19;
const TILE_PRELOAD_RADIUS = 2;
const TILE_URL_TEMPLATE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const HIGH_QUALITY_VIDEO = {
  width: { ideal: 1920 },
  height: { ideal: 1080 }
};
const SNAPSHOT_PATHS = [
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=0',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=1',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=2',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=3',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=4',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=5',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=1&Channel=0',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=1&Channel=1',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=1&Channel=2',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=1&Channel=3',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=2&Channel=0',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=2&Channel=1',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=2&Channel=2',
  '/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Profile=2&Channel=3',
  '/images/snapshot.jpg',
  '/cgi-bin/snapshot.cgi'
];
const SNAPSHOT_PATH = SNAPSHOT_PATHS[0];
const VIDEO_PROFILE_PATHS = [
  '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view',
  '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view&Channel=0',
  '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view&Channel=1',
  '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view&Channel=2',
  '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view&Channel=3'
];
const SETTINGS_KEY = 'alphatron-geosnap-mobile-camera';
const PHONE_DEVICE_KEY = 'alphatron-geosnap-mobile-phone-device';
let dbPromise = null;

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2600);
}

function setCaptureBusy(isBusy, title = 'Foto wordt gemaakt...') {
  state.captureBusy = isBusy;
  const status = $('capture-status');
  const titleEl = $('capture-status-title');
  const textEl = $('capture-status-text');
  const viewer = $('viewer');
  if (titleEl) titleEl.textContent = title;
  if (textEl) textEl.textContent = isBusy ? 'Niet nog een keer drukken' : '';
  status?.classList.toggle('show', isBusy);
  viewer?.classList.toggle('capturing', isBusy);
  $('btn-capture')?.classList.toggle('busy', isBusy);
  syncCaptureLocks();
}

function syncCaptureLocks() {
  const locked = state.captureBusy || state.workflowModalOpen || state.missingImageModalOpen;
  const button = $('btn-capture');
  const refreshButton = $('btn-refresh');
  const referenceButton = $('btn-reference-photo');
  const centralButton = $('btn-central-equipment');
  const parkingButton = $('btn-parking-photo');
  if (button) button.disabled = locked;
  if (refreshButton) refreshButton.disabled = locked;
  if (referenceButton) referenceButton.disabled = locked;
  if (centralButton) centralButton.disabled = locked;
  if (parkingButton) parkingButton.disabled = locked;
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}
