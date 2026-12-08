# Guitar Timing Trainer

Play guitar along to a metronome and see, note by note, how far ahead of or behind the beat you are.
Runs entirely in the browser; audio never leaves your computer.

## Run it

Double-click `start.bat`, or:

```
python serve.py
```

then open http://localhost:8765 in Chrome or Edge. The page has to come from `localhost` (not a `file://` path)
for the browser to allow the microphone. In Chrome/Edge you can install it as an app from the address bar.

## Using it

1. **Input tab**: pick your microphone or audio interface (and its channel, if your guitar is on input 1 or 2).
2. Wear **wired headphones**, so the mic hears the guitar and not the click. On speakers, tick
   *Filter the click out of the mic*.
3. Press **Auto-sync** (top right) once per setup: hold a headphone earcup (or the speaker) against the mic for
   about 10 seconds while it plays 10 short chirps. It measures the round trip out of the computer and back in,
   and you choose whether to use the result. Sync again when you switch headphones (Bluetooth adds a lot) or input.
4. Set the tempo, press **Start** (or Space), and play after the count-in.

No guitar handy? Choose *Demo player* under *Listen to*.

## Phone app

The same app is packaged for Android (and iOS) with Capacitor: see [`mobile/README.md`](mobile/README.md) to build it
(in the cloud or locally), and [`docs/PUBLISHING.md`](docs/PUBLISHING.md) for the Google Play checklist,
Israeli advertising rules and similar apps. The privacy policy is [`privacy.html`](privacy.html).

## Features

- **Practice**: any time signature from 2 to 7, quarter/eighth/triplet/sixteenth grid, swing, open-ended or fixed-length
  takes, a speed trainer (add N bpm every N bars, up to a limit), and an adjustable target window.
- **Rhythm reading**: endless, randomly written rhythms on a one-line staff, in five levels from quarters and halves
  to sixteenths and syncopation. The line you're playing and the next line take turns on screen, a cursor moves
  through the music, and only the written notes count (playing in a rest is an extra note). Notes turn blue, green
  or orange as you play them; missed notes go grey. The music is previewed before Start; *New music* (or N) reshuffles it.
  Saved takes keep the music, so they reopen exactly. **▶ Hear it** (or H) plays the written rhythm as plucked notes
  over the click, with the cursor following, so you know how it should sound; on a finished take it plays that take's
  music. *Guide notes* (Click tab) plays the rhythm softly during reading takes, for headphone users.
  **Click anywhere in the sheet music** to hear it from that note (after a bar of count-in); click again while it
  plays to jump.
- **My own rhythm**: press **✎ Write notes** (next to Tap tempo), or choose *Play → My own rhythm*, and write the notes first in the step editor under the sheet
  (one box per sixteenth: click for a note, again for a silence, again to clear; a note lasts until the next box you set).
  Add, copy and remove bars; the sheet shows it as notation as you write. Then press Start and play it: it is scored
  like a reading take, repeats to the length you choose, or plays *once through*. It's saved with your settings and
  with every take.
- **Click**: every bar, click-gap bars (e.g. 2 on / 2 off) or count-in only to test your inner clock; beep,
  woodblock or hi-hat; volume, accent and subdivision clicks.
- **Live**: scrolling timeline with your waveform, each note's error as a bar, a beat light, a timing meter,
  timing score, streaks and running stats.
- **After a take**: a plain-language verdict, a histogram, timing across the take, and breakdowns by beat of the bar,
  by position in the beat ("late on the *and*") and with vs without the click. Listen back with the click,
  drag or zoom the timeline, download the audio (WAV) or the notes (CSV). Zoom runs from 64 bars down to 4 ms
  across the screen: use **Shift + scroll** (Ctrl + scroll and a trackpad pinch work too) over the timeline, which zooms around the
  pointer, 1.25x per wheel notch, **pinch with two fingers** on a phone (drag them to pan), − / +, or double-click (Shift + double-click zooms
  out). On a phone, one finger sideways scrolls the take and up or down scrolls the page. Zoomed in, the
  timeline draws the recording's actual waveform, down to single samples, with a millisecond scale bar.
- **Progress**: every take is saved in this browser with a score trend; reopen or delete any of them.
- **Shortcuts**: Space start/stop · ↑↓ tempo (Shift for 5) · T tap tempo · N new reading music · P listen back · ←→ scroll · +/− zoom.

## How the timing is measured

1. Clicks are scheduled ahead of time on the Web Audio clock (`js/main.js`, `pump`).
2. An AudioWorklet (`js/tap-worklet.js`) passes every input sample to the page, stamped with that same clock.
3. Onset detection (`js/dsp.js`): spectral flux on 512-sample frames with an adaptive threshold finds each attack;
   it is then refined to the exact sample on a high-passed signal, so strings still ringing from the last note
   don't pull it early. Audio dropouts are filled with silence and ignored.
4. The measured latency is subtracted and each note is matched to the nearest grid point (`js/grid.js`);
   anything further than 40% of a subdivision away counts as an extra note.
5. Auto-sync (`js/calib.js`) plays 40 ms sweeps at irregular gaps and finds each one in the recording by
   cross-correlation (phase-weighted, 250 Hz – 9 kHz), so it locks on through small headphone drivers, echoes and
   noise. Clear detections that agree within 1.5 ms are averaged; at least 6 of 10 must agree.
6. Timing score: each expected note is worth up to 1 point, falling linearly to 0 at 40 ms off; missed notes score 0.

## Testing

- `http://localhost:8765/#selftest` plays a 4-bar take with the demo player, whose true timing is known, and logs
  the detector's error to the console. Settings can be added to the URL, e.g.
  `#selftest&bars=0&style=rusher&clickMode=gap-2-2&stop=14` or `#selftest&sub=4&swing=60&bpm=80&bars=6`.
  Headless: `chrome --headless=new --autoplay-policy=no-user-gesture-required --enable-logging=stderr --v=0 <url>`.
- `test/offline.html` renders notes with an OfflineAudioContext and checks the detector without real-time audio.
- `test/calib.html` checks the auto-sync maths on synthetic recordings (known delay, filtering, echo, noise).
- `#selftest&read=1&level=5&bars=8` plays a rhythm-reading take with the demo player; `#selftest&fake=1&read=1`
  shows a finished reading take instantly (no audio), for checking the notation.
- `#selftest&loop=0.137` runs auto-sync end to end, feeding the output back in through a 137 ms delay, filters and noise.
- `test/compose.html` checks the rhythm editor's conversion to notation (fixed cases and 2000 random bars).
- `#selftest&read=2&bars=-1&pat=x---x-x-xxxx.-x-|x-------x--.x.x.` plays a written rhythm (bars separated by `|`)
  with the demo player; add `&hear=1&from=2.9` to instead hear it from bar 3, 10th sixteenth;
  `#selftest&fake=1&read=2&pat=…&zoomtest=1` checks that zooming keeps the moment under the pointer still.

On this machine: every note found, no false notes, median error about 0.02 ms against the demo player's true timing,
including swing, triplets, speed-trainer and click-gap takes.

## Files

| File | What it does |
|---|---|
| `index.html`, `css/app.css` | Page and styles (light and dark) |
| `js/main.js` | App controller: settings, takes, auto-sync, playback, results, history, UI |
| `js/rhythm.js`, `js/sheet.js` | Rhythm reading: the bar generator and the notation drawing |
| `js/compose.js` | My own rhythm: step-editor patterns to bar events |
| `js/calib.js` | Auto-sync: chirp, cross-correlation and the summary of the measurements |
| `js/engine.js` | Audio context, mic input, click sounds, demo player, recording, background-safe timer |
| `js/tap-worklet.js` | Audio-thread tap that timestamps input samples |
| `js/dsp.js` | FFT and onset detector |
| `js/grid.js` | Beat grid with tempo ramps, swing, click-gap bars |
| `js/analysis.js` | Stats, score, breakdowns and the verdict text |
| `js/lane.js`, `js/charts.js` | Timeline canvas and SVG charts |
| `js/history.js`, `js/export.js`, `js/sample.js` | Saved takes, WAV/CSV export, demo player and sample take |
| `sw.js`, `manifest.webmanifest`, `icon*` | Offline support and app install |
| `serve.py`, `start.bat` | Local server with correct file types and no caching |
