# GeoSiaga — Indonesia Earthquake (BMKG), Tsunami, Volcano, Wildfire, Air Quality & Weather Monitoring PWA

<p align="center"><img src="public/logo.svg" alt="Logo GeoSiaga" width="96" height="96" /></p>
<p align="center"><em>The “Signal G” logo: an open G like a spreading warning signal, a green bar for action/evacuation direction, and a yellow dot for the alert user’s location.</em></p>

**GeoSiaga** is an Indonesian-language progressive web app (PWA) that answers one
question for your location in Indonesia: **"Am I safe here right now, and what
should I do?"** It combines **BMKG earthquake and tsunami-potential data**,
**PVMBG/MAGMA volcano activity**, **NASA FIRMS satellite wildfire hotspots**,
and **Open-Meteo weather and air quality (US AQI & PM2.5, not Indonesia's ISPU)**, with **per-region Web
Push alerts** and an emergency alarm you can install on your home screen.

<p align="center">
  <a href="https://geosiaga-app.arifrenggy.site"><img src="https://img.shields.io/badge/Live_Website-geosiaga--app.arifrenggy.site-2563eb?style=for-the-badge" alt="GeoSiaga live website" /></a>
  <img src="https://img.shields.io/badge/Version-1.2.0-10b981?style=for-the-badge" alt="Version 1.2.0" />
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge" alt="MIT License" /></a>
</p>

- 🌐 **Live site:** https://geosiaga-app.arifrenggy.site
- 💻 **Repository:** https://github.com/arifrenggy/GeoSiaga
- 🇮🇩 **Versi Bahasa Indonesia:** [README.md](README.md)

## Features

- **Earthquakes & tsunami potential (BMKG)** — latest, felt, and significant
  (M ≥ 5) earthquakes from BMKG's open feed, including tsunami potential and
  shakemaps when the feed provides them. USGS and EMSC data are shown as
  clearly labelled supplementary sources.
- **Estimated shaking intensity (MMI)** for your location, always labelled as a
  GeoSiaga estimate, not official BMKG data.
- **Volcanoes (PVMBG/MAGMA)** — activity levels for Indonesian volcanoes and
  their distance from you.
- **Wildfire hotspots (NASA FIRMS)** — satellite fire detections from the
  **last 3 days** (not only today) with confidence
  level and honest detection age, plus a per-city fire danger index (FDRS).
- **Air quality & weather (Open-Meteo)** — **US AQI** (Copernicus model;
  **not** Indonesia's ISPU, so values may differ from KLHK/BMKG ISPU),
  PM2.5, current conditions,
  forecast, rain probability/intensity, and UV index in your location's time
  zone (WIB/WITA/WIT).
- **Eco-Health score** with an explanation of its components and a 7-day trend
  stored on your device (missing days are shown as gaps, never invented).
- **Interactive map** (Leaflet/OpenStreetMap), 9:16 share cards with source and
  data timestamps, and an embeddable widget.
- **Configurable push alerts** — 8 alert types (earthquake, tsunami, heavy
  rain, wildfire, air quality, volcano, periodic report, important changes),
  quiet hours per city time zone (urgent tsunami / M ≥ 6 alerts break through),
  up to 5 favorite locations, per-device alert history, a self-test alarm, and
  subscription health indicators. Every alert explains why you received it.
- **Family preparedness** — offline emergency guide and contacts (including
  112), a go-bag checklist stored on your device, family contacts with a
  WhatsApp location-share draft you review before sending, and nearest
  facilities (hospital, fire station, police, assembly point) from
  OpenStreetMap/Overpass. If Overpass is busy or times out, the app says so
  honestly instead of showing a misleading empty list; successful results are
  cached for 12 hours.
- **Siaga Desa emergency mode (threat score)** — no permanent red panel and
  no training mode. Each nearby hazard from real data already loaded by the
  app gets a 0–100 threat score combining event strength (magnitude +
  estimated MMI at your location, volcano level, hotspot distance/age, rain
  intensity), distance, and data freshness. Score < 35 shows nothing,
  35–54 shows a small yellow "waspada" banner, and ≥ 55 shows the red
  emergency panel and one-screen emergency mode. Stale data can never
  trigger the red panel (capped at waspada, labelled as last stored data),
  and empty data is never claimed safe. Marking **Saya Aman** (I'm safe)
  for an event hides its panel and is remembered on the device; it returns
  only for a new hazard or a real escalation (score up ≥ 10 / tier up).
  **Butuh Bantuan** (need help) keeps emergency access visible. Safe/help
  status works offline first and syncs when online. The panel and status
  screen show an anonymous aggregate count of GeoSiaga users within 50 km
  (last 24 hours) who last marked safe / need help — numbers only, no
  names, coordinates, or device ids, and labelled as not an official
  census. A small **Status keselamatan** link on the home screen opens
  status, history, and counts without a permanent panel.
- **Operational reliability** — public source-health panel (BMKG, Open-Meteo,
  NASA FIRMS, PVMBG/MAGMA), watcher heartbeat monitoring, daily push-data
  backups, per-IP rate limiting, and an offline-capable PWA shell.

## Data trust principles

GeoSiaga would rather admit it doesn't know than show a wrong number:

1. Source and update time are shown on important cards.
2. Stale data is labelled stale; old cache is never presented as fresh.
3. Sample/fabricated data is never shown as live — failed sources show
   "unavailable", not an invented safe value.
4. Missing tsunami-potential data means "not yet known", not "no tsunami risk".
5. Estimates are labelled as estimates and kept distinct from official data.
6. Anti-false-alarm rules: old earthquakes are not broadcast as new alerts,
   duplicates are suppressed, per-type cooldowns apply, and impact radius
   scales with magnitude. Official BMKG revisions (new tsunami potential,
   significant magnitude increase) trigger one clearly labelled update.

## Data sources

| Provider | Data | API key |
| --- | --- | --- |
| [BMKG](https://data.bmkg.go.id) | Earthquakes, tsunami potential, shakemaps | Not required |
| [PVMBG / MAGMA](https://magma.esdm.go.id) | Volcano activity levels | Not required |
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov) | Wildfire hotspots (last 3 days) | Required: `FIRMS_MAP_KEY` (free) |
| [Open-Meteo](https://open-meteo.com) | Weather, rain, UV, air quality (US AQI) | Not required |
| [USGS](https://earthquake.usgs.gov) / [EMSC](https://www.seismicportal.eu) | Supplementary earthquake data | Not required |
| [OpenStreetMap / Overpass](https://www.openstreetmap.org) | Basemap, nearest facilities | Not required |

## Architecture

One self-contained Node.js 22 application serves the built frontend, the API,
and the alert watcher. There is no database: push subscriptions are stored as
JSON files under `data/` (a persistent volume in production), written atomically
under an in-process mutex — safe for a single server instance.

```mermaid
flowchart TD
    UI["PWA (React + Vite)<br/>dashboard, Leaflet map, charts"]
    SW["Service Worker<br/>offline precache + push"]
    API["Node server (server.mjs)<br/>API proxy + static files"]
    PUSH["Push watcher (server/push.mjs)<br/>periodic checks, anti-false-alarm,<br/>source health, daily backups"]
    DATA[("data/<br/>subscriptions, state, backups/")]
    SRC["BMKG · PVMBG/MAGMA · NASA FIRMS<br/>Open-Meteo · OpenStreetMap"]

    UI --> API
    UI --> SW
    API --> SRC
    UI -->|"direct"| SRC
    PUSH --> SRC
    PUSH --> DATA
    PUSH -->|"Web Push (VAPID)"| SW
```

## Quick start

Requires **Node.js 22** (as in the `Dockerfile`) and npm.

```bash
git clone https://github.com/arifrenggy/GeoSiaga.git
cd GeoSiaga
npm install

npm run dev        # Vite dev server (frontend)
npm run build      # production build
npm start          # Node server on http://localhost:3000
npm test           # 118 tests (Node test runner)
```

The app runs without configuration; FIRMS hotspots and push notifications stay
inactive until their keys are set. Copy `.env.example` to `.env` and fill in
`FIRMS_MAP_KEY` and VAPID keys (`npx web-push generate-vapid-keys`).

### Environment variables

All variables are optional unless a feature needs them. Never commit secrets.
See [README.md](README.md#variabel-lingkungan) for the full table; the most
important ones:

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default `3000`) |
| `FIRMS_MAP_KEY` | NASA FIRMS hotspot access (free key) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web Push identity |
| `PUSH_SIM_KEY` | Enables admin test/simulation endpoints (header `x-sim-key`); unset = disabled |
| `PUSH_CHECK_INTERVAL_MIN` | Watcher interval in minutes (default `5`) |
| `ADMIN_WEBHOOK_URL` | Optional webhook for repeated source failures/recovery |
| `OVERPASS_API_URL` | Optional single Overpass endpoint override (HTTPS) |
| `TRUST_PROXY` | Set `0` when not behind a trusted proxy (rate limiting) |

### API endpoints

All endpoints are rate-limited per IP. 🔒 requires the `x-sim-key` header.

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/hotspots` | NASA FIRMS wildfire hotspots (last 3 days) |
| GET | `/api/volcanoes` | PVMBG/MAGMA volcano activity |
| GET | `/api/facilities?lat=…&lon=…` | Nearest facilities (OpenStreetMap/Overpass, Indonesia only) |
| GET | `/api/widget?lat=…&lon=…&city=…` | Compact widget/embed data; `lat`/`lon` required (400 without them, never silently Jakarta), `city` optional (`city: null` when omitted), `aqiStandard: "US AQI"` |
| GET | `/api/badge?city=…` | Compact SVG badge |
| GET | `/api/push/public-key` | VAPID public key |
| POST | `/api/push/subscribe` / `/api/push/unsubscribe` | Manage a push subscription |
| POST | `/api/push/history` | Your device's alert history |
| POST | `/api/push/subscription-health` | Your subscription's delivery health |
| POST | `/api/push/self-test` | Test alarm to your own registered device only |
| GET | `/api/push/status` | Watcher and data-source health, subscriber count |
| POST | `/api/push/test` 🔒 / `/api/push/simulasi` 🔒 | Admin test alarm / labelled emergency simulation |
| POST | `/api/safety-status` | Sync I'm-safe / need-help status per anonymous device (idempotent) |
| GET | `/api/safety-status/summary?lat=…&lon=…&radiusKm=50&hours=24` | Anonymous aggregate safe / need-help counts (latest status per device in the window; no coordinates = national; numbers only, no personal data) |

## Push alerts

The watcher checks sources every 5 minutes by default and only sends alerts
relevant to each subscriber's locations: BMKG earthquakes M ≥ 5.0 within a
magnitude-scaled impact radius (150–800 km) and fresher than 6 hours;
tsunami-potential earthquakes to everyone; forecast rain ≥ 10 mm/h; ≥ 3
high-confidence fire hotspots within 50 km; unhealthy US AQI; volcano activity
changes; and periodic local reports. Quiet hours and per-type preferences are
always respected, except that urgent alerts (tsunami, M ≥ 6) break through
quiet hours — a type you explicitly disabled is never sent. On iPhone/iPad,
Web Push works only after adding GeoSiaga to the Home Screen.

## Privacy

No accounts. Device location is opt-in and is requested in stages: the
device's saved position, precise GPS, then an approximate network/Wi-Fi
position. Accuracy, source, and position time are shown honestly, including
when a point comes from cache. Coordinates stay on your device unless you
explicitly make them a notification/favorite location. Preferences, favorites, go-bag checklist,
family contacts, and the Eco-Health trend live in your browser's
`localStorage`. The server stores only push subscriptions (device endpoint,
browser push keys, chosen locations, preferences, and that device's alert
history). Facility lookups round coordinates to ±100 m before querying
OpenStreetMap.

## Deployment

Production runs on **Railway**, auto-deploying from the `main` branch using the
`Dockerfile` (Node 22) and `railway.json`. `/app/data` is a persistent volume;
secrets are set in the Railway dashboard. Elsewhere, the recipe is the same:
build the frontend, run `node server.mjs`, mount persistent storage for
`data/`, and set the environment variables you need.

## Contributing

Contributions are welcome, especially ones that strengthen data trust and alert
reliability. Please keep the [data trust principles](#data-trust-principles),
add tests for new logic, and make sure `npm test` and `npm run build` pass.

## Safety disclaimer

GeoSiaga is a public information aid, **not a replacement for official warnings**
from BMKG, PVMBG, BNPB/BPBD, or local authorities. Data may be delayed,
incomplete, or unavailable. Estimates shown by the app are not official data.
In an emergency call **112** and follow local authorities. If you feel strong
shaking or see tsunami signs (sudden sea withdrawal, roaring sound), move to
high ground immediately without waiting for any notification.

## License

[MIT](LICENSE) © 2026 GeoSiaga Contributors. Disaster and environmental data
remain subject to their providers' terms and attribution (BMKG, PVMBG/MAGMA,
NASA FIRMS, Open-Meteo, USGS, EMSC, OpenStreetMap).
