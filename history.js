'use strict';

// History dialog: browse stored readings by day and save any time range as
// a FIT or TCX file, e.g. a run you forgot to record.

const HistoryDialog = (() => {
  const BLOCK_GAP_MS = 5 * 60 * 1000;  // a gap this long separates activities
  const PAUSE_GAP_MS = 60 * 1000;      // gaps longer than this are pauses in the file
  const PAD_MS = 10 * 60 * 1000;       // graph margin around the day's data

  const h = {
    dialog: $('history'),
    storage: $('storage-info'),
    day: $('day'),
    prev: $('day-prev'),
    next: $('day-next'),
    today: $('day-today'),
    blocks: $('blocks'),
    chart: $('history-chart'),
    start: $('range-start'),
    end: $('range-end'),
    summary: $('range-summary'),
    saved: $('range-saved'),
    error: $('range-error'),
    fit: $('range-fit'),
    tcx: $('range-tcx'),
    close: $('history-close'),
  };

  let dayStart = 0;
  let daySamples = [];
  let blocks = [];
  let view = { t0: 0, t1: 1 };   // graph time axis
  let sel = null;                // { start, end }
  let selActivity = null;        // { segments, samples } for the selection
  let selToken = 0;
  let drag = null;

  // ---------- Time helpers ----------

  const pad = (n) => String(n).padStart(2, '0');

  function startOfDay(ms) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function addDays(ms, n) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
  }

  function toDateInput(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fromDateInput(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
  }

  function toDateTimeInput(ms) {
    const d = new Date(ms);
    return `${toDateInput(ms)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function fromDateTimeInput(v) {
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : null;
  }

  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // ---------- Loading ----------

  function findBlocks(samples) {
    const out = [];
    for (const s of samples) {
      const b = out[out.length - 1];
      if (b && s.t - b.end <= BLOCK_GAP_MS) {
        b.end = s.t;
        b.sum += s.bpm;
        b.count += 1;
      } else {
        out.push({ start: s.t, end: s.t, sum: s.bpm, count: 1 });
      }
    }
    return out.filter((b) => b.end - b.start >= 60000);  // ignore blips under a minute
  }

  async function loadDay(ms) {
    dayStart = startOfDay(ms);
    h.day.value = toDateInput(dayStart);
    h.next.disabled = addDays(dayStart, 1) > Date.now();
    h.error.textContent = '';
    try {
      const all = await SampleStore.range('samples', dayStart, addDays(dayStart, 1) - 1);
      daySamples = all.filter((s) => s.bpm > 0);
    } catch (err) {
      daySamples = [];
      h.error.textContent = `Could not read stored heart rate: ${err.message}`;
    }
    blocks = findBlocks(daySamples);
    if (daySamples.length) {
      view = {
        t0: Math.max(dayStart, daySamples[0].t - PAD_MS),
        t1: Math.min(addDays(dayStart, 1), daySamples[daySamples.length - 1].t + PAD_MS),
      };
    } else {
      view = { t0: dayStart, t1: addDays(dayStart, 1) };
    }
    const lastBlock = blocks[blocks.length - 1];
    if (lastBlock) await select(lastBlock.start, lastBlock.end);
    else await select(null);
  }

  function renderBlocks() {
    h.blocks.replaceChildren();
    if (!blocks.length) {
      const span = document.createElement('span');
      span.className = 'empty';
      span.textContent = daySamples.length ? 'No activities over a minute long on this day.' : 'No heart rate data on this day.';
      h.blocks.append(span);
      return;
    }
    for (const b of blocks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const mins = Math.round((b.end - b.start) / 60000);
      btn.textContent = `${clock(b.start)}–${clock(b.end)} · ${mins} min · avg ${Math.round(b.sum / b.count)}`;
      btn.classList.toggle('selected', Boolean(sel && sel.start === b.start && sel.end === b.end));
      btn.addEventListener('click', () => select(b.start, b.end));
      h.blocks.append(btn);
    }
  }

  // ---------- Selection ----------

  async function select(start, end) {
    const token = ++selToken;
    h.saved.textContent = '';
    if (start === null || end === null || end === undefined) {
      sel = null;
      selActivity = null;
      h.start.value = '';
      h.end.value = '';
      h.summary.textContent = '';
      h.fit.disabled = h.tcx.disabled = true;
      renderBlocks();
      draw();
      return;
    }
    if (start > end) [start, end] = [end, start];
    sel = { start, end };
    h.start.value = toDateTimeInput(start);
    h.end.value = toDateTimeInput(end);
    renderBlocks();
    draw();

    let samples = [];
    try {
      samples = (await SampleStore.range('samples', start, end)).filter((s) => s.bpm > 0);
    } catch (err) {
      h.error.textContent = `Could not read stored heart rate: ${err.message}`;
    }
    let paces = [];
    try {
      paces = await SampleStore.range('rsc', start - MAX_GAP_MS, end);
    } catch { /* pace is optional */ }
    if (token !== selToken) return;
    if (!samples.length) {
      selActivity = null;
      h.summary.textContent = 'No heart rate data in this range.';
      h.fit.disabled = h.tcx.disabled = true;
      return;
    }
    selActivity = {
      segments: ActivityExport.segmentsFromSamples(samples, PAUSE_GAP_MS),
      samples,
      rsc: calibrateRsc(paces),
    };
    showSummary(h.summary, ActivityExport.summarize(selActivity));
    h.fit.disabled = h.tcx.disabled = false;
  }

  function onRangeInput() {
    const start = fromDateTimeInput(h.start.value);
    const end = fromDateTimeInput(h.end.value);
    if (start !== null && end !== null) select(start, end);
  }

  function save(format) {
    if (!selActivity) return;
    try {
      const name = saveActivity(selActivity, format);
      h.saved.textContent = `Saved ${name} to your Downloads folder.`;
      h.error.textContent = '';
    } catch (err) {
      h.error.textContent = `Could not save: ${err.message}`;
    }
  }

  // ---------- Graph ----------

  function draw() {
    const canvas = h.chart;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const ht = canvas.clientHeight;
    if (!w || !ht) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(ht * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(ht * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, ht);

    const axisH = 20;
    const plotH = ht - axisH;
    const yMin = Math.max(30, zoneStarts()[0] - 15);
    const yMax = settings.maxHr + 5;
    const y = (b) => plotH - ((Math.min(Math.max(b, yMin), yMax) - yMin) / (yMax - yMin)) * plotH;
    const x = (t) => ((t - view.t0) / (view.t1 - view.t0)) * w;

    for (let z = 1; z <= zoneCount(); z++) {
      const [lo, hi] = zoneRange(z);
      const top = y(z === zoneCount() ? yMax : hi);
      ctx.fillStyle = `${zoneInfo(z).color}40`;
      ctx.fillRect(0, top, w, y(lo) - top);
    }

    if (sel) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x(sel.start), 0, Math.max(2, x(sel.end) - x(sel.start)), plotH);
    }

    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let prevT = null;
    for (const s of daySamples) {
      const px = x(s.t);
      const py = y(s.bpm);
      if (prevT === null || s.t - prevT > MAX_GAP_MS) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      prevT = s.t;
    }
    ctx.stroke();

    // Time axis
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'bottom';
    const span = view.t1 - view.t0;
    const steps = [5, 10, 15, 30, 60, 120, 180, 360].map((m) => m * 60000);
    const step = steps.find((s) => span / s <= 8) || steps[steps.length - 1];
    for (let t = Math.ceil(view.t0 / step) * step; t <= view.t1; t += step) {
      const px = x(t);
      ctx.fillRect(px, plotH, 1, 4);
      const label = clock(t);
      const tw = ctx.measureText(label).width;
      ctx.fillText(label, Math.min(Math.max(px - tw / 2, 0), w - tw), ht);
    }
  }

  function timeAt(event) {
    const rect = h.chart.getBoundingClientRect();
    const frac = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    return Math.round(view.t0 + frac * (view.t1 - view.t0));
  }

  h.chart.addEventListener('pointerdown', (e) => {
    drag = { from: timeAt(e) };
    h.chart.setPointerCapture(e.pointerId);
  });
  h.chart.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const t = timeAt(e);
    sel = { start: Math.min(drag.from, t), end: Math.max(drag.from, t) };
    h.start.value = toDateTimeInput(sel.start);
    h.end.value = toDateTimeInput(sel.end);
    draw();
  });
  h.chart.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const t = timeAt(e);
    const from = drag.from;
    drag = null;
    if (Math.abs(t - from) < 5000) return;  // a click, not a drag
    select(from, t);
  });

  // ---------- Dialog ----------

  async function showStorage() {
    const { usage, persisted } = await SampleStore.info();
    const parts = [];
    if (usage !== null) parts.push(`${(usage / 1048576).toFixed(1)} MB stored`);
    if (persisted === true) parts.push('kept permanently');
    else if (persisted === false) parts.push('browser may clear it if the disk is nearly full');
    h.storage.textContent = parts.join(' · ');
  }

  async function open() {
    if (!h.dialog.open) h.dialog.showModal();
    showStorage();
    await loadDay(Date.now());
  }

  h.prev.addEventListener('click', () => loadDay(addDays(dayStart, -1)));
  h.next.addEventListener('click', () => loadDay(addDays(dayStart, 1)));
  h.today.addEventListener('click', () => loadDay(Date.now()));
  h.day.addEventListener('change', () => {
    const ms = fromDateInput(h.day.value);
    if (ms !== null) loadDay(ms);
  });
  h.start.addEventListener('change', onRangeInput);
  h.end.addEventListener('change', onRangeInput);
  h.fit.addEventListener('click', () => save('fit'));
  h.tcx.addEventListener('click', () => save('tcx'));
  h.close.addEventListener('click', () => h.dialog.close());
  window.addEventListener('resize', () => { if (h.dialog.open) draw(); });

  return { open };
})();
