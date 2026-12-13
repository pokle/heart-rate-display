'use strict';

// Strap check: what the connected strap offers over standard Bluetooth.
// Reads device information and, if the strap has it, the Running Speed and
// Cadence service (pace, cadence, stride length, distance). Pace and cadence
// readings are saved in the 'rsc' store.

const StrapCheck = (() => {
  const d = { dialog: $('strap'), body: $('strap-body'), close: $('strap-close') };

  let info = null;   // { battery, device: {...}, deviceInfo, rsc, rscFeatures, rscError }
  let rsc = null;    // newest running speed & cadence reading
  let hr = { count: 0, rr: 0, lastT: null };
  let timer = null;

  function reset() {
    info = null;
    rsc = null;
    hr = { count: 0, rr: 0, lastT: null };
  }

  // 'no' when the strap doesn't have the service; 'unknown' when the browser
  // wasn't allowed to look (the strap was chosen before this check existed).
  function serviceState(err) {
    return err && err.name === 'NotFoundError' ? 'no' : 'unknown';
  }

  async function readText(svc, uuid) {
    try {
      const value = await (await svc.getCharacteristic(uuid)).readValue();
      return new TextDecoder().decode(value).replace(/\0+$/, '').trim() || null;
    } catch {
      return null;
    }
  }

  function parseRsc(dv) {
    const flags = dv.getUint8(0);
    const out = {
      speed: dv.getUint16(1, true) / 256,    // m/s
      cadence: dv.getUint8(3),               // per minute, as sent
      running: (flags & 0x04) !== 0,
    };
    let offset = 4;
    if (flags & 0x01) { out.stride = dv.getUint16(offset, true) / 100; offset += 2; }   // m
    if (flags & 0x02) { out.distance = dv.getUint32(offset, true) / 10; }              // m
    return out;
  }

  function onRsc(event) {
    rsc = { t: Date.now(), ...parseRsc(event.target.value) };
    ingestRsc(rsc);
    if (d.dialog.open) render();
  }

  async function probe(server, battery) {
    const result = { battery, device: {}, deviceInfo: 'unknown', rsc: 'unknown', rscFeatures: null, rscError: null };

    try {
      const svc = await server.getPrimaryService('device_information');
      result.deviceInfo = 'yes';
      result.device = {
        manufacturer: await readText(svc, 'manufacturer_name_string'),
        model: await readText(svc, 'model_number_string'),
        firmware: await readText(svc, 'firmware_revision_string'),
        software: await readText(svc, 'software_revision_string'),
        hardware: await readText(svc, 'hardware_revision_string'),
      };
    } catch (err) {
      result.deviceInfo = serviceState(err);
    }

    let rscService = null;
    try {
      rscService = await server.getPrimaryService('running_speed_and_cadence');
      result.rsc = 'yes';
    } catch (err) {
      result.rsc = serviceState(err);
    }
    if (rscService) {
      try {
        const f = (await (await rscService.getCharacteristic('rsc_feature')).readValue()).getUint16(0, true);
        result.rscFeatures = {
          stride: (f & 0x01) !== 0,
          distance: (f & 0x02) !== 0,
          runningStatus: (f & 0x04) !== 0,
          calibration: (f & 0x08) !== 0,
        };
      } catch { /* features are optional */ }
      try {
        const ch = await rscService.getCharacteristic('rsc_measurement');
        ch.addEventListener('characteristicvaluechanged', onRsc);
        await ch.startNotifications();
      } catch (err) {
        result.rscError = err.message;
      }
    }

    info = result;
    if (d.dialog.open) render();
    return result;
  }

  function onHeartRate(sample) {
    if (!(sample.bpm > 0)) return;
    hr.count += 1;
    if (sample.rr && sample.rr.length) hr.rr += 1;
    hr.lastT = sample.t;
  }

  // ---------- Dialog ----------

  const ago = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    return s < 2 ? 'just now' : s < 120 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
  };

  function pace(speed) {
    if (!(speed > 0.3)) return '--';
    const secPerKm = Math.round(1000 / speed);
    return `${Math.floor(secPerKm / 60)}:${String(secPerKm % 60).padStart(2, '0')} /km`;
  }

  function section(title, rows) {
    const h3 = document.createElement('h3');
    h3.textContent = title;
    const dl = document.createElement('dl');
    for (const [label, value, cls] of rows) {
      if (value === null || value === undefined || value === '') continue;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      if (cls) dd.className = cls;
      dl.append(dt, dd);
    }
    d.body.append(h3, dl);
  }

  function note(text) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = text;
    d.body.append(p);
  }

  function render() {
    d.body.replaceChildren();
    const connected = statusState === 'connected' && device && !demoTimer;

    if (!device || demoTimer) {
      note(demoTimer
        ? 'Demo mode is on, so no strap is connected.'
        : 'No strap connected. Put on the strap and press Connect.');
      return;
    }

    const dev = (info && info.device) || {};
    section('Strap', [
      ['Name', deviceName()],
      ['Connection', connected ? 'Connected' : 'Not connected right now', connected ? 'yes' : 'unknown'],
      ['Maker', dev.manufacturer],
      ['Model', dev.model],
      ['Firmware', dev.firmware || dev.software],
      ['Hardware', dev.hardware],
      ['Battery', info && info.battery !== null ? `${info.battery}%` : null],
    ]);

    let rrText = '--';
    let rrClass = null;
    if (hr.count) {
      rrText = hr.rr ? `Yes: in ${hr.rr} of ${hr.count} readings` : `None in ${hr.count} readings so far`;
      rrClass = hr.rr ? 'yes' : 'no';
    }
    section('Heart rate', [
      ['Heart rate', hr.lastT ? `Yes: last reading ${ago(hr.lastT)}` : 'Waiting for the first reading', hr.lastT ? 'yes' : 'unknown'],
      ['Beat-to-beat (RR)', rrText, rrClass],
    ]);

    if (!info) {
      note('Checking the strap…');
      return;
    }

    const offered = {
      yes: ['Yes', 'yes'],
      no: ["No: this strap doesn't send pace or cadence over Bluetooth", 'no'],
      unknown: ['Not checked: press Connect and choose the strap again to allow this check', 'unknown'],
    }[info.rsc];
    const rows = [['Offered by strap', offered[0], offered[1]]];
    if (info.rscFeatures) {
      const f = info.rscFeatures;
      const extras = [f.stride && 'stride length', f.distance && 'distance', f.runningStatus && 'walking/running status']
        .filter(Boolean);
      rows.push(['Also sends', extras.length ? extras.join(', ') : 'pace and cadence only']);
    }
    if (info.rscError) rows.push(['Problem', info.rscError, 'no']);
    if (info.rsc === 'yes') {
      if (rsc) {
        rows.push(
          ['Pace', `${pace(rsc.speed)} (${(rsc.speed * 3.6).toFixed(1)} km/h)`],
          ['Cadence', `${rsc.cadence} per min`],
          ['Stride length', rsc.stride !== undefined ? `${rsc.stride.toFixed(2)} m` : null],
          ['Distance', rsc.distance !== undefined ? `${(rsc.distance / 1000).toFixed(2)} km` : null],
          ['Status', info.rscFeatures && info.rscFeatures.runningStatus ? (rsc.running ? 'Running' : 'Walking') : null],
          ['Updated', ago(rsc.t)],
        );
      } else {
        rows.push(['Live values', 'None yet. They arrive once you start moving.', 'unknown']);
      }
    }
    section('Running pace and cadence', rows);
    if (info.rsc === 'yes') {
      note('Pace from a chest strap is an estimate and needs calibrating on a treadmill. '
        + 'If cadence looks like half your real cadence, the strap is counting one foot.');
    }
  }

  function open() {
    render();
    if (!d.dialog.open) d.dialog.showModal();
    clearInterval(timer);
    timer = setInterval(render, 1000);
  }

  d.close.addEventListener('click', () => d.dialog.close());
  d.dialog.addEventListener('close', () => clearInterval(timer));

  return { reset, probe, onHeartRate, open, parseRsc };
})();
