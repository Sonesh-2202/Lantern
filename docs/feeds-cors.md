# Feed CORS results

Probed on **2026-12-18 ~05:10 UTC** with `node tools/probe-cors.mjs`, from Windows,
Node 24.19 and headless Chrome 159. Re-run the tool before relying on these results:
feeds change their headers without notice.

Method:

- **Node pass:** `GET` with `Origin: http://127.0.0.1:8799`, recording the
  `Access-Control-Allow-Origin` (ACAO) response header.
- **Browser pass (ground truth):** a page served at `http://127.0.0.1:8799` runs
  `fetch(url, {mode: "cors", credentials: "omit"})` in headless Chrome. "blocked" means
  Chrome refused the read (`TypeError: Failed to fetch`).
- For index feeds (RSS/Atom), the tool also probes the first linked item, which is usually
  the CAP file itself. Item URLs can have different headers from their index.

## Results

| Source | Node status | ACAO | Browser | Plan |
|---|---|---|---|---|
| WMO Register of Alerting Authorities RSS `alertingauthority.wmo.int/rss.xml` | 200 (253 KB, 303 authorities) | none | blocked | **Server-side** (hazard-desk). Changes rarely: snapshot it at build time and refresh daily. |
| MeteoAlarm legacy Atom, UK `feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-united-kingdom` | 200 (empty feed at probe time) | none | blocked | **Server-side** |
| MeteoAlarm legacy Atom, Germany | 200 | none | blocked | **Server-side** |
| MeteoAlarm CAP item `feeds.meteoalarm.org/api/v1/warnings/feeds-germany/<uuid>` | 200 | none | blocked | **Server-side** |
| US NWS `api.weather.gov/alerts/active?area=CA` (GeoJSON with CAP fields) | 200 | `*` | ok | Browser-readable. Normalise server-side anyway for one code path and caching. |
| US NWS CAP XML for one alert (`api.weather.gov/alerts/<id>`, `Accept: application/cap+xml`) | 200 | `*` | (not in browser pass) | Browser-readable per Node headers. |
| US NWS legacy CAP Atom `alerts.weather.gov/cap/us.php?x=0` (the URL the WMO register still lists) | DNS failure (ENOTFOUND) | n/a | blocked | **Dead.** Use `api.weather.gov`. The WMO register entry is stale. |
| India NDMA SACHET `sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml` | 200, but served as `text/html` (an HTML page of links, not RSS XML) | none | blocked | **Server-side**, with an HTML link parser for the index. |
| India SACHET CAP item `.../FetchXMLFile?identifier=<n>` | 200, `text/xml`, valid CAP 1.2 | none | (not in browser pass) | **Server-side.** Note `<cap:sender>IMD-Dehradun</cap:sender>`: sender is not an OID or URN. |
| India IMD via `cap-sources.s3.amazonaws.com/in-imd-en/rss.xml` | 200 | `*` | ok | Browser-readable, but **stale**: last build 27 Sep 2026, no items. Do not rely on it. |
| Germany DWD `dwd.de/DWD/warnungen/cap-feed/en/rss.xml` | 200 | `*` | ok | Browser-readable. |
| Germany DWD CAP item | 200 | `*` | ok | Browser-readable. |
| Philippines PAGASA `publicalert.pagasa.dost.gov.ph/feeds/` | connect timeout (Node) | n/a | blocked | Unreachable from here at probe time. Server-side with timeout if used. |
| Open-Meteo forecast `api.open-meteo.com/v1/forecast` | 200 | `*` | ok | Browser-readable. |
| Open-Meteo flood `flood-api.open-meteo.com/v1/flood` (GloFAS river discharge) | 200 | `*` | ok | Browser-readable. Model output: label "model estimate, not a measurement". |
| USGS earthquakes `earthquake.usgs.gov/.../summary/all_day.geojson` | 200 | `*` | ok | Browser-readable. |
| USGS Atom `.../summary/4.5_hour.atom` (the WMO register entry) | 200 | `*` | (not in browser pass) | Browser-readable. |
| OpenStreetMap Overpass `overpass-api.de/api/interpreter` | Node fetch timed out at 25 s; `curl` with its default User-Agent got **406 Not Acceptable**; `curl` with a descriptive User-Agent got 200 and `ACAO: *` on `/api/status` | `*` | ok | Browser-readable. Server use needs a descriptive User-Agent. Use it only from `tools/` snapshot scripts (ODbL attribution), never live in the demo path. |

## Conclusions

- **Server-side normaliser is required** for the WMO register, MeteoAlarm and India
  SACHET. None of them sends ACAO.
- **Browser-readable:** NWS (`api.weather.gov`), DWD, Open-Meteo (forecast and flood),
  USGS, Overpass. The hazard-desk still goes through its own `/api/alerts` for CAP so
  that every alert gets the same parsing, `verified` flag and CDN caching.
- **The WMO register is partly stale.** It lists a dead NWS URL and a stale IMD S3 feed.
  Authority verification must handle "registered feed is dead" separately from "not
  registered".
- **CAP `sender` is not a reliable authority key.** SACHET items use a free-text sender
  (`IMD-Dehradun`). Verification should be based on the feed URL the alert was fetched
  from (its host matched against the register's `raa:capAlertFeed` entries), with the
  sender shown as written.
- **Licences to respect:** MeteoAlarm feed says CC BY 4.0-equivalent with extra
  redistribution terms; Overpass/OSM data is ODbL. Record attribution in the desk that
  republishes them.
