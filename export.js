'use strict';

// Activity export: FIT (binary, Garmin/Suunto/Strava) and TCX (XML).
//
// An activity is { segments: [{ start, end }], samples: [{ t, bpm }],
// rsc: [{ t, speed, cadence }] }, with times in Unix milliseconds.
//   segments  the stretches between pauses; samples outside them are ignored
//   rsc       optional pace readings, already corrected: speed in m/s,
//             cadence in steps per minute
// Distance is not measured by the strap, so it is worked out from speed.

const ActivityExport = (() => {
  const PACE_MAX_AGE_MS = 5000;   // a pace reading applies for up to 5 s

  // Samples inside a segment, at most one per whole second (the first).
  function samplesIn(seg, samples) {
    const out = [];
    let lastSec = -Infinity;
    for (const s of samples) {
      if (s.t < seg.start || s.t > seg.end) continue;
      const sec = Math.floor(s.t / 1000);
      if (sec <= lastSec) continue;
      lastSec = sec;
      out.push(s);
    }
    return out;
  }

  // Split samples into segments wherever there is a gap longer than gapMs,
  // so time without data (strap off, page closed) is treated as a pause.
  function segmentsFromSamples(samples, gapMs = 60000) {
    if (!samples.length) return [];
    const segs = [];
    let start = samples[0].t;
    let prev = samples[0].t;
    for (let i = 1; i < samples.length; i++) {
      const t = samples[i].t;
      if (t - prev > gapMs) {
        segs.push({ start, end: prev });
        start = t;
      }
      prev = t;
    }
    segs.push({ start, end: prev });
    return segs;
  }

  // One point per second of heart rate, with the latest pace reading and
  // the distance so far. Points are grouped by segment.
  function buildPoints(activity) {
    const rsc = (activity.rsc || []).slice().sort((a, b) => a.t - b.t);
    const hasPace = rsc.length > 0;
    let j = 0;
    let dist = 0;
    return activity.segments.map((seg) => {
      let prev = null;
      return samplesIn(seg, activity.samples).map((s) => {
        while (j < rsc.length && rsc[j].t <= s.t) j++;
        const r = j > 0 && s.t - rsc[j - 1].t <= PACE_MAX_AGE_MS ? rsc[j - 1] : null;
        if (prev && prev.speed !== null && s.t - prev.t <= PACE_MAX_AGE_MS) {
          dist += prev.speed * ((s.t - prev.t) / 1000);
        }
        const p = {
          t: s.t,
          bpm: Math.round(s.bpm),
          speed: r ? r.speed : null,
          cadence: r ? r.cadence : null,
          dist: hasPace ? dist : null,
        };
        prev = p;
        return p;
      });
    });
  }

  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

  function summarize(activity) {
    const { segments } = activity;
    const points = buildPoints(activity).flat();
    const startMs = segments[0].start;
    const endMs = segments[segments.length - 1].end;
    const timerMs = segments.reduce((sum, g) => sum + (g.end - g.start), 0);
    const hrs = points.map((p) => p.bpm);
    const speeds = points.filter((p) => p.speed !== null).map((p) => p.speed);
    const cadences = points.filter((p) => p.cadence !== null).map((p) => p.cadence);
    const distanceM = points.length && points[points.length - 1].dist !== null ? points[points.length - 1].dist : null;
    return {
      startMs,
      endMs,
      elapsedMs: endMs - startMs,
      timerMs,
      count: hrs.length,
      avg: hrs.length ? Math.round(mean(hrs)) : null,
      max: hrs.length ? Math.max(...hrs) : null,
      distanceM,
      avgSpeed: distanceM !== null && timerMs > 0 ? distanceM / (timerMs / 1000) : null,
      maxSpeed: speeds.length ? Math.max(...speeds) : null,
      avgCadence: cadences.length ? Math.round(mean(cadences)) : null,
      maxCadence: cadences.length ? Math.round(Math.max(...cadences)) : null,
    };
  }

  // ---------- FIT ----------

  const FIT_EPOCH_MS = Date.UTC(1989, 11, 31);
  const fitTime = (ms) => Math.floor((ms - FIT_EPOCH_MS) / 1000);

  // [base type id, size in bytes, invalid value]
  const T = {
    enum: [0x00, 1, 0xff],
    uint8: [0x02, 1, 0xff],
    uint16: [0x84, 2, 0xffff],
    uint32: [0x86, 4, 0xffffffff],
  };

  // FIT enum values used below
  const FILE_ACTIVITY = 4;
  const MANUFACTURER_DEVELOPMENT = 255;
  const EVENT_TIMER = 0, EVENT_SESSION = 8, EVENT_LAP = 9, EVENT_ACTIVITY = 26;
  const EVENT_TYPE_START = 0, EVENT_TYPE_STOP = 1, EVENT_TYPE_STOP_ALL = 4;
  const SPORT_RUNNING = 1, SUB_SPORT_TREADMILL = 1;
  const LAP_TRIGGER_MANUAL = 0, SESSION_TRIGGER_ACTIVITY_END = 0, ACTIVITY_MANUAL = 0;

  // Global message numbers and their field layouts: [field number, type].
  // FIT running cadence is strides per minute (one foot); apps double it.
  const MESSAGES = {
    fileId: [0, [[0, 'enum'], [1, 'uint16'], [2, 'uint16'], [4, 'uint32']]],
    event: [21, [[253, 'uint32'], [0, 'enum'], [1, 'enum']]],
    // timestamp, heart_rate, distance (cm), speed (mm/s), cadence, fractional_cadence (1/128)
    record: [20, [[253, 'uint32'], [3, 'uint8'], [5, 'uint32'], [6, 'uint16'], [4, 'uint8'], [53, 'uint8']]],
    // ..., total_distance, avg_speed, max_speed, avg_cadence, max_cadence
    lap: [19, [[254, 'uint16'], [253, 'uint32'], [0, 'enum'], [1, 'enum'], [2, 'uint32'], [7, 'uint32'],
      [8, 'uint32'], [15, 'uint8'], [16, 'uint8'], [24, 'enum'], [25, 'enum'], [39, 'enum'],
      [9, 'uint32'], [13, 'uint16'], [14, 'uint16'], [17, 'uint8'], [18, 'uint8']]],
    session: [18, [[254, 'uint16'], [253, 'uint32'], [0, 'enum'], [1, 'enum'], [2, 'uint32'], [5, 'enum'],
      [6, 'enum'], [7, 'uint32'], [8, 'uint32'], [16, 'uint8'], [17, 'uint8'], [25, 'uint16'],
      [26, 'uint16'], [28, 'enum'],
      [9, 'uint32'], [14, 'uint16'], [15, 'uint16'], [18, 'uint8'], [19, 'uint8']]],
    activity: [34, [[253, 'uint32'], [0, 'uint32'], [1, 'uint16'], [2, 'enum'], [3, 'enum'], [4, 'enum'],
      [5, 'uint32']]],
  };

  const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
    0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

  function fitCrc(bytes, start = 0, end = bytes.length) {
    let crc = 0;
    for (let i = start; i < end; i++) {
      const b = bytes[i];
      let tmp = CRC_TABLE[crc & 0xf];
      crc = ((crc >> 4) & 0x0fff) ^ tmp ^ CRC_TABLE[b & 0xf];
      tmp = CRC_TABLE[crc & 0xf];
      crc = ((crc >> 4) & 0x0fff) ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf];
    }
    return crc;
  }

  // null becomes the field's invalid value; numbers are clamped to fit.
  const val = (v, max) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.min(Math.max(Math.round(v), 0), max));
  const cm = (m) => val(m === null ? null : m * 100, 0xfffffffe);
  const mms = (s) => val(s === null ? null : s * 1000, 0xfffe);
  const strides = (spm) => val(spm === null ? null : Math.floor(spm / 2), 0xfe);
  const strideFraction = (spm) => (spm === null ? null : val(((spm / 2) % 1) * 128, 127));

  function buildFit(activity) {
    const sum = summarize(activity);
    if (!sum.count) throw new Error('No heart rate data to save.');
    const pointsBySegment = buildPoints(activity);

    const out = [];
    const u8 = (v) => out.push(v & 0xff);
    const u16 = (v) => { u8(v); u8(v >>> 8); };
    const u32 = (v) => { u16(v & 0xffff); u16(v >>> 16); };

    const locals = new Map();
    function write(name, values) {
      const [global, fields] = MESSAGES[name];
      if (!locals.has(name)) {
        const local = locals.size;
        locals.set(name, local);
        u8(0x40 | local);            // definition message header
        u8(0);                       // reserved
        u8(0);                       // little-endian
        u16(global);
        u8(fields.length);
        for (const [num, type] of fields) { u8(num); u8(T[type][1]); u8(T[type][0]); }
      }
      u8(locals.get(name));          // data message header
      fields.forEach(([, type], i) => {
        const [, size, invalid] = T[type];
        const v = values[i] === null || values[i] === undefined ? invalid : values[i];
        if (size === 1) u8(v);
        else if (size === 2) u16(v);
        else u32(v);
      });
    }

    const start = fitTime(sum.startMs);
    const end = fitTime(sum.endMs);
    const elapsed = Math.round(sum.elapsedMs);    // FIT stores seconds * 1000
    const timer = Math.round(sum.timerMs);
    const runTotals = [cm(sum.distanceM), mms(sum.avgSpeed), mms(sum.maxSpeed),
      strides(sum.avgCadence), strides(sum.maxCadence)];

    write('fileId', [FILE_ACTIVITY, MANUFACTURER_DEVELOPMENT, 1, start]);

    activity.segments.forEach((seg, i) => {
      write('event', [fitTime(seg.start), EVENT_TIMER, EVENT_TYPE_START]);
      for (const p of pointsBySegment[i]) {
        write('record', [fitTime(p.t), val(p.bpm, 254), cm(p.dist), mms(p.speed),
          strides(p.cadence), strideFraction(p.cadence)]);
      }
      write('event', [fitTime(seg.end), EVENT_TIMER, EVENT_TYPE_STOP_ALL]);
    });

    write('lap', [0, end, EVENT_LAP, EVENT_TYPE_STOP, start, elapsed, timer, sum.avg, sum.max,
      LAP_TRIGGER_MANUAL, SPORT_RUNNING, SUB_SPORT_TREADMILL, ...runTotals]);
    write('session', [0, end, EVENT_SESSION, EVENT_TYPE_STOP, start, SPORT_RUNNING, SUB_SPORT_TREADMILL,
      elapsed, timer, sum.avg, sum.max, 0, 1, SESSION_TRIGGER_ACTIVITY_END, ...runTotals]);
    const tzOffsetSec = -new Date(sum.endMs).getTimezoneOffset() * 60;
    write('activity', [end, timer, 1, ACTIVITY_MANUAL, EVENT_ACTIVITY, EVENT_TYPE_STOP, end + tzOffsetSec]);

    const file = new Uint8Array(14 + out.length + 2);
    const view = new DataView(file.buffer);
    file[0] = 14;                          // header size
    file[1] = 0x10;                        // protocol version 1.0
    view.setUint16(2, 2100, true);         // profile version 21.00
    view.setUint32(4, out.length, true);   // data size
    file.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    view.setUint16(12, fitCrc(file, 0, 12), true);
    file.set(out, 14);
    view.setUint16(14 + out.length, fitCrc(file, 0, 14 + out.length), true);
    return file;
  }

  // ---------- TCX ----------

  const isoTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

  function buildTcx(activity) {
    const sum = summarize(activity);
    if (!sum.count) throw new Error('No heart rate data to save.');

    const tracks = buildPoints(activity)
      .map((points) => {
        const xml = points.map((p) => {
          const lines = [`            <Time>${isoTime(Math.floor(p.t / 1000) * 1000)}</Time>`];
          if (p.dist !== null) lines.push(`            <DistanceMeters>${p.dist.toFixed(1)}</DistanceMeters>`);
          lines.push(`            <HeartRateBpm><Value>${p.bpm}</Value></HeartRateBpm>`);
          if (p.speed !== null) {
            lines.push(
              '            <Extensions><ns3:TPX>'
              + `<ns3:Speed>${p.speed.toFixed(3)}</ns3:Speed>`
              + (p.cadence !== null ? `<ns3:RunCadence>${Math.round(p.cadence / 2)}</ns3:RunCadence>` : '')
              + '</ns3:TPX></Extensions>',
            );
          }
          return `          <Trackpoint>\n${lines.join('\n')}\n          </Trackpoint>`;
        });
        return xml.length ? `        <Track>\n${xml.join('\n')}\n        </Track>` : null;
      })
      .filter(Boolean);

    const lapExtras = sum.distanceM === null ? '' : `
        <Extensions><ns3:LX><ns3:AvgSpeed>${sum.avgSpeed.toFixed(3)}</ns3:AvgSpeed>${
  sum.avgCadence !== null ? `<ns3:AvgRunCadence>${Math.round(sum.avgCadence / 2)}</ns3:AvgRunCadence>` : ''}${
  sum.maxCadence !== null ? `<ns3:MaxRunCadence>${Math.round(sum.maxCadence / 2)}</ns3:MaxRunCadence>` : ''}</ns3:LX></Extensions>`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
  <Activities>
    <Activity Sport="Running">
      <Id>${isoTime(sum.startMs)}</Id>
      <Lap StartTime="${isoTime(sum.startMs)}">
        <TotalTimeSeconds>${(sum.timerMs / 1000).toFixed(1)}</TotalTimeSeconds>
        <DistanceMeters>${(sum.distanceM ?? 0).toFixed(1)}</DistanceMeters>${
  sum.maxSpeed !== null ? `\n        <MaximumSpeed>${sum.maxSpeed.toFixed(3)}</MaximumSpeed>` : ''}
        <Calories>0</Calories>
        <AverageHeartRateBpm><Value>${sum.avg}</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>${sum.max}</Value></MaximumHeartRateBpm>
        <Intensity>Active</Intensity>
        <TriggerMethod>Manual</TriggerMethod>
${tracks.join('\n')}${lapExtras}
      </Lap>
      <Notes>Treadmill run recorded with Heart Rate Display</Notes>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
  }

  return { segmentsFromSamples, summarize, buildFit, buildTcx, fitCrc };
})();

if (typeof module !== 'undefined') module.exports = ActivityExport;
