import React, { useCallback, useEffect, useRef, useState } from "react";
import { createSession, describeMode, drillSituation, DRILL_SCENARIOS, templateText } from "../lib/index.js";
import { approvals, session, setPlanListener, setSession } from "../hub-session.js";
import { BrandMark, Badge } from "./components/Badge.jsx";
import { LandingSection } from "./components/LandingSection.jsx";
import { HubSection } from "./components/HubSection.jsx";
import { LedgerSection } from "./components/LedgerSection.jsx";
import { SUPPORTED_UI_LANGS, getUiText, isLangReviewed } from "./i18n/index.js";
import { useLenisMotion } from "./hooks/useLenisMotion.js";
import { useGeoLocation } from "./hooks/useGeoLocation.js";
import {
  BASE,
  LOCATION_PRESETS,
  compactModePill,
  directTransport,
  downloadFile,
  drillFromUrl,
  getInitialTheme,
  loadRegionsConfig,
  loadWmoRegister,
  readLlmState,
} from "./services/deskTransport.js";

export default function App() {
  const rootRef = useRef(null);
  const coreRef = useRef({ config: null, llm: null, engine: null, household: null, drill: null, register: [], regions: null });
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
  const [householdSetup, setHouseholdSetup] = useState({ people: 2, mobility: "limited", power: true, fridge: false, pets: 0 });
  const [deskTelemetry, setDeskTelemetry] = useState({});
  const [rawDesks, setRawDesks] = useState({});
  const [attackResults, setAttackResults] = useState([]);

  const { navigateTo } = useLenisMotion();
  const t = useCallback((key) => getUiText(lang, key), [lang]);

  const recordTelemetry = useCallback((deskType, tel, body) => {
    setDeskTelemetry((prev) => ({ ...prev, [deskType]: tel }));
    if (body) setRawDesks((prev) => ({ ...prev, [deskType]: body }));
  }, []);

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
    const parts = shown.label.split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
    setModeInfo({
      mode: shown.mode,
      label: [...new Set(parts)].join(" "),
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

  const wireEngineConsent = useCallback(
    (engine) => {
      engine.onConsent = (info) => {
        const res = session().gate.onConsent(info);
        syncUi();
        return res;
      };
    },
    [syncUi]
  );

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
      wireEngineConsent(c.engine);
    }
    syncUi();
    return next;
  }, [askVisitor, currentMode, recordTelemetry, syncUi, wireEngineConsent]);

  const resetOutputs = useCallback(() => {
    setRawDesks({});
    setDeskTelemetry({});
    setPlanText("");
    coreRef.current.drill = null;
    setDrill("");
  }, []);

  const { locationPreset, cell, geoStatus, handleSelectLocation, handleUseMyLocation } = useGeoLocation({
    coreRef,
    makeSession,
    onResetOutputs: resetOutputs,
  });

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
      if (snap.plan) setPlanText(templateText(snap.plan));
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
      coreRef.current.household = {
        ...prev,
        people: peopleArr,
        pets: pets > 0 ? [{ kind: "dog", count: pets }] : [],
        preferredLanguage: lang,
        medicalNeeds: fridge ? { refrigeratedMedication: true } : undefined,
      };
      try {
        makeSession();
      } catch (error) {
        coreRef.current.household = prev;
        setPlanError(error.message);
      }
    },
    [lang, makeSession]
  );

  const handleSimulateAttack = useCallback(
    async (attacks) => {
      const results = [];
      for (const atk of attacks) {
        const decision = await session().gate.onConsent(atk.info);
        const latest = session().gate.receipts().slice(-1)[0];
        results.push({ id: atk.id, title: atk.title, decision, reason: latest?.reason || "Auto-declined by consent gate" });
      }
      setAttackResults(results);
      syncUi();
    },
    [syncUi]
  );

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
        wireEngineConsent(booted.engine);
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

        const [register, regions, llm] = await Promise.all([loadWmoRegister(), loadRegionsConfig(), readLlmState(cfg)]);
        if (!alive) return;
        coreRef.current.register = register;
        coreRef.current.regions = regions;
        coreRef.current.llm = llm;

        const url = drillFromUrl();
        coreRef.current.drill = url.scenario;
        setDrill(url.scenario || "");

        makeSession();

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

        if (url.scenario && url.start) await runDrill(url.scenario);
        if (alive) window.setTimeout(() => alive && bootRuntimeDeferred(), 0);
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
  }, [currentMode, makeSession, planDeterministic, runDrill, syncUi, wireEngineConsent]);

  const unreviewed = !isLangReviewed(lang);
  const receipts = snapshot?.receipts || [];
  const navLink = (hash, labelKey) => (
    <a className="nav-link" href={hash} onClick={(e) => { e.preventDefault(); navigateTo(hash); }}>
      {t(labelKey)}
    </a>
  );

  return (
    <div ref={rootRef}>
      <a className="skip-link" href="#main-content">{t("nav.skip")}</a>
      <header className="site-header">
        <div className="wrap header-inner">
          <a href="#landing" className="brand" onClick={(e) => { e.preventDefault(); navigateTo("#landing"); }}>
            <BrandMark />
            <span>{t("brand.name")}</span>
          </a>
          <nav className="main-nav" aria-label="Primary navigation">
            {navLink("#landing", "nav.landing")}
            {navLink("#hub", "nav.hub")}
            {navLink("#ledger", "nav.ledger")}
            {navLink("#desks", "nav.desks")}
          </nav>
          <div className="header-controls">
            <select className="lang-select" aria-label={t("nav.lang.label")} value={lang} onChange={(e) => setLang(e.target.value)}>
              {SUPPORTED_UI_LANGS.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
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
          <p id="hub-status" className="status-pill" role="status" data-state={modeInfo.state} data-mode={modeInfo.mode} title={modeInfo.label}>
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
        <LandingSection desks={config?.desks} replayData={replayData} onStartDrill={runDrill} onNavigate={navigateTo} t={t} />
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
          onMakePlan={() => { coreRef.current.drill = null; setDrill(""); planDeterministic(situation); }}
          onRunDrill={() => {
            if (DRILL_SCENARIOS.includes(drill)) runDrill(drill);
            else { coreRef.current.drill = null; setPlanText(""); setPlanError(""); makeSession(); }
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
            <span>{t("sources.osm")} <a href="https://www.openstreetmap.org/copyright">openstreetmap.org/copyright</a></span>
            <span>{t("sources.license")}</span>
            <span>{t("sources.limits")}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "start", gap: "12px" }}>
            <a className="btn btn-secondary" href="https://github.com/Sonesh-2202/Lantern">{t("sources.github")}</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
