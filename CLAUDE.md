# Notes for working on this repo

The Chrome (Web Bluetooth) version only. The native Mac/iPhone/iPad app is a separate repo, https://github.com/pokle/heart-rate-display-apple, usually checked out next to this one as `../heart-rate-display-apple`. Keep them separate: no Swift files here.

## How it runs

- People open `index.html` as a file (`file:///…`) in Chrome or Edge. The README documents only that; don't add instructions for a local web server.
- No build step, no dependencies, no frameworks. Plain scripts loaded by `index.html`.
- Add `?demo` to the address for demo mode (simulated heart rate, RR intervals, pace and cadence). Use it to test without a strap.
- Storage belongs to the page's origin. A local server (as in `.claude/launch.json`, used only for browser previews) is a different origin from `file://`, so it sees different stored data.

## Stored data

- IndexedDB database `heart-rate-display`, stores `samples`, `demo` and `rsc` (pace), keyed by time `t`.
- localStorage: `hrd.settings.v1` (max HR, zones, pace factor, cadence, graph length) and `hrd.recording.v2` (recording in progress).
- Changing these formats breaks existing users' data; add a migration or a new key.

## Checks

There are no automated tests in this repo. Check changes in the browser with `?demo`, and look for console errors.

The maths has been checked against other implementations:

- HRV (`hrv.js`): RMSSD and DFA alpha1 (boxes 4–16, linear detrend) match Python `nolds` to 3 decimal places.
- FIT files (`export.js`) decode cleanly with Python `fitdecode`, CRC included.

## Keep in step with the native app

The native app's tests compare its FIT, TCX and HRV output byte for byte with this repo's `export.js` and `hrv.js`. If you change either, regenerate the fixture in the apple repo and update its Swift code to match:

```bash
cd ../heart-rate-display-apple/HeartRateCore/Tests && TZ=UTC node make-web-reference.js ../../../heart-rate-display > HeartRateCoreTests/Fixtures/web-reference.json
```
