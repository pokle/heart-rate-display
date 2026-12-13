'use strict';

// Heart rate variability from beat-to-beat (RR) intervals, in ms.
//
// RMSSD: root mean square of successive differences. The usual short-term
//   HRV number. It falls to a few ms during hard running.
// DFA alpha1: detrended fluctuation analysis over box sizes of 4 to 16
//   beats. During exercise it falls as intensity rises: about 0.75 at the
//   aerobic threshold and about 0.5 at the anaerobic threshold.

const Hrv = (() => {
  const MIN_RR = 300;    // 200 bpm
  const MAX_RR = 2000;   // 30 bpm
  const MAX_JUMP = 0.2;  // a beat more than 20% from its neighbours' median is an artifact

  function median(xs) {
    const s = xs.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Mark each beat as good or an artifact (missed or extra beat, noise).
  function goodBeats(rr) {
    return rr.map((x, i) => {
      if (!(x >= MIN_RR && x <= MAX_RR)) return false;
      const around = rr.slice(Math.max(0, i - 5), i).concat(rr.slice(i + 1, i + 6))
        .filter((v) => v >= MIN_RR && v <= MAX_RR);
      if (around.length < 2) return true;
      const m = median(around);
      return Math.abs(x - m) <= MAX_JUMP * m;
    });
  }

  // Returns { value, beats, artifacts } or null when there are too few beats.
  function rmssd(rr, minBeats = 20) {
    const good = goodBeats(rr);
    let sum = 0;
    let n = 0;
    for (let i = 1; i < rr.length; i++) {
      if (good[i] && good[i - 1]) {
        const d = rr[i] - rr[i - 1];
        sum += d * d;
        n += 1;
      }
    }
    const artifacts = good.filter((g) => !g).length;
    if (n + 1 < minBeats) return null;
    return { value: Math.sqrt(sum / n), beats: rr.length, artifacts };
  }

  // Least-squares slope of y against x.
  function slope(xs, ys) {
    const n = xs.length;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    return num / den;
  }

  function dfaAlpha1Raw(x, minBox = 4, maxBox = 16) {
    const n = x.length;
    const mean = x.reduce((a, b) => a + b, 0) / n;
    const y = new Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += x[i] - mean;
      y[i] = acc;
    }
    const logN = [];
    const logF = [];
    for (let size = minBox; size <= maxBox; size++) {
      const boxes = Math.floor(n / size);
      if (boxes < 2) break;
      // Each box gets a straight-line fit; F is the RMS of what's left.
      const xm = (size - 1) / 2;
      let sxx = 0;
      for (let k = 0; k < size; k++) sxx += (k - xm) ** 2;
      let sse = 0;
      for (let b = 0; b < boxes; b++) {
        const off = b * size;
        let ym = 0;
        for (let k = 0; k < size; k++) ym += y[off + k];
        ym /= size;
        let sxy = 0;
        for (let k = 0; k < size; k++) sxy += (k - xm) * (y[off + k] - ym);
        const m = sxy / sxx;
        for (let k = 0; k < size; k++) {
          const r = y[off + k] - (ym + m * (k - xm));
          sse += r * r;
        }
      }
      logN.push(Math.log10(size));
      logF.push(Math.log10(Math.sqrt(sse / (boxes * size))));
    }
    return logN.length >= 3 ? slope(logN, logF) : null;
  }

  // Returns { value, beats, artifacts } or null when there are too few beats
  // or more than 5% artifacts.
  function dfaAlpha1(rr, minBeats = 100) {
    const good = goodBeats(rr);
    const clean = rr.filter((_, i) => good[i]);
    const artifacts = rr.length - clean.length;
    if (clean.length < minBeats || artifacts > 0.05 * rr.length) return null;
    const value = dfaAlpha1Raw(clean);
    return value === null ? null : { value, beats: rr.length, artifacts };
  }

  return { goodBeats, rmssd, dfaAlpha1, dfaAlpha1Raw };
})();

if (typeof module !== 'undefined') module.exports = Hrv;
