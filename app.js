'use strict';

// ---------- Constants ----------

const SETTINGS_KEY = 'hrd.settings.v1';
const DEVICE_KEY = 'hrd.lastDeviceId';
const RECORDING_KEY = 'hrd.recording.v2';
const SESSION_KEY = 'hrd.sessionStart';
const SESSION_GAP_MS = 30 * 60 * 1000;  // a break this long starts a new session
const RESTORE_MAX_MS = 12 * 60 * 60 * 1000;
// % of max heart rate where each zone starts, when filled from max. For 3
// zones these are rough stand-ins for the two thresholds (about 82% and 88%
// of max); a threshold test gives better values.
const DEFAULT_PCTS = { 5: [50, 60, 70, 80, 90], 3: [50, 82, 88] };
const STALE_MS = 5000;          // reading older than this is shown dimmed
const MAX_GAP_MS = 5000;        // longest gap counted as zone time / drawn as a line
const HISTORY_KEEP_MS = 60 * 60 * 1000;
const RMSSD_WINDOW_MS = 60 * 1000;      // HRV (RMSSD) over the last minute
const ALPHA1_WINDOW_MS = 2 * 60 * 1000; // DFA alpha1 over the last 2 minutes

// Five zones, as Suunto, Garmin, Polar and Apple Watch use.
const ZONES5 = [
  { label: 'Below Z1', name: 'Warm-up', color: '#334155' },
  { label: 'Zone 1', name: 'Very easy', color: '#64748b' },
  { label: 'Zone 2', name: 'Easy', color: '#2563eb' },
  { label: 'Zone 3', name: 'Moderate', color: '#16a34a' },
  { label: 'Zone 4', name: 'Hard', color: '#ea580c' },
  { label: 'Zone 5', name: 'Maximal', color: '#dc2626' },
];

// Three zones, as in polarised training: below the first threshold, between
// the two thresholds, and above the second.
const ZONES3 = [
  ZONES5[0],
  { label: 'Zone 1', name: 'Easy', color: '#16a34a' },
  { label: 'Zone 2', name: 'Threshold', color: '#ea580c' },
  { label: 'Zone 3', name: 'Hard', color: '#dc2626' },
];

const $ = (id) => document.getElementById(id);
const el = {
  dot: $('status-dot'),
  statusText: $('status-text'),
  elapsed: $('elapsed'),
  recBadge: $('rec-badge'),
  record: $('btn-record'),
  finish: $('btn-finish'),
  finishDialog: $('finish'),
  finishTitle: $('finish-title'),
  finishSummary: $('finish-summary'),
  finishSaved: $('finish-saved'),
  finishError: $('finish-error'),
  saveFit: $('save-fit'),
  saveTcx: $('save-tcx'),
  finishResume: $('finish-resume'),
  finishDone: $('finish-done'),
  historyBtn: $('btn-history'),
  run: $('run'),
  runPace: $('run-pace'),
  runCadence: $('run-cadence'),
  dist: $('dist'),
  hrv: $('hrv'),
  hrvRmssd: $('hrv-rmssd'),
  hrvAlpha: $('hrv-alpha'),
  hrvNote: $('hrv-note'),
  finishCal: $('finish-cal'),
  treadmillKm: $('treadmill-km'),
  finishCalibrate: $('finish-calibrate'),
  finishCalDone: $('finish-cal-done'),
  calibrate: $('calibrate'),
  treadmillSpeed: $('treadmill-speed'),
  connect: $('btn-connect'),
  demo: $('btn-demo'),
  settingsBtn: $('btn-settings'),
  fullscreen: $('btn-fullscreen'),
  bpm: $('bpm'),
  zoneLabel: $('zone-label'),
  zoneName: $('zone-name'),
  pct: $('pct'),
  warn: $('warn'),
  zonebar: $('zonebar'),
  zoneTimes: $('zone-times'),
  avg: $('avg'),
  max: $('max'),
  chart: $('chart'),
  dialog: $('settings'),
  form: $('settings-form'),
  zoneInputs: $('zone-inputs'),
  fillPct: $('fill-pct'),
  zoneHint: $('zone-hint'),
  formError: $('form-error'),
  cancel: $('settings-cancel'),
  reset: $('btn-reset'),
};

// ---------- Settings ----------

function defaultZones(maxHr, count = 5) {
  return DEFAULT_PCTS[count].map((p) => Math.round((maxHr * p) / 100));
}

// The zones in use: 5 or 3. Both sets of starts are kept, so switching
// between them loses neither.
const zoneCount = (s = settings) => s.zoneCount;
const zoneStarts = (s = settings) => (s.zoneCount === 3 ? s.threeZones : s.zones);
const zoneNames = (count = settings.zoneCount) => (count === 3 ? ZONES3 : ZONES5);
const zoneInfo = (z) => zoneNames()[z];

function settingsError(s) {
  if (!s || !Number.isInteger(s.maxHr) || s.maxHr < 100 || s.maxHr > 240) {
    return 'Max heart rate must be a whole number from 100 to 240.';
  }
  if (s.zoneCount !== 3 && s.zoneCount !== 5) return 'Choose 3 or 5 zones.';
  const ok = (z, n) => Array.isArray(z) && z.length === n && z.every(Number.isInteger);
  if (!ok(s.zones, 5) || !ok(s.threeZones, 3)) return 'Each zone start must be a whole number.';
  const z = zoneStarts(s);
  if (z[0] < 40) return 'Zone 1 must start at 40 bpm or above.';
  for (let i = 1; i < z.length; i++) {
    if (z[i] <= z[i - 1]) return `Zone ${i + 1} must start above zone ${i}.`;
  }
  if (z[z.length - 1] >= s.maxHr) return `Zone ${z.length} must start below your max heart rate.`;
  if (![5, 10, 20, 30, 60].includes(s.chartMinutes)) return 'Choose a graph length.';
  if (typeof s.paceFactor !== 'number' || !(s.paceFactor >= 0.5 && s.paceFactor <= 1.5)) {
    return 'Pace correction must be between 0.5 and 1.5.';
  }
  if (typeof s.cadenceDouble !== 'boolean') return 'Choose how the strap sends cadence.';
  return null;
}

function defaultSettings() {
  return {
    maxHr: 185, zoneCount: 5, zones: defaultZones(185), threeZones: defaultZones(185, 3),
    chartMinutes: 10, paceFactor: 1, cadenceDouble: true,
  };
}

function loadSettings() {
  try {
    // Fill in settings added after the saved copy was made.
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    const s = { ...defaultSettings(), ...saved };
    if (saved && !saved.threeZones) s.threeZones = defaultZones(s.maxHr, 3);
    if (!settingsError(s)) return s;
  } catch { /* fall through to defaults */ }
  return defaultSettings();
}

let settings = loadSettings();

function zoneFor(bpm) {
  let zone = 0;
  zoneStarts().forEach((lo, i) => { if (bpm >= lo) zone = i + 1; });
  return zone;
}

// [low, high) bpm range of zone 1..zoneCount. The top zone ends at max.
function zoneRange(z) {
  const starts = zoneStarts();
  const lo = starts[z - 1];
  const hi = z < starts.length ? starts[z] : Math.max(settings.maxHr, lo + 1);
  return [lo, hi];
}

// ---------- Pace and cadence ----------
//
// The strap's readings are stored as sent. The pace correction and the
// cadence doubling are applied when they are shown or saved, so changing
// them later also corrects earlier readings.

const calSpeed = (raw) => raw * settings.paceFactor;                          // m/s
const stepsPerMin = (raw) => (settings.cadenceDouble ? raw * 2 : raw);

function calibrateRsc(readings) {
  return readings.map((r) => ({ t: r.t, speed: calSpeed(r.speed), cadence: stepsPerMin(r.cadence) }));
}

function formatPace(speed) {
  if (!(speed > 0.3)) return '--';
  const s = Math.round(1000 / speed);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------- Session state ----------
//
// The session is what the stats (zone times, avg, max, clock) cover. It
// starts on Reset, when a recording starts, or after a 30-minute break.
// Readings are stored as they arrive, so after a reload the session and
// the graph are rebuilt from storage.

function newSession() {
  return {
    start: null, lastT: null, lastZone: 0, zoneMs: [0, 0, 0, 0, 0, 0], sum: 0, count: 0, max: 0,
    rawDist: 0, lastRsc: null,   // distance in metres before the pace correction
  };
}

let session = newSession();
let sessionStartAt = Number(localStorage.getItem(SESSION_KEY)) || 0;
let recent = [];          // readings for the graph: { t, bpm }
let lastSeen = null;      // time of the newest valid reading
let last = null;          // { bpm, t }
let contactLost = false;
let storageError = null;
let lastRsc = null;       // newest pace reading as sent: { t, speed, cadence }
let recentRsc = [];       // the last minute of pace readings, for calibration
let recentRr = [];        // recent beat-to-beat intervals: { t, rr } in ms
let hasRr = false;        // the strap sends beat-to-beat intervals

function startNewSession(at = Date.now()) {
  session = newSession();
  sessionStartAt = at;
  localStorage.setItem(SESSION_KEY, String(at));
}

function resetSession() {
  startNewSession();
  render();
  drawChart();
}

function inRecording(t) {
  return rec.segments.some((g) => t >= g.start && t <= (g.end ?? Infinity));
}

// While a recording is open, only time inside its segments counts.
function countsForStats(t) {
  if (t < sessionStartAt) return false;
  if (rec && rec.state !== 'finished') return inRecording(t);
  return true;
}

// Add one reading to the on-screen state. Used for live readings and when
// replaying stored readings after a reload.
function apply(sample) {
  if (!(sample.bpm > 0)) {
    contactLost = true;     // some straps send 0 bpm without skin contact
    return;
  }
  const { t, bpm } = sample;
  contactLost = sample.contact === false;

  if (lastSeen !== null && t - lastSeen > SESSION_GAP_MS && !rec) startNewSession(t);
  lastSeen = t;

  if (countsForStats(t)) {
    if (session.lastT !== null) session.zoneMs[session.lastZone] += Math.min(t - session.lastT, MAX_GAP_MS);
    if (session.start === null) session.start = t;
    session.lastT = t;
    session.lastZone = zoneFor(bpm);
    session.sum += bpm;
    session.count += 1;
    session.max = Math.max(session.max, bpm);
  } else {
    session.lastT = null;
  }

  recent.push({ t, bpm });
  while (recent.length && t - recent[0].t > HISTORY_KEEP_MS) recent.shift();
  addBeats(sample);
  last = { bpm, t };
}

// Keep the last few minutes of RR intervals for HRV. A gap in the readings
// (strap off, reconnect) starts again, so missing beats don't count as
// variability.
function addBeats(sample) {
  const prevT = last ? last.t : null;
  if (sample.contact === false || (prevT !== null && sample.t - prevT > MAX_GAP_MS)) recentRr = [];
  if (!sample.rr || !sample.rr.length || sample.contact === false) return;
  hasRr = true;
  for (const rr of sample.rr) recentRr.push({ t: sample.t, rr });
  while (recentRr.length && sample.t - recentRr[0].t > ALPHA1_WINDOW_MS) recentRr.shift();
}

// RMSSD over the last minute and DFA alpha1 over the last 2 minutes.
function currentHrv(now) {
  if (!last || now - last.t > STALE_MS || !recentRr.length) return { rmssd: null, alpha1: null };
  const minute = recentRr.filter((b) => now - b.t <= RMSSD_WINDOW_MS).map((b) => b.rr);
  const all = recentRr.filter((b) => now - b.t <= ALPHA1_WINDOW_MS).map((b) => b.rr);
  const span = now - recentRr[0].t;
  return {
    rmssd: span >= 30000 ? Hrv.rmssd(minute, 30) : null,
    alpha1: span >= ALPHA1_WINDOW_MS - 5000 ? Hrv.dfaAlpha1(all, 100) : null,
  };
}

function alpha1Note(a) {
  if (a >= 0.75) return 'aerobic';
  if (a >= 0.5) return 'between thresholds';
  return 'above threshold';
}

function storeName() {
  return demoTimer ? 'demo' : 'samples';
}

// A new reading: save it first, then show it.
function ingest(sample) {
  SampleStore.put(storeName(), sample).then(
    () => { if (storageError) { storageError = null; render(); } },
    (err) => { storageError = err.message || String(err); render(); },
  );
  apply(sample);
  render();
}

function applyRsc(r) {
  if (countsForStats(r.t)) {
    const prev = session.lastRsc;
    if (prev && r.t - prev.t <= MAX_GAP_MS) session.rawDist += prev.speed * ((r.t - prev.t) / 1000);
    session.lastRsc = r;
  } else {
    session.lastRsc = null;
  }
  lastRsc = r;
  recentRsc.push(r);
  while (recentRsc.length && r.t - recentRsc[0].t > 60000) recentRsc.shift();
}

// A new pace reading from the strap (or demo mode, which isn't stored).
function ingestRsc(r) {
  if (!demoTimer) {
    SampleStore.put('rsc', r).catch((err) => { storageError = err.message || String(err); });
  }
  applyRsc(r);
  render();
}

// Rebuild the session, graph and last reading from storage after a reload.
async function restore() {
  const now = Date.now();
  const store = rec ? rec.source : demoTimer ? 'demo' : 'samples';
  const from = Math.min(Math.max(sessionStartAt, now - RESTORE_MAX_MS), now - HISTORY_KEEP_MS);
  let samples = [];
  let paces = [];
  try {
    samples = await SampleStore.range(store, from, now);
    if (store === 'samples') paces = await SampleStore.range('rsc', from, now);
  } catch (err) {
    storageError = err.message || String(err);
  }
  const events = [...samples.map((x) => [apply, x]), ...paces.map((x) => [applyRsc, x])];
  events.sort((a, b) => a[1].t - b[1].t);
  for (const [fn, x] of events) fn(x);
  contactLost = false;
  if (last && now - last.t > 60000) last = null;
  if (lastRsc && now - lastRsc.t > 60000) lastRsc = null;
  if (!rec && lastSeen !== null && now - lastSeen > SESSION_GAP_MS) startNewSession(now);
  render();
  drawChart();
}

// ---------- Rendering ----------

function formatDuration(ms) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

let segments = [];
let marker = null;
let zoneTimeCells = [];

function buildZoneBar() {
  el.zonebar.replaceChildren();
  segments = [];
  for (let z = 1; z <= zoneCount(); z++) {
    const [lo, hi] = zoneRange(z);
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.style.setProperty('--c', zoneInfo(z).color);
    const name = document.createElement('span');
    name.textContent = `Z${z}`;
    const range = document.createElement('span');
    range.textContent = z < zoneCount() ? `${lo}–${hi - 1}` : `${lo}+`;
    seg.append(name, range);
    el.zonebar.append(seg);
    segments.push(seg);
  }
  marker = document.createElement('div');
  marker.className = 'marker';
  marker.hidden = true;
  el.zonebar.append(marker);
}

function buildZoneTimes() {
  el.zoneTimes.replaceChildren();
  zoneTimeCells = [];
  el.zoneTimes.style.setProperty('--n', zoneCount());
  for (let z = 1; z <= zoneCount(); z++) {
    const cell = document.createElement('div');
    cell.className = 'zt';
    cell.style.setProperty('--c', zoneInfo(z).color);
    const label = document.createElement('span');
    label.textContent = `Z${z}`;
    const value = document.createElement('b');
    value.textContent = '0:00';
    cell.append(label, value);
    el.zoneTimes.append(cell);
    zoneTimeCells.push(value);
  }
}

function markerPosition(bpm, z) {
  if (z === 0) return 0;
  const [lo, hi] = zoneRange(z);
  const frac = Math.min(Math.max((bpm - lo) / (hi - lo), 0), 1);
  return ((z - 1 + frac) / zoneCount()) * 100;
}

function render() {
  const now = Date.now();
  const stale = !last || now - last.t > STALE_MS;
  document.body.classList.toggle('stale', stale);

  if (last) {
    const z = zoneFor(last.bpm);
    const zone = zoneInfo(z);
    document.documentElement.style.setProperty('--zone', zone.color);
    el.bpm.textContent = last.bpm;
    el.zoneLabel.textContent = zone.label;
    el.zoneName.textContent = zone.name;
    el.pct.textContent = `${Math.round((last.bpm / settings.maxHr) * 100)}% of max`;
    segments.forEach((s, i) => s.classList.toggle('active', i + 1 === z));
    marker.hidden = false;
    marker.style.left = `${markerPosition(last.bpm, z)}%`;
  } else {
    document.documentElement.style.setProperty('--zone', '#1e293b');
    el.bpm.textContent = '--';
    el.zoneLabel.textContent = '--';
    el.zoneName.textContent = bluetoothProblem() ? '' : 'Put on the strap and press Connect';
    el.pct.textContent = '';
    segments.forEach((s) => s.classList.remove('active'));
    marker.hidden = true;
  }

  let warning = '';
  if (storageError) warning = `Readings are not being saved in the browser: ${storageError}`;
  else if (contactLost) warning = 'No skin contact. Wet the strap electrodes and tighten it.';
  else if (last && stale) warning = 'No signal from the strap.';
  else if (!last) warning = bluetoothProblem() || '';
  el.warn.textContent = warning;
  el.warn.hidden = !warning;

  zoneTimeCells.forEach((cell, i) => { cell.textContent = formatDuration(session.zoneMs[i + 1]); });
  el.avg.textContent = session.count ? Math.round(session.sum / session.count) : '--';
  const hasPace = lastRsc !== null || session.rawDist > 0;
  el.run.hidden = !hasPace;
  if (hasPace) {
    const fresh = lastRsc && now - lastRsc.t <= STALE_MS;
    el.runPace.textContent = fresh ? formatPace(calSpeed(lastRsc.speed)) : '--';
    el.runCadence.textContent = fresh ? stepsPerMin(lastRsc.cadence) : '--';
  }
  el.dist.textContent = hasPace ? (calSpeed(session.rawDist) / 1000).toFixed(2) : '--';
  const hrv = currentHrv(now);
  el.hrv.hidden = !hasRr;
  el.hrvRmssd.textContent = hrv.rmssd ? Math.round(hrv.rmssd.value) : '--';
  el.hrvAlpha.textContent = hrv.alpha1 ? hrv.alpha1.value.toFixed(2) : '--';
  el.hrvNote.textContent = hrv.alpha1 ? alpha1Note(hrv.alpha1.value) : (hrv.rmssd ? '' : 'measuring…');
  el.max.textContent = session.count ? session.max : '--';
  if (rec) el.elapsed.textContent = formatDuration(recordedMs(now));
  else el.elapsed.textContent = session.start ? formatDuration(now - session.start) : '0:00';
}

function drawChart() {
  const canvas = el.chart;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const now = Date.now();
  const span = settings.chartMinutes * 60000;
  const t0 = now - span;
  const yMin = Math.max(30, zoneStarts()[0] - 15);
  const yMax = settings.maxHr + 5;
  const y = (b) => h - ((Math.min(Math.max(b, yMin), yMax) - yMin) / (yMax - yMin)) * h;
  const x = (t) => ((t - t0) / span) * w;

  // Zone bands
  for (let z = 1; z <= zoneCount(); z++) {
    const [lo, hi] = zoneRange(z);
    const top = y(z === zoneCount() ? yMax : hi);
    ctx.fillStyle = `${zoneInfo(z).color}55`;
    ctx.fillRect(0, top, w, y(lo) - top);
  }

  // Heart rate line, broken where data is missing
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(2, h / 55);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  let prevT = null;
  for (const p of recent) {
    if (p.t < t0 - MAX_GAP_MS) continue;
    const px = x(p.t);
    const py = y(p.bpm);
    if (prevT === null || p.t - prevT > MAX_GAP_MS) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
    prevT = p.t;
  }
  ctx.stroke();

  const fontPx = Math.max(11, Math.round(h / 11));
  ctx.font = `${fontPx}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText(`Last ${settings.chartMinutes} min`, 10, fontPx + 6);
}

// ---------- Status ----------

let statusState = 'idle';

function setStatus(state, text) {
  statusState = state;
  el.dot.className = `dot ${state}`;
  el.statusText.textContent = text;
  const active = device && !userDisconnect && ['connected', 'connecting', 'reconnecting'].includes(state);
  el.connect.textContent = active ? 'Disconnect' : 'Connect';
}

function bluetoothProblem() {
  if (!window.isSecureContext) return 'Web Bluetooth is blocked here. Open index.html directly in Chrome (see README).';
  if (!navigator.bluetooth) return 'This browser has no Web Bluetooth. Use Chrome or Edge.';
  return null;
}

// ---------- Bluetooth ----------

let device = null;
let userDisconnect = false;
let reconnectTimer = null;
let retryDelay = 1000;

function parseHeartRate(dv) {
  const flags = dv.getUint8(0);
  const is16Bit = flags & 0x01;
  const contactSupported = flags & 0x04;
  const contactDetected = flags & 0x02;
  const bpm = is16Bit ? dv.getUint16(1, true) : dv.getUint8(1);
  let offset = is16Bit ? 3 : 2;
  let energy = null;
  if (flags & 0x08) {
    energy = dv.getUint16(offset, true);
    offset += 2;
  }
  const rr = [];  // beat-to-beat intervals in ms
  if (flags & 0x10) {
    for (; offset + 1 < dv.byteLength; offset += 2) rr.push(Math.round((dv.getUint16(offset, true) * 1000) / 1024));
  }
  return { bpm, contact: contactSupported ? Boolean(contactDetected) : null, rr, energy };
}

function onMeasurement(event) {
  const m = parseHeartRate(event.target.value);
  const sample = { t: Date.now(), bpm: m.bpm, contact: m.contact, dev: deviceName() };
  if (m.rr.length) sample.rr = m.rr;
  if (m.energy !== null) sample.energy = m.energy;
  StrapCheck.onHeartRate(sample);
  ingest(sample);
}

function deviceName() {
  return (device && device.name) || 'heart rate strap';
}

async function readBattery(server) {
  try {
    const svc = await server.getPrimaryService('battery_service');
    const ch = await svc.getCharacteristic('battery_level');
    return (await ch.readValue()).getUint8(0);
  } catch {
    return null;
  }
}

let attaching = false;

async function attach() {
  clearTimeout(reconnectTimer);
  if (!device || userDisconnect || attaching) return;
  attaching = true;
  try {
    await attachOnce();
  } finally {
    attaching = false;
  }
}

async function attachOnce() {
  const target = device;
  setStatus(statusState === 'reconnecting' ? 'reconnecting' : 'connecting', `Connecting to ${deviceName()}…`);
  try {
    const server = await target.gatt.connect();
    const svc = await server.getPrimaryService('heart_rate');
    const ch = await svc.getCharacteristic('heart_rate_measurement');
    ch.addEventListener('characteristicvaluechanged', onMeasurement);
    await ch.startNotifications();
    if (target !== device || userDisconnect) return;
    retryDelay = 1000;
    const battery = await readBattery(server);
    const info = await StrapCheck.probe(server, battery);
    if (target !== device || userDisconnect) return;
    const extra = info.rsc === 'yes' ? ' · pace & cadence' : '';
    setStatus('connected', `${deviceName()}${battery !== null ? ` · battery ${battery}%` : ''}${extra}`);
    requestWakeLock();
  } catch (err) {
    if (target !== device || userDisconnect) return;
    console.warn('Connect failed:', err);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  setStatus('reconnecting', `Waiting for ${deviceName()}… (wear the strap)`);
  reconnectTimer = setTimeout(attach, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 10000);
}

function onDisconnected() {
  if (userDisconnect) return;
  scheduleReconnect();
}

function useDevice(d) {
  if (device && device !== d) {
    device.removeEventListener('gattserverdisconnected', onDisconnected);
    if (device.gatt.connected) device.gatt.disconnect();
  }
  if (device !== d) StrapCheck.reset();
  device = d;
  userDisconnect = false;
  retryDelay = 1000;
  localStorage.setItem(DEVICE_KEY, d.id);
  d.addEventListener('gattserverdisconnected', onDisconnected);
  attach();
}

async function connect() {
  const problem = bluetoothProblem();
  if (problem) {
    setStatus('error', problem);
    return;
  }
  try {
    const d = await navigator.bluetooth.requestDevice({
      filters: [{ services: ['heart_rate'] }],
      optionalServices: ['battery_service', 'device_information', 'running_speed_and_cadence'],
    });
    if (demoTimer) stopDemo();
    useDevice(d);
  } catch (err) {
    // NotFoundError means the user closed the chooser.
    if (err.name !== 'NotFoundError') setStatus('error', err.message);
  }
}

function disconnect() {
  userDisconnect = true;
  clearTimeout(reconnectTimer);
  if (device && device.gatt.connected) device.gatt.disconnect();
  setStatus('idle', 'Disconnected');
}

function onConnectClick() {
  if (device && !userDisconnect && statusState !== 'idle' && statusState !== 'error') disconnect();
  else connect();
}

// Chrome can reopen a previously chosen strap without the chooser when
// navigator.bluetooth.getDevices() is available. In Chrome that needs
// chrome://flags/#enable-web-bluetooth-new-permissions-backend.
async function resumeLastDevice() {
  const id = localStorage.getItem(DEVICE_KEY);
  if (!id || bluetoothProblem()) return;
  if (!navigator.bluetooth.getDevices) {
    setStatus('idle', 'Press Connect to reconnect the strap');
    return;
  }
  try {
    const devices = await navigator.bluetooth.getDevices();
    const d = devices.find((x) => x.id === id);
    if (!d) {
      setStatus('idle', 'Press Connect to reconnect the strap');
      return;
    }
    useDevice(d);
    // Connect as soon as the strap is heard, instead of waiting for the next retry.
    if (d.watchAdvertisements) {
      d.addEventListener('advertisementreceived', () => {
        if (device === d && !userDisconnect && !d.gatt.connected) attach();
      });
      d.watchAdvertisements().catch(() => {});
    }
  } catch { /* ignore */ }
}

// ---------- Recording ----------
//
// A recording only marks time: rec = { segments: [{ start, end }], state,
// source, saved }. The readings themselves are already in storage, so the
// file is built from storage when the recording is saved. A segment's end
// is null while it is being recorded. state is 'recording', 'paused' or
// 'finished'. source is the store the readings are in.

function loadRecording() {
  try {
    const r = JSON.parse(localStorage.getItem(RECORDING_KEY));
    if (r && Array.isArray(r.segments) && r.segments.length && ['recording', 'paused', 'finished'].includes(r.state)) {
      return r;
    }
  } catch { /* ignore */ }
  return null;
}

let rec = loadRecording();
let finishActivity = null;   // { segments, samples, rsc } shown in the finish dialog
let finishPaces = [];        // the recording's pace readings as the strap sent them

function recordedMs(now = Date.now()) {
  return rec.segments.reduce((sum, g) => sum + ((g.end ?? now) - g.start), 0);
}

function persistRecording() {
  if (rec) localStorage.setItem(RECORDING_KEY, JSON.stringify(rec));
  else localStorage.removeItem(RECORDING_KEY);
}

function updateRecordUi() {
  const state = rec ? rec.state : 'idle';
  el.record.textContent = { idle: 'Record', recording: 'Pause', paused: 'Resume', finished: 'Record' }[state];
  el.record.disabled = state === 'finished';
  el.finish.hidden = state !== 'recording' && state !== 'paused';
  el.recBadge.hidden = state === 'idle';
  el.recBadge.className = `rec-badge ${state}`;
  el.recBadge.textContent = { idle: '', recording: 'REC', paused: 'PAUSED', finished: 'DONE' }[state];
  render();
}

function startRecording() {
  if (rec) return;
  const now = Date.now();
  rec = { segments: [{ start: now, end: null }], state: 'recording', source: storeName(), saved: false };
  persistRecording();
  startNewSession(now);
  updateRecordUi();
  requestWakeLock();
}

function pauseRecording() {
  if (!rec || rec.state !== 'recording') return;
  rec.segments[rec.segments.length - 1].end = Date.now();
  rec.state = 'paused';
  session.lastT = null;
  persistRecording();
  updateRecordUi();
}

function resumeRecording() {
  if (!rec || rec.state === 'recording') return;
  rec.segments.push({ start: Date.now(), end: null });
  rec.state = 'recording';
  rec.saved = false;
  session.lastT = null;
  persistRecording();
  if (el.finishDialog.open) el.finishDialog.close();
  updateRecordUi();
  requestWakeLock();
}

function finishRecording() {
  if (!rec || rec.state === 'finished') return;
  if (rec.state === 'recording') rec.segments[rec.segments.length - 1].end = Date.now();
  rec.state = 'finished';
  persistRecording();
  updateRecordUi();
  openFinishDialog();
}

function toggleRecording() {
  if (!rec) startRecording();
  else if (rec.state === 'recording') pauseRecording();
  else if (rec.state === 'paused') resumeRecording();
}

// Forget the recording marks. The readings stay in storage (see History).
function clearRecording() {
  rec = null;
  finishActivity = null;
  persistRecording();
  updateRecordUi();
}

function showSummary(container, sum) {
  const started = new Date(sum.startMs).toLocaleString([], {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });
  const parts = [
    ['Started', started],
    ['Moving time', formatDuration(sum.timerMs)],
    ['Total time', formatDuration(sum.elapsedMs)],
    ['Avg heart rate', sum.avg ? `${sum.avg} bpm` : '--'],
    ['Max heart rate', sum.max ? `${sum.max} bpm` : '--'],
  ];
  if (sum.distanceM !== null) {
    parts.push(
      ['Distance', `${(sum.distanceM / 1000).toFixed(2)} km (estimated)`],
      ['Avg pace', `${formatPace(sum.avgSpeed)} /km`],
      ['Avg cadence', sum.avgCadence ? `${sum.avgCadence} steps/min` : '--'],
    );
  }
  container.replaceChildren();
  for (const [label, value] of parts) {
    const b = document.createElement('b');
    b.textContent = value;
    container.append(`${label}: `, b, document.createElement('br'));
  }
}

async function openFinishDialog() {
  const segs = rec.segments;
  el.finishSaved.textContent = '';
  el.finishError.textContent = '';
  el.saveFit.disabled = el.saveTcx.disabled = true;
  if (!el.finishDialog.open) el.finishDialog.showModal();
  try {
    const from = segs[0].start;
    const to = segs[segs.length - 1].end;
    const all = await SampleStore.range(rec.source, from, to);
    const paces = rec.source === 'samples' ? await SampleStore.range('rsc', from - MAX_GAP_MS, to) : [];
    finishPaces = paces;
    finishActivity = { segments: segs, samples: all.filter((x) => x.bpm > 0), rsc: calibrateRsc(paces) };
  } catch (err) {
    el.finishError.textContent = `Could not read stored heart rate: ${err.message}`;
    return;
  }
  const sum = ActivityExport.summarize(finishActivity);
  showSummary(el.finishSummary, sum);
  el.finishCal.hidden = !(sum.distanceM > 0);
  el.treadmillKm.value = '';
  el.finishCalDone.textContent = '';
  el.saveFit.disabled = el.saveTcx.disabled = sum.count === 0;
  if (sum.count === 0) el.finishError.textContent = 'No heart rate was recorded, so there is nothing to save.';
}

function fileStem(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `treadmill-run-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Save an activity { segments, samples } as a FIT or TCX file. Returns the file name.
function saveActivity(activity, format) {
  const name = `${fileStem(activity.segments[0].start)}.${format}`;
  if (format === 'fit') download(ActivityExport.buildFit(activity), name, 'application/vnd.ant.fit');
  else download(ActivityExport.buildTcx(activity), name, 'application/vnd.garmin.tcx+xml');
  return name;
}

function saveRecording(format) {
  if (!finishActivity) return;
  try {
    const name = saveActivity(finishActivity, format);
    rec.saved = true;
    persistRecording();
    el.finishSaved.textContent = `Saved ${name} to your Downloads folder.`;
    el.finishError.textContent = '';
  } catch (err) {
    el.finishError.textContent = `Could not save: ${err.message}`;
  }
}

el.record.addEventListener('click', toggleRecording);
el.finish.addEventListener('click', finishRecording);
el.saveFit.addEventListener('click', () => saveRecording('fit'));
el.saveTcx.addEventListener('click', () => saveRecording('tcx'));
el.finishResume.addEventListener('click', resumeRecording);

// Pace correction from the treadmill's distance for the whole recording.
el.finishCalibrate.addEventListener('click', () => {
  if (!finishActivity) return;
  el.finishCalDone.textContent = '';
  const km = Number(el.treadmillKm.value);
  if (!(km >= 0.1 && km <= 100)) {
    el.finishError.textContent = 'Enter the distance the treadmill shows, in km.';
    return;
  }
  const raw = ActivityExport.summarize({ ...finishActivity, rsc: finishPaces }).distanceM;
  const factor = (km * 1000) / raw;
  if (!(raw > 0) || !(factor >= 0.5 && factor <= 1.5)) {
    el.finishError.textContent = `The strap measured ${(raw / 1000).toFixed(2)} km, too far from ${km} km to correct. Check the distance.`;
    return;
  }
  settings = { ...settings, paceFactor: Math.round(factor * 1000) / 1000 };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  finishActivity = { ...finishActivity, rsc: calibrateRsc(finishPaces) };
  showSummary(el.finishSummary, ActivityExport.summarize(finishActivity));
  el.finishError.textContent = '';
  el.finishCalDone.textContent = `Pace correction set to ${settings.paceFactor}. Files you save now use it.`;
  render();
});
el.finishDone.addEventListener('click', () => el.finishDialog.close());
// Closing the dialog (Close button or Esc) ends the finished recording.
el.finishDialog.addEventListener('close', () => {
  if (rec && rec.state === 'finished') clearRecording();
});

// ---------- Demo mode ----------

let demoTimer = null;
const demoBeat = { acc: 0, noise: 0 };

// Count the session again from storage, as after a reload. Used when the
// zones change, so the zone times follow them.
function rebuildFromStore() {
  session = newSession();
  recent = [];
  lastRsc = null;
  recentRsc = [];
  recentRr = [];
  hasRr = false;
  last = null;
  lastSeen = null;
  return restore();
}

function clearDisplay() {
  recent = [];
  lastRsc = null;
  recentRsc = [];
  recentRr = [];
  hasRr = false;
  last = null;
  lastSeen = null;
  contactLost = false;
  resetSession();
}

function startDemo() {
  if (device && !userDisconnect) disconnect();
  SampleStore.clear('demo').catch(() => {});
  const t0 = Date.now();
  demoTimer = setInterval(() => {
    const t = (Date.now() - t0) / 1000;
    const lo = zoneStarts()[0] - 10;
    const span = settings.maxHr - lo;
    const trend = lo + span * (0.5 + 0.45 * Math.sin(t / 45));
    const bpm = trend + Math.sin(t / 2) * 2 + (Math.random() - 0.5) * 2;
    // Beats for this second. Like a real heart, the variation is smoother
    // (higher alpha1) at low effort and more random at high effort.
    const rr = [];
    const effort = Math.min(Math.max((trend - lo) / span, 0), 1);
    const smooth = Math.min(Math.max(0.95 - effort * 1.1, 0), 0.9);
    while (demoBeat.acc < 1000) {
      demoBeat.noise = smooth * demoBeat.noise + (Math.random() - 0.5) * 30;
      const x = Math.round(60000 / trend + demoBeat.noise);
      rr.push(x);
      demoBeat.acc += x;
    }
    demoBeat.acc -= 1000;
    ingest({ t: Date.now(), bpm: Math.round(bpm), contact: true, dev: 'demo', rr });
    ingestRsc({ t: Date.now(), speed: 2.6 + Math.sin(t / 20) * 0.4, cadence: 82 + Math.round(Math.sin(t / 7) * 2) });
  }, 1000);
  clearDisplay();
  el.demo.textContent = 'Stop demo';
  setStatus('connected', 'Demo mode (simulated data)');
  requestWakeLock();
}

function stopDemo() {
  clearInterval(demoTimer);
  demoTimer = null;
  el.demo.textContent = 'Demo';
  clearDisplay();
  setStatus('idle', 'Not connected');
  restore();
}

function toggleDemo() {
  if (demoTimer) stopDemo();
  else startDemo();
}

// ---------- Screen: wake lock, full screen, idle UI ----------

let wakeLock = null;

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* not allowed right now */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (demoTimer || statusState === 'connected' || rec)) requestWakeLock();
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

document.addEventListener('fullscreenchange', () => {
  el.fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  drawChart();
});

let idleTimer = null;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!document.querySelector('dialog[open]')) document.body.classList.add('idle');
  }, 3000);
}
['mousemove', 'mousedown', 'keydown', 'touchstart'].forEach((type) => {
  window.addEventListener(type, wake, { passive: true });
});

// ---------- Settings dialog ----------

// The dialog keeps both sets of zone starts while it is open, so switching
// between 3 and 5 zones keeps what was typed in each.
let draftZones = { 5: [], 3: [] };

function buildZoneInputs(count) {
  el.zoneInputs.replaceChildren();
  for (let z = 1; z <= count; z++) {
    const label = document.createElement('label');
    const swatch = document.createElement('i');
    swatch.style.setProperty('--c', zoneNames(count)[z].color);
    const input = document.createElement('input');
    input.type = 'number';
    input.name = `z${z}`;
    input.inputMode = 'numeric';
    input.value = draftZones[count][z - 1] ?? '';
    label.append(swatch, `Zone ${z} · ${zoneNames(count)[z].name}`, input);
    el.zoneInputs.append(label);
  }
  el.fillPct.textContent = `Fill from max HR (${DEFAULT_PCTS[count].join(' / ')}%)`;
  el.zoneHint.textContent = count === 3
    ? 'Three zones are for polarised training: easy (below your first threshold), threshold (between the two) and hard (above your second threshold). Filling from max heart rate is only a rough guide: use your thresholds from a lab or field test if you have them.'
    : 'Five zones are what Suunto, Garmin, Polar and Apple Watch use. To match your watch, copy the bpm values from your Suunto heart rate zones.';
}

const dialogZoneCount = () => Number(field('zoneCount').value);

// Read the zone fields on screen into the draft, as numbers (or NaN).
function keepZoneInputs(count) {
  draftZones[count] = Array.from({ length: count }, (_, i) => field(`z${i + 1}`).value)
    .map((v) => (v === '' ? NaN : Number(v)));
}

function field(name) {
  return el.form.elements.namedItem(name);
}

function openSettings() {
  field('maxHr').value = settings.maxHr;
  draftZones = { 5: [...settings.zones], 3: [...settings.threeZones] };
  field('zoneCount').value = String(settings.zoneCount);
  buildZoneInputs(settings.zoneCount);
  field('chartMinutes').value = String(settings.chartMinutes);
  field('paceFactor').value = String(settings.paceFactor);
  field('cadenceDouble').checked = settings.cadenceDouble;
  el.treadmillSpeed.value = '';
  el.formError.textContent = '';
  el.dialog.showModal();
}

el.fillPct.addEventListener('click', () => {
  const max = Number(field('maxHr').value);
  if (!Number.isInteger(max) || max < 100 || max > 240) {
    el.formError.textContent = 'Enter a max heart rate from 100 to 240 first.';
    return;
  }
  el.formError.textContent = '';
  defaultZones(max, dialogZoneCount()).forEach((v, i) => { field(`z${i + 1}`).value = v; });
});

el.form.elements.namedItem('zoneCount').addEventListener('change', () => {
  const now = dialogZoneCount();
  keepZoneInputs(now === 3 ? 5 : 3);
  buildZoneInputs(now);
});

el.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const count = dialogZoneCount();
  keepZoneInputs(count);
  const keep = (draft, saved) => (draft.every(Number.isInteger) ? draft : saved);
  const next = {
    maxHr: Number(field('maxHr').value),
    zoneCount: count,
    // The zones not in use keep their saved values if their fields don't parse.
    zones: count === 5 ? draftZones[5] : keep(draftZones[5], settings.zones),
    threeZones: count === 3 ? draftZones[3] : keep(draftZones[3], settings.threeZones),
    chartMinutes: Number(field('chartMinutes').value),
    paceFactor: Number(field('paceFactor').value),
    cadenceDouble: field('cadenceDouble').checked,
  };
  const err = settingsError(next);
  if (err) {
    el.formError.textContent = err;
    return;
  }
  const zonesChanged = String(zoneStarts(next)) !== String(zoneStarts());
  settings = next;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  buildZoneBar();
  buildZoneTimes();
  if (zonesChanged) rebuildFromStore();
  render();
  drawChart();
  el.dialog.close();
});

// Pace correction = treadmill speed / the strap's average speed over the last 30 s.
el.calibrate.addEventListener('click', () => {
  const kmh = Number(el.treadmillSpeed.value);
  if (!(kmh >= 2 && kmh <= 30)) {
    el.formError.textContent = 'Enter the treadmill speed in km/h (2 to 30).';
    return;
  }
  const now = Date.now();
  const readings = recentRsc.filter((r) => now - r.t <= 30000);
  if (readings.length < 10 || demoTimer) {
    el.formError.textContent = 'Not enough pace readings from the strap in the last 30 seconds. Run steadily for 30 seconds, then try again.';
    return;
  }
  const raw = readings.reduce((sum, r) => sum + r.speed, 0) / readings.length;
  const factor = kmh / 3.6 / raw;
  if (!(factor >= 0.5 && factor <= 1.5)) {
    el.formError.textContent = `The strap reads ${(raw * 3.6).toFixed(1)} km/h, too far from ${kmh} km/h to correct. Check the treadmill speed.`;
    return;
  }
  field('paceFactor').value = factor.toFixed(3);
  el.formError.textContent = '';
});

el.cancel.addEventListener('click', () => el.dialog.close());
el.reset.addEventListener('click', () => {
  resetSession();
  el.dialog.close();
});

// ---------- Wiring ----------

el.connect.addEventListener('click', onConnectClick);
el.demo.addEventListener('click', toggleDemo);
el.settingsBtn.addEventListener('click', openSettings);
el.fullscreen.addEventListener('click', toggleFullscreen);
el.historyBtn.addEventListener('click', () => HistoryDialog.open());
$('btn-strap').addEventListener('click', () => StrapCheck.open());

// Don't leave focus on top-bar buttons, so Space doesn't also press them.
document.querySelector('.top').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (button) button.blur();
});

window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ') {
    e.preventDefault();
    toggleRecording();
    return;
  }
  switch (e.key.toLowerCase()) {
    case 'e': finishRecording(); break;
    case 'f': toggleFullscreen(); break;
    case 'c': onConnectClick(); break;
    case 's': openSettings(); break;
    case 'd': toggleDemo(); break;
    case 'h': HistoryDialog.open(); break;
    case 'i': StrapCheck.open(); break;
    case 'r': if (window.confirm('Reset session stats?')) resetSession(); break;
    default: break;
  }
});

window.addEventListener('resize', drawChart);

buildZoneBar();
buildZoneTimes();
setStatus(bluetoothProblem() ? 'error' : 'idle', bluetoothProblem() ? 'Bluetooth unavailable' : 'Not connected');
render();
drawChart();
setInterval(() => {
  render();
  drawChart();
}, 1000);
updateRecordUi();

(async () => {
  SampleStore.requestPersistence();
  await restore();
  if (rec && rec.state === 'finished') openFinishDialog();
  if (new URLSearchParams(window.location.search).has('demo')) startDemo();
  else resumeLastDevice();
})();
