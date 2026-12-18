# G Meter

Turns a phone into a car G-meter. It is an installable, offline PWA with no backend. Everything stays on the phone.

- **Friction circle (g-g diagram).** Rings at 0.25, 0.5, 0.75 and 1 g, a live dot with a 3 s fading trail, and the session's **grip envelope**: the furthest you have been in every direction.
- **Large numbers** for lateral and longitudinal g, plus session peaks for left, right, braking and acceleration.
- **Vertical strip** with a bump counter (hits over 0.5 g, and hits per km).
- **Mount check.** Lateral g is compared with GPS speed × gyro yaw rate, and the app warns you if the holder looks loose.
- **Drive summary.** Shows peak g in each direction, a map of the route, speed, smoothness, best timers, bumps, time above 0.3 g, and a CSV export.

There are three pages. Swipe between them or use the **G / Path / Drive** tabs:

- **G:** the friction circle, live and peak g, and the bump strip.
- **Path:** a HUD of the route you've driven, with an arrow at the car. Switch between **heading-up** (like car navigation) and **north-up**. Zoom from 150 m up to 25 km, or **Whole trip**. It's drawn from GPS alone, with no map tiles, so it works offline.
- **Drive:**
  - speed with max, average and moving time, and a compass **heading tape**
  - a **smoothness** cup that slops over on harsh moves
  - **roll and pitch** with the road's grade in %
  - **performance timers**

> ⚠️ Set it up while parked. Don't look at it while driving hard. Track days and passengers are what it's for.

## Run it

```bash
npm install
npm test          # 107 tests of the physics on synthetic signals
npm run dev       # https://<your-computer-ip>:5173 on your LAN
npm run build     # production bundle + service worker in dist/
npm run build:demo # sensor-free demo build in dist-demo/ (for sandboxed hosts)
```

**Motion sensors need HTTPS.** `npm run dev` and `npm run preview` serve over HTTPS with a self-signed certificate (`@vitejs/plugin-basic-ssl`), so a phone on the same Wi-Fi can reach the app:

1. Open `https://<computer-ip>:5173` on the phone.
2. Accept the certificate warning. On iOS: *Show Details → visit this website*.

**Live:** every push to `main` runs the tests, builds, and deploys to GitHub Pages (`.github/workflows/pages.yml`) at **https://tushperc.github.io/g-meter/**. That is HTTPS, so open it on the phone and install it from there.

Plain `http://localhost` also counts as secure, but only on the computer itself. To deploy for real, upload `dist/` to any static HTTPS host (Netlify, Cloudflare Pages, GitHub Pages and so on). Set `HTTP=1` to turn off the self-signed certificate, for example behind your own TLS tunnel.

**Note:** the service worker (needed for offline use and installing) won't register over a self-signed certificate. To test offline mode and installing, use a real HTTPS host or `HTTP=1 npm run preview` on localhost.

**Desktop preview:** open `/?demo`. A synthetic car replaces the sensors, so you can try Zero, the brake step, Start, Stop and Export without a phone.

### Install to the home screen

- **Android / Chrome:** use the *Install app* prompt, or ⋮ → *Add to Home screen*.
- **iPhone / Safari:** tap Share → *Add to Home Screen*.

After the first load, the app works with no signal. GPS still works offline, because it doesn't need data.

## Mounting

The numbers can only be as good as the mount.

- **Use a rigid holder.** A screw-clamp dash or windscreen mount, or a cup-holder mount, is best. Spring-loaded vent clips are the usual cause of the "mount looks loose" warning. They wobble and the vent vanes flex.
- **Any orientation works**: portrait, landscape, tilted or flat. Calibration measures the angle. The phone just has to stay put after you tap Zero.
- **Keep it off soft surfaces.** A phone on a seat or in a door pocket rocks on its own and reports nonsense.
- **If the phone moves, re-zero.** That includes taking it out of the holder, bumping it, or rotating it between portrait and landscape.

## Calibration

Tap **Zero** to start. There are two steps.

**1. Zero (3 s, parked).**
- Park on level ground. The engine can be idling, and that vibration is fine. Keep your hands off the phone.
- The app records 3 s of `accelerationIncludingGravity`. The average is the gravity vector in the phone's frame, which gives both "up" and the mount tilt.
- If there's too much movement, it asks you to try again. A slope during Zero turns into a permanent offset in the accel/brake reading (a 3° slope is about 0.05 g), so level ground matters.

**2. Drive straight and brake (one stop).**
- Drive in a straight line on a level road, then brake firmly to a stop, about 0.3 g like an ordinary stop at traffic lights.
- The app averages the horizontal acceleration while the car is slowing down. That gives the backward direction, and forward is the opposite.
- If GPS clearly shows that speed went *up* instead (you accelerated), it flips the result.
- The bar fills as you brake. The step finishes on its own once the stop is over.
- **Skip (dash mount)** keeps the default forward axis. For a phone standing upright with its screen facing you, the default is "out of the back of the phone". For a phone lying flat, it is "towards the top of the phone". Use Skip if your mount matches one of those.

**Check:** in a left turn, the dot should move left. If it moves right, tap **Flip L/R** on the "Ready" sheet (see the next section for why this can happen).

Calibration is saved on the phone (in `localStorage`) and reused until you tap Zero again.

## iOS permission

Since iOS 13, Safari only sends motion data after the user taps **Allow**, and only when the request comes from a tap.

- The first tap on **Zero** or **Start** asks for **Motion & Orientation Access**. Tap **Allow**.
- **Allow Location** too. It's used for speed, distance, bumps per km and the mount check. Without it, everything else still works.

**If you tapped "Don't Allow":** iOS remembers that for the site until Safari is restarted.
1. Fully close Safari, or remove the app from the app switcher if you installed it.
2. Reopen the app and tap Zero again.

**If the prompt never appears:** check *Settings → Safari → Advanced → Website Data*, or for older iOS *Settings → Safari → Motion & Orientation Access*. Also make sure the page is on **https://**. iOS doesn't show the prompt at all over plain http.

**Screen sleep:** the app holds a Screen Wake Lock while running (iOS 16.4+, Chrome 84+). On older iOS, set Auto-Lock to Never while driving.

**Android / Chrome** needs no prompt for motion. It only asks for location.

### Why "Flip L/R" exists

Some browsers report `accelerationIncludingGravity` with the opposite sign to the W3C spec. At rest it reads gravity as "down" instead of "up". Flipping every axis keeps braking and acceleration correct, but it mirrors left and right.

During Zero, the app compares the reading with `DeviceOrientationEvent` beta and gamma, which are worked out independently. That catches the flip automatically.

The button is there for browsers that don't provide orientation data. The gyro-based mount check can't catch this case, because the mirror affects the gyro yaw the same way. The unit tests cover this case, including what happens without the manual flip.

## How it works

All the physics lives in `src/lib/`. It is pure TypeScript, with no DOM, and is tested with synthetic signals in `src/lib/__tests__/`.

| Module | What it does |
|---|---|
| `frame.ts` | Builds the car frame from gravity and a forward hint, and rotates each sample into longitudinal, lateral and vertical g. It also computes yaw rate from the gyro, the "up" direction from orientation, and detects the sign convention. |
| `calibration.ts` | Zero: checks the phone is still and averages gravity. Forward: finds the axis from the braking samples, with a GPS-speed sanity check. |
| `filter.ts` | 5 Hz second-order Butterworth low-pass filter (bilinear transform), plus a robust sample-rate estimate. The filter is redesigned automatically if the sensor runs at 60 Hz rather than 100 Hz. |
| `peaks.ts` | Session peaks for left, right, braking and acceleration, worked out from the **filtered** signal. That way a pothole doesn't register as a 1.5 g corner. |
| `bumps.ts` | Hit detector on the **raw** vertical channel. Threshold is 0.5 g, it re-arms at 0.3 g, with a 350 ms refractory period, so one pothole and its suspension ring-down count once. |
| `mount.ts` | Mount check: compares measured lateral g with `speed × yaw / g`, using the residual RMS (around its mean, so road camber is ignored) and the correlation. |
| `heading.ts` | Combines gyro yaw (smooth, but drifts) with GPS course (accurate, but once a second and lagging). |
| `track.ts` | Projects GPS fixes to local metres, simplifies the route (Douglas–Peucker), and computes the heading-up and north-up projections. |
| `attitude.ts` | Roll and pitch from the gyro and accelerometer, with the motion GPS can explain removed first. |
| `smoothness.ts` | Jerk-based smoothness score and spill counter. |
| `timers.ts` | Launch and stop timers, using speed combined from GPS and the accelerometer. |
| `logstore.ts` | Compact column-by-column drive log and CSV export. |
| `pipeline.ts` | Ties it together at the sensor rate: display values, trail, envelope data, the bump strip, a 25 Hz CSV log and the summary. |

### Drive and Path page details

- **Heading:** GPS course, corrected once a second while moving faster than 11 km/h. The gyro turns the arrow smoothly in between, so it follows a bend without waiting for the next fix.
- **Path:** GPS fixes are projected onto a flat local map in metres, with one point every 4 m or more. On long drives, older parts of the route are simplified (Douglas–Peucker) to keep it under 12,000 points. The last 400 points are always kept at full detail.
- **Roll and pitch:** a complementary filter combining the gyro (fast) with the accelerometer (slow, but no drift).
  - *Roll:* the accelerometer is corrected continuously, after removing the cornering force (speed × yaw rate).
  - *Pitch:* braking and hills look identical to an accelerometer, and GPS speed lags by up to a second. So pitch is corrected only once per GPS fix. The app compares the *average* accelerometer reading over the fix interval with GPS's change in speed over the same interval, and only when the acceleration was steady across two intervals in a row. Launches and stops therefore don't show up as hills.
  - Both angles are relative to how the car sat when you tapped Zero, so zero on level ground.
- **Smoothness:** passengers notice *changes* in acceleration (jerk) more than the acceleration itself. Score = 100 × e^(−RMS jerk / 0.25 g/s), over the last ~10 s ("now") and the whole trip. Time spent stopped isn't scored. A **spill** is counted whenever combined g goes over 0.35 g.
- **Timers:**
  - **Launches:** come to a stop for 1 s to arm the launch timers. Timing starts at the first sensor sample above 0.08 g, and you get 0–60 km/h, 0–100 km/h, and 402 m with its trap speed.
  - **Speed:** GPS speed (about once a second) is combined with accelerometer integration at the sensor rate, with the hill's grade taken out first. Expect about ±0.2–0.3 s.
  - **Stops:** any braking from above 30 km/h is measured: start speed, distance and peak g. A full stop that starts between 100 and 115 km/h is scaled to a 100–0 distance (distance ∝ v²).
- **Long drives:** the 25 Hz log is stored as compact typed arrays, about 13 MB for 3 hours. Pages you aren't looking at stop redrawing, and the Path and Drive pages redraw at 30 fps. Keep the phone on a charger.

**Sign conventions:** longitudinal is **+ when accelerating**. Lateral is **+ when the car accelerates to the left** (a left turn). These are the car's accelerations, not the force you feel. On the circle, up means accelerating and left means turning left.

**Mount check details:** it only runs above 18 km/h, over a 10 s window. The banner appears after 2 "loose" verdicts out of the last 3 checks.
- In tests, a solid mount shows 0.003 g of residual.
- A holder rocking ±6° still passes. ±10° at 1.3 Hz is flagged.

**CSV columns:** `t_s, lateral_g, longitudinal_g, vertical_peak_g, speed_kmh, latitude, longitude, bump, heading_deg, roll_deg, pitch_deg, smooth_score`. Rows are at 25 Hz. `vertical_peak_g` is the largest raw vertical value since the previous row.

## Accessibility

- All text meets WCAG AA. The smallest text (labels) is 5.5:1 or better, and the big numbers and controls are 7:1 or better.
- Every control is at least 56 px tall.
- Focus outlines are visible.
- With `prefers-reduced-motion`, there are no transitions, the circle redraws at 10 Hz instead of 60, the trail stops fading, and the bump strip updates at 4 Hz.
- The friction circle has a text label describing the current reading.
