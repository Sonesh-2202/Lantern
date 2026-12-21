import React, { useCallback, useEffect, useRef, useState } from "react";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { createSession, describeMode, drillSituation, DRILL_SCENARIOS, geohashEncode, parseAlertingRegister } from "../lib/index.js";
import { approvals, session, setPlanListener, setSession } from "../hub-session.js";
import { BrandMark, Badge } from "./components/Badge.jsx";
import { LandingSection } from "./components/LandingSection.jsx";
import { HubSection } from "./components/HubSection.jsx";
import { LedgerSection } from "./components/LedgerSection.jsx";
import { SUPPORTED_UI_LANGS, getUiText, isLangReviewed } from "./i18n/index.js";

gsap.registerPlugin(ScrollTrigger);

const BASE = new URL("../", import.meta.url).href;

const LOCATION_PRESETS = [
  { id: "chennai", shortName: "Chennai", name: "Chennai, India", lat: 13.0827, lon: 80.2707, timeZone: "Asia/Kolkata", emergencyNumber: "112" },
  { id: "houston", shortName: "Houston", name: "Houston, USA", lat: 29.7604, lon: -95.3698, timeZone: "America/Chicago", emergencyNumber: "911" },
  { id: "cologne", shortName: "Cologne", name: "Cologne, Germany", lat: 50.9375, lon: 6.9603, timeZone: "Europe/Berlin", emergencyNumber: "112" },
];

function compactModePill(mode, state) {
  if (mode === "byok") return "BYOK Model Active";
  if (mode === "demo_proxy" && state === "live") return "Live AI Proxy";
  if (mode === "scripted") return "Scripted Test Router";
  return "Built by rules · Zero-key ready";
}

async function readLlmState(config) {
  try {
    const response = await fetch(new URL(config.statusPath, BASE), { cache: "no-store" });
    const body = await response.json();
    return { state: String(body.state), mode: String(body.mode), reason: String(body.reason || "") };
  } catch {
    return { state: "unreachable", mode: "deterministic", reason: "The demo model's status could not be read." };
  }
}

async function directTransport({ desk, request }, onTelemetry) {
  const params = new URLSearchParams();
  let path;
  if (desk.type === "hazard") {
    path = "api/alerts";
    params.set("cell", request.cell);
    if (request.drill) {
      params.set("drill", "1");
      params.set("scenario", request.drill);
    }
  } else if (desk.type === "shelter") {
    path = "api/shelters";
    params.set("op", "find");
    params.set("cell", request.cell);
    params.set("partySize", String(request.partySize));
    for (const flag of ["wheelchair", "stepFree", "medicalPower", "refrigeration"]) {
      if (request[flag]) params.set(flag, "1");
    }
    if (request.pets) params.set("pets", String(request.pets));
  } else {
    path = "api/care";
    params.set("op", "find");
    params.set("cell", request.cell);
    params.set("kinds", request.kinds.join(","));
    if (request.medicalPower) params.set("medicalPower", "1");
  }
  const started = performance.now();
  onTelemetry?.(desk.type, { status: "calling", origin: desk.origin }, null);
  try {
    const response = await fetch(`${desk.origin}/${path}?${params}`, {
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    onTelemetry?.(
      desk.type,
      { status: response.ok ? "received" : "failed", latencyMs, httpStatus: response.status, origin: desk.origin },
      response.ok ? body : null
    );
    return { ok: response.ok, body, agentCalls: 0 };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - started);
    onTelemetry?.(desk.type, { status: "failed", latencyMs, origin: desk.origin, error: error?.message }, null);
    throw error;
  }
}

async function loadWmoRegister() {
  try {
    const response = await fetch(new URL("data/wmo-register.rss.xml", BASE), { cache: "no-store" });
    if (!response.ok) return [];
    const xml = await response.text();
    const parsed = parseAlertingRegister(xml);
    return parsed.ok ? parsed.authorities : [];
  } catch {
    return [];
  }
}

function downloadFile(name, type, text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function drillFromUrl() {
  const params = new URLSearchParams(location.search);
  const scenario = params.get("drill");
  return {
    scenario: scenario && DRILL_SCENARIOS.includes(scenario) ? scenario : null,
    start: params.get("start") === "1",
  };
}

function getInitialTheme() {
  try {
    const saved = localStorage.getItem("lantern-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const rootRef = useRef(null);
  const lenisRef = useRef(null);
  const coreRef = useRef({ config: null, llm: null, engine: null, household: null, drill: null, register: [] });
  const resolversRef = useRef(new Map());
  const cardSeqRef = useRef(0);

  const [theme, setTheme] = useState(getInitialTheme);
  const [lang, setLang] = useState("en");
  const [config, setConfig] = useState(null);
  const [replayData, setReplayData] = useState(null);
  const [hubUnreachable, setHubUnreachable] = useState(false);
  const [modeInfo, setModeInfo] = useState({ mode: "deterministic", label: "Checking the demo model...", state: "unknown" });
  const [situation, setSituation] = useState("Water is rising in our street and the power is out.");
  const [drill, setDrill] = useState("");
  const [planText, setPlanText] = useState("");
  const [planError, setPlanError] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [cards, setCards] = useState([]);
  const [activity, setActivity] = useState([]);
  const [locationPreset, setLocationPreset] = useState(LOCATION_PRESETS[0]);
  const [cell, setCell] = useState(() => geohashEncode(LOCATION_PRESETS[0].lat, LOCATION_PRESETS[0].lon, 5));
  const [geoStatus, setGeoStatus] = useState("");
  const [householdSetup, setHouseholdSetup] = useState({ people: 2, mobility: "limited", power: true, fridge: false, pets: 0 });
  const [deskTelemetry, setDeskTelemetry] = useState({});
  const [rawDesks, setRawDesks] = useState({});
  const [attackResults, setAttackResults] = useState([]);

  const recordTelemetry = useCallback((deskType, tel, body) => {
    setDeskTelemetry((prev) => ({ ...prev, [deskType]: tel }));
    if (body) setRawDesks((prev) => ({ ...prev, [deskType]: body }));
  }, []);

  const t = useCallback((key) => getUiText(lang, key), [lang]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("lantern-theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Lenis smooth scroll + GSAP choreography (auto-disabled under prefers-reduced-motion)
  useEffect(() => {
    const mm = gsap.matchMedia();
    let lenis = null;
    let tickerFn = null;

    mm.add("(prefers-reduced-motion: no-preference)", () => {
      lenis = new Lenis({
        duration: 0.9,
        easing: (x) => 1 - Math.pow(1 - x, 3),
        smoothWheel: true,
        prevent: (node) =>
          Boolean(
            node instanceof Element &&
              node.closest(".ns-modal, .ns-modal-card, .ns-msgs, .ns-agents, .ns-log, .ns-dev, textarea")
          ),
      });
      lenisRef.current = lenis;
      lenis.on("scroll", ScrollTrigger.update);
      tickerFn = (time) => lenis && lenis.raf(time * 1000);
      gsap.ticker.add(tickerFn);
      gsap.ticker.lagSmoothing(0);

      gsap.from(".hero-stagger", {
        y: 12,
        opacity: 0,
        duration: 0.45,
        stagger: 0.08,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });

      return () => {
        if (tickerFn) gsap.ticker.remove(tickerFn);
        if (lenis) lenis.destroy();
        lenisRef.current = null;
      };
    });

    return () => mm.revert();
  }, []);

  const navigateTo = useCallback((hash) => {
    const el = document.querySelector(hash);
    if (!el) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(el, { offset: -72 });
    } else {
      el.scrollIntoView({ behavior: "auto" });
    }
  }, []);

  const currentMode = useCallback(() => {
    const engine = coreRef.current.engine;
    const key = engine ? String(engine.byokKey || "") : "";
    return describeMode({
      hasKey: key !== "" && key !== "demo",
      proxyState: coreRef.current.llm ? coreRef.current.llm.state : null,
      proxyReason: coreRef.current.llm ? coreRef.current.llm.reason : null,
      scripted: (!!engine && engine.mockLLM === true) || window.LANTERN_ROUTER_SCRIPTED === true,
    });
  }, []);

  const syncUi = useCallback(() => {
    const shown = currentMode();
    // Deduplicate any repeated sentence inside describeMode() when proxy reason mirrors the prefix.
    const parts = shown.label.split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
    const cleanLabel = [...new Set(parts)].join(" ");
    setModeInfo({
      mode: shown.mode,
      label: cleanLabel,
      state: coreRef.current.llm ? coreRef.current.llm.state : "unknown",
    });
    try {
      const snap = session().snapshot();
      setSnapshot(snap);
      if (Array.isArray(snap.desks)) {
        setActivity(
          snap.desks.map((d, i) => ({
            id: `${d.turn}-${d.desk}-${i}`,
            label: d.desk,
            status: d.decision || "queued",
            detail: d.reason || d.capability || "",
          }))
        );
      }
    } catch {
      /* session not yet ready */
    }
  }, [currentMode]);

  const askVisitor = useCallback((view) => {
    const id = `card-${++cardSeqRef.current}`;
    return new Promise((resolve) => {
      resolversRef.current.set(id, resolve);
      setCards((prev) => [...prev, { id, view, decision: null }]);
    });
  }, []);

  const decideCard = useCallback((id, choice) => {
    setCards((prev) => prev.map((c) => (c.id === id ? { ...c, decision: choice } : c)));
    const resolve = resolversRef.current.get(id);
    if (resolve) {
      resolversRef.current.delete(id);
      resolve(choice);
    }
  }, []);

  const makeSession = useCallback(() => {
    const shown = currentMode();
    const c = coreRef.current;
    const next = createSession({
      household: c.household,
      desks: c.config.desks,
      transport: (args) => directTransport(args, recordTelemetry),
      ask: askVisitor,
      confirm: (ask) => {
        if (approvals.runtime === true) {
          approvals.runtime = false;
          return true;
        }
        return window.confirm(ask.summary);
      },
      requestedMode: shown.mode === "byok" || shown.mode === "demo_proxy" ? shown.mode : "deterministic",
      hasKey: shown.mode === "byok",
      proxyLive: shown.mode === "demo_proxy",
      register: c.register,
      region: c.config.region,
      drill: c.drill,
    });
    if (!next.ok) {
      throw new Error(`The household profile is not valid: ${next.errors[0].path} ${next.errors[0].message}`);
    }
    setSession(next);
    if (c.engine) {
      if (c.engine.slyData && typeof c.engine.slyData === "object") {
        for (const k of Object.keys(c.engine.slyData)) delete c.engine.slyData[k];
      }
      if (Array.isArray(c.engine.history)) c.engine.history.length = 0;
      c.engine.onConsent = (info) => {
        const res = next.gate.onConsent(info);
        syncUi();
        return res;
      };
    }
    syncUi();
    return next;
  }, [askVisitor, currentMode, recordTelemetry, syncUi]);

  const planDeterministic = useCallback(
    async (text) => {
      setPlanError("");
      try {
        session().beginTurn(text);
        syncUi();
        const out = await session().firstPlan(text);
        setPlanText(out.text);
        syncUi();
      } catch (error) {
        setPlanError(error.message || "Could not build plan.");
        syncUi();
      }
    },
    [syncUi]
  );

  const runDrill = useCallback(
    async (scenario) => {
      coreRef.current.drill = scenario;
      setDrill(scenario);
      const sit = drillSituation(scenario);
      setSituation(sit);
      makeSession();
      navigateTo("#hub");
      await planDeterministic(sit);
    },
    [makeSession, navigateTo, planDeterministic]
  );

  const handleRecheck = useCallback(async () => {
    setPlanError("");
    try {
      const res = await session().recheck();
      if (!res.ran && res.reason) setPlanError(res.reason);
      const snap = session().snapshot();
      if (snap.plan) {
        const { templateText } = await import("../lib/index.js");
        setPlanText(templateText(snap.plan));
      }
      syncUi();
    } catch (error) {
      setPlanError(error.message || "Re-check failed.");
    }
  }, [syncUi]);

  const handleSavePack = useCallback(async () => {
    setPlanError("");
    try {
      const out = await session().actions.export_plan_pack();
      if (out.ok) {
        downloadFile("lantern-plan.json", "application/json", out.json);
        downloadFile("lantern-plan.html", "text/html", out.html);
      } else {
        setPlanError(out.reason);
      }
    } catch (error) {
      setPlanError(error.message || "Could not save plan.");
    }
  }, []);

  const handleApplyHousehold = useCallback(
    ({ people, mobility, power, fridge, pets }) => {
      setHouseholdSetup({ people, mobility, power, fridge, pets });
      const prev = coreRef.current.household;
      const peopleArr = Array.from({ length: people }, (_, idx) => ({
        id: `p${idx + 1}`,
        ageBand: idx === 1 ? "older_adult" : "adult",
        mobility: idx === 0 ? mobility : "full",
        needsMainsPowerForMedicalDevice: idx === 0 ? power : false,
      }));
      const nextHousehold = {
        ...prev,
        people: peopleArr,
        pets: pets > 0 ? [{ kind: "dog", count: pets }] : [],
        preferredLanguage: lang,
        medicalNeeds: fridge ? { refrigeratedMedication: true } : undefined,
      };
      coreRef.current.household = nextHousehold;
      try {
        makeSession();
      } catch (error) {
        coreRef.current.household = prev;
        setPlanError(error.message);
      }
    },
    [lang, makeSession]
  );

  const handleSelectLocation = useCallback(
    (id) => {
      const preset = LOCATION_PRESETS.find((p) => p.id === id);
      if (!preset || !coreRef.current.config || !coreRef.current.household) return;
      setLocationPreset(preset);
      const nextCell = geohashEncode(preset.lat, preset.lon, 5);
      setCell(nextCell);
      setGeoStatus(`Local vault moved to ${preset.name} — desks only ever see geohash ${nextCell}.`);
      coreRef.current.config = {
        ...coreRef.current.config,
        region: { timeZone: preset.timeZone, emergencyNumber: preset.emergencyNumber },
      };
      coreRef.current.household = {
        ...coreRef.current.household,
        location: { precise: { lat: preset.lat, lon: preset.lon } },
      };
      setRawDesks({});
      setDeskTelemetry({});
      setPlanText("");
      coreRef.current.drill = null;
      setDrill("");
      makeSession();
    },
    [makeSession]
  );

  const handleUseMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoStatus("Geolocation is not available in this browser.");
      return;
    }
    setGeoStatus("Reading GPS locally inside your browser…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const nextCell = geohashEncode(lat, lon, 5);
        setCell(nextCell);
        setLocationPreset({
          id: "gps",
          shortName: "My GPS",
          name: `Your area (${nextCell})`,
          lat,
          lon,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          emergencyNumber: "112",
        });
        setGeoStatus(`GPS locked locally. Only coarsened cell ${nextCell} (~5 km) can ever leave this device.`);
        if (coreRef.current.household) {
          coreRef.current.household = {
            ...coreRef.current.household,
            location: { precise: { lat, lon } },
          };
          setRawDesks({});
          setDeskTelemetry({});
          setPlanText("");
          coreRef.current.drill = null;
          setDrill("");
          makeSession();
        }
      },
      () => {
        setGeoStatus("Location permission declined. Staying on the selected city preset.");
      },
      { timeout: 8000, maximumAge: 60000 }
    );
  }, [makeSession]);

  const handleSimulateAttack = useCallback(
    async (attacks) => {
      const results = [];
      for (const atk of attacks) {
        const decision = await session().gate.onConsent(atk.info);
        const latest = session().gate.receipts().slice(-1)[0];
        results.push({
          id: atk.id,
          title: atk.title,
          decision,
          reason: latest?.reason || "Auto-declined by consent gate",
        });
      }
      setAttackResults(results);
      syncUi();
    },
    [syncUi]
  );

  // Boot config, recorded replay, WMO register, initial session, and deferred runtime
  useEffect(() => {
    let alive = true;
    let statusTimer = null;

    setPlanListener((text) => {
      setPlanText(text);
      syncUi();
    });

    async function bootRuntimeDeferred() {
      try {
        const { boot } = await import("../runtime/index.js");
        const booted = await boot("#agent-app", {
          originUrl: BASE.replace(/\/$/, ""),
          sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", BASE).href,
        });
        if (!alive) return;
        coreRef.current.engine = booted.engine;
        const origRunTurn = booted.engine.runTurn.bind(booted.engine);
        booted.engine.runTurn = (text, options) => {
          session().beginTurn(text);
          syncUi();
          return origRunTurn(text, options).finally(() => syncUi());
        };
        booted.engine.onConsent = (info) => session().gate.onConsent(info);
        syncUi();
      } catch (error) {
        console.error("The assistant could not start", error);
      }
    }

    async function start() {
      try {
        const cfgResp = await fetch(new URL("hub-config.json", BASE), { cache: "no-store" });
        if (!cfgResp.ok) throw new Error(`Could not load hub configuration (HTTP ${cfgResp.status}).`);
        const cfg = await cfgResp.json();
        if (!alive) return;
        coreRef.current.config = cfg;
        coreRef.current.household = cfg.sampleHousehold;
        setConfig(cfg);

        fetch(new URL("data/recorded-flood-drill.json", BASE), { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => alive && d && setReplayData(d))
          .catch(() => undefined);

        coreRef.current.register = await loadWmoRegister();
        coreRef.current.llm = await readLlmState(cfg);
        if (!alive) return;

        const url = drillFromUrl();
        coreRef.current.drill = url.scenario;
        setDrill(url.scenario || "");

        makeSession();

        // Expose the small read-mostly diagnostic surface required by leak tests.
        window.lanternHub = {
          ready: () => coreRef.current.llm !== null,
          snapshot: () => session().snapshot(),
          receipts: () => session().gate.receipts(),
          modelContext: () => session().modelContext(),
          status: () => coreRef.current.llm,
          mode: () => session().mode,
          label: () => currentMode(),
          setHousehold: (hh) => {
            const prev = coreRef.current.household;
            coreRef.current.household = hh;
            try {
              makeSession();
            } catch (error) {
              coreRef.current.household = prev;
              throw error;
            }
          },
          plan: (text) => planDeterministic(text),
        };

        // Lazy-load the vendored runtime right after initial paint so the landing bundle stays fast.
        if (url.scenario && url.start) {
          await runDrill(url.scenario);
        }
        if (alive) {
          window.setTimeout(() => alive && bootRuntimeDeferred(), 0);
        }
        statusTimer = window.setInterval(async () => {
          coreRef.current.llm = await readLlmState(cfg);
          if (alive) syncUi();
        }, cfg.statusRefreshMs || 60000);
      } catch (error) {
        if (!alive) return;
        setHubUnreachable(true);
        setPlanError(error.message || "The hub could not start.");
      }
    }

    start();

    return () => {
      alive = false;
      setPlanListener(null);
      if (statusTimer) window.clearInterval(statusTimer);
    };
  }, [currentMode, makeSession, planDeterministic, runDrill, syncUi]);

  const unreviewed = !isLangReviewed(lang);
  const receipts = snapshot?.receipts || [];

  return (
    <div ref={rootRef}>
      <a className="skip-link" href="#main-content">
        {t("nav.skip")}
      </a>

      <header className="site-header">
        <div className="wrap header-inner">
          <a
            href="#landing"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              navigateTo("#landing");
            }}
          >
            <BrandMark />
            <span>{t("brand.name")}</span>
          </a>

          <nav className="main-nav" aria-label="Primary navigation">
            <a
              className="nav-link"
              href="#landing"
              onClick={(e) => {
                e.preventDefault();
                navigateTo("#landing");
              }}
            >
              {t("nav.landing")}
            </a>
            <a
              className="nav-link"
              href="#hub"
              onClick={(e) => {
                e.preventDefault();
                navigateTo("#hub");
              }}
            >
              {t("nav.hub")}
            </a>
            <a
              className="nav-link"
              href="#ledger"
              onClick={(e) => {
                e.preventDefault();
                navigateTo("#ledger");
              }}
            >
              {t("nav.ledger")}
            </a>
            <a
              className="nav-link"
              href="#desks"
              onClick={(e) => {
                e.preventDefault();
                navigateTo("#desks");
              }}
            >
              {t("nav.desks")}
            </a>
          </nav>

          <div className="header-controls">
            <select
              className="lang-select"
              aria-label={t("nav.lang.label")}
              value={lang}
              onChange={(e) => setLang(e.target.value)}
            >
              {SUPPORTED_UI_LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn"
              aria-label={theme === "dark" ? t("nav.theme.light") : t("nav.theme.dark")}
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          </div>
        </div>
      </header>

      <div className="notice-strip">
        <div className="wrap notice-strip-inner">
          <span>{t("disclaimer.official")}</span>
          <p
            id="hub-status"
            className="status-pill"
            role="status"
            data-state={modeInfo.state}
            data-mode={modeInfo.mode}
            title={modeInfo.label}
          >
            <span className="status-dot" aria-hidden="true" />
            {compactModePill(modeInfo.mode, modeInfo.state)}
          </p>
        </div>
        {unreviewed && (
          <div className="wrap">
            <div className="unreviewed-bar" role="status">
              <Badge variant="unreviewed">{t("badge.unreviewed")}</Badge>
              <span>{t("unreviewed.banner")}</span>
            </div>
          </div>
        )}
      </div>

      <main id="main-content">
        <LandingSection
          desks={config?.desks}
          replayData={replayData}
          onStartDrill={runDrill}
          onNavigate={navigateTo}
          t={t}
        />

        <HubSection
          desks={config?.desks}
          deskTelemetry={deskTelemetry}
          rawDesks={rawDesks}
          locationPresets={LOCATION_PRESETS}
          locationPreset={locationPreset}
          onSelectLocation={handleSelectLocation}
          onUseMyLocation={handleUseMyLocation}
          geoStatus={geoStatus}
          cell={cell}
          situation={situation}
          onSituationChange={setSituation}
          drill={drill}
          onDrillChange={setDrill}
          onMakePlan={() => {
            coreRef.current.drill = null;
            setDrill("");
            planDeterministic(situation);
          }}
          onRunDrill={() => {
            if (DRILL_SCENARIOS.includes(drill)) {
              runDrill(drill);
            } else {
              coreRef.current.drill = null;
              setPlanText("");
              setPlanError("");
              makeSession();
            }
          }}
          onRecheck={handleRecheck}
          onSavePack={handleSavePack}
          onApplyHousehold={handleApplyHousehold}
          householdSetup={householdSetup}
          cards={cards}
          onDecideCard={decideCard}
          activity={activity}
          planText={planText}
          planError={planError}
          snapshot={snapshot}
          receipts={receipts}
          onSimulateAttack={handleSimulateAttack}
          attackResults={attackResults}
          hubUnreachable={hubUnreachable}
          lang={lang}
          t={t}
        />

        <LedgerSection receipts={receipts} t={t} />
      </main>

      <footer className="site-footer">
        <div className="wrap footer-grid">
          <div style={{ display: "grid", gap: "6px" }}>
            <strong style={{ color: "var(--ink)" }}>{t("sources.heading")}</strong>
            <span>
              {t("sources.osm")}{" "}
              <a href="https://www.openstreetmap.org/copyright">openstreetmap.org/copyright</a>
            </span>
            <span>{t("sources.license")}</span>
            <span>{t("sources.limits")}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "start", gap: "12px" }}>
            <a className="btn btn-secondary" href="https://github.com/Sonesh-2202/Lantern">
              {t("sources.github")}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
