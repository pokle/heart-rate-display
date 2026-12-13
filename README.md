# Heart Rate Display

A full-screen heart rate and zone display for treadmill runs. It reads a Bluetooth heart rate strap directly in Chrome with Web Bluetooth, so there is no app to install and no account. It was built for a Garmin HRM 600 worn with a Suunto watch, and works with any strap that uses the standard Bluetooth heart rate format.

![The display in demo mode: heart rate 159 in zone 4, pace, cadence and HRV, zone bar, graph and time in each zone](docs/screenshot.png)

There is also a native app for Mac, iPhone and iPad, in a separate repository: [heart-rate-display-apple](https://github.com/pokle/heart-rate-display-apple). It reconnects to the strap by itself and keeps recording with the screen locked.

What it does:

- Shows heart rate, zone, % of max, pace, cadence and heart rate variability (HRV) in large type you can read while running. The background colour follows your zone.
- Shows a zone bar, a graph of the last few minutes, time in each zone, average and max heart rate, and distance.
- Saves every reading in the browser, so a reload loses nothing.
- Records runs and saves them as FIT or TCX files for the Suunto app, Garmin Connect, Strava and others.
- Saves any earlier time range as a file, for a run you forgot to record.

## Run it

1. Download or clone this repository.
2. Open `index.html` in **Chrome** or **Edge**: drag it onto a browser window, or press Cmd+O (Ctrl+O on Windows) and choose it. The address starts with `file:///`. Safari and Firefox do not support Web Bluetooth.

   Bookmark the page and always open it from the same place. If you move the folder, the page can't see the data saved before.
3. Put on the strap. Wet the electrodes first.
4. Press **Connect** and choose the strap in Chrome's list.
5. Press **Full screen** (or `F`).

The first time, macOS asks to allow Bluetooth for Chrome. If you said no, turn it on in System Settings → Privacy & Security → Bluetooth.

The strap allows 3 Bluetooth connections at the same time: for example, your watch, your phone and this page.

## Zones

Open **Settings** (or press `S`). Enter your max heart rate, choose 3 or 5 zones, and enter the bpm where each zone starts. Settings are saved in the browser.

- **5 zones** is what Suunto, Garmin, Polar and Apple Watch use. To match your watch, copy the values from your Suunto heart rate zones. **Fill from max HR** starts them at 50/60/70/80/90% of max.
- **3 zones** is for polarised training: easy (below your first threshold), threshold (between the two thresholds) and hard (above the second). **Fill from max HR** starts them at 50/82/88% of max, which is only a rough guide. Use your thresholds from a lab or field test if you have them.

Each choice keeps its own zone starts, so you can switch between them without retyping. When the zones change, the zone times on screen are counted again from the stored readings.

## Your data is kept in the browser

Every reading from the strap is saved in the browser's storage (IndexedDB) as it arrives. A reload or a closed tab loses nothing. When the page opens again, it rebuilds the graph, the session stats and any recording in progress from storage.

- After a reload, the page reconnects to the strap by itself if Chrome allows it (see [Reconnecting automatically](#reconnecting-automatically)). If not, press **Connect**. Readings sent while the page was closed are not received, but your watch still has them.
- Settings (max heart rate, zones, pace correction, graph length) are also kept in the browser and survive a reload.
- Storage belongs to the page's address. Always open the same `index.html`, or the page will not see earlier data.
- Clearing Chrome's browsing data (cookies and site data) deletes the stored readings.

## Recording an activity

1. Press **Record** (or `Space`) to start. Press it again to pause and resume.
2. Press **Finish** (or `E`) to end the activity.
3. Choose **Save FIT file** or **Save TCX file**. The file goes to your Downloads folder.

A recording only marks the start, pauses and finish. The file is built from the stored readings between those marks. A recording in progress continues after a reload.

- **FIT** is the format Garmin, Suunto and Strava use. The file is marked as a treadmill run.
- **TCX** is a simpler XML format for other tools.

Session stats (zone times, average, max) reset when you start recording and stop counting while paused.

Your watch also records the run. If you import this file into the same app, you get the activity twice.

## Saving a run you forgot to record

Press **History** (or `H`).

1. Choose the day. The page lists each stretch of readings as an activity.
2. Choose the time range in one of these ways:
   - Click an activity.
   - Drag across the graph.
   - Type the start and end times.
3. Press **Save FIT file** or **Save TCX file**.

Gaps longer than 1 minute inside the range are saved as pauses.

## Pace, cadence and distance

If the strap sends pace and cadence (the Garmin HRM 600 does), the screen shows them under the zone. The bottom row shows the session distance in km. The strap doesn't measure distance, so it is worked out from pace over time. Saved FIT and TCX files include speed, cadence and distance.

Pace from a chest strap is an estimate. Correct it to your treadmill in one of two ways. The correction is saved and used for later runs.

**From the treadmill's distance (most accurate)**

1. Record a run of at least 1 km.
2. Press **Finish**. Enter the distance the treadmill shows under **Treadmill distance** and press **Correct pace**.
3. Save the file. It uses the corrected distance and pace.

**From the treadmill's speed, while running**

1. Run steadily on the treadmill for 30 seconds.
2. Open **Settings**, enter the treadmill's speed under **Pace and cadence**, and press **Calibrate**.
3. Press **Save**.

Calibrate again if you change shoes or running form a lot, or if the treadmill's numbers look different.

Readings are stored as the strap sends them. The correction is applied when they are shown or saved, so it also corrects earlier runs.

The HRM 600 sends cadence for one foot. **Strap sends cadence for one foot** (on by default) doubles it to steps per minute.

## Heart rate variability (HRV)

The strap sends the time between heartbeats (RR intervals). The page shows two numbers from them under pace:

- **HRV**: RMSSD over the last minute, in ms. It is high at rest and falls to a few ms during hard running.
- **α1**: DFA alpha1 over the last 2 minutes. During steady running it falls as effort rises. About 0.75 is near the aerobic threshold and about 0.5 is near the anaerobic threshold. The label next to it says **aerobic** (0.75 or more), **between thresholds** or **above threshold** (below 0.5).

Both need a steady signal: α1 needs 2 minutes of beats with few missed beats. After a dropout they start again and show **measuring…**. Wet the electrodes and keep the strap tight for clean readings. The RR intervals are stored with the heart rate, so HRV comes back after a reload.

## Reconnecting automatically

Chrome can reconnect to the last strap after a reload without showing the chooser, but only with a setting turned on:

1. Open `chrome://flags/#enable-web-bluetooth-new-permissions-backend` in Chrome.
2. Set **Use the new permissions backend for Web Bluetooth** to **Enabled** and press **Relaunch**.
3. Press **Connect** and choose the strap once more.

After that, the page connects to the strap when it opens, as soon as the strap is in range. Without the setting, the page says **Press Connect to reconnect the strap**.

While the page is open, it always reconnects by itself if the strap drops out.

## Strap check

Click the strap name at the top left (or press `I`) to see what your strap sends over Bluetooth:

- Its maker, model, firmware and battery level.
- Whether heart rate and beat-to-beat (RR) intervals are arriving.
- Whether it offers running pace and cadence. If it does, the check also shows live pace, cadence, stride length and distance. These readings are saved in the browser too.

If the check says "Not checked", press **Connect** and choose the strap again. The browser only lets the page see the services it asked for when you chose the strap.

## Keys

| Key | Action |
|-----|--------|
| Space | Record / pause / resume |
| E | Finish the activity |
| H | History |
| I | Strap check |
| F | Full screen on/off |
| C | Connect / disconnect |
| S | Settings |
| D | Demo mode (simulated heart rate) |
| R | Reset session stats |

The page keeps the screen awake while it is connected. Add `?demo` to the end of the address (`…/index.html?demo`), or press `D`, to see the display without a strap.

## Files

| File | Purpose |
|------|---------|
| `index.html`, `styles.css` | Page layout and look |
| `app.js` | Display, Bluetooth connection, recording, settings |
| `storage.js` | Saves readings in the browser (IndexedDB) |
| `export.js` | Builds FIT and TCX files |
| `hrv.js` | HRV (RMSSD and DFA alpha1) from RR intervals |
| `history.js` | History dialog: save any time range |
| `strap.js` | Strap check, pace and cadence from the strap |
