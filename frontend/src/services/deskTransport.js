import { bboxContains, DRILL_SCENARIOS, parseAlertingRegister } from "../../lib/index.js";

export const BASE = new URL("../", import.meta.url).href;

export const LOCATION_PRESETS = [
  { id: "chennai", shortName: "Chennai", name: "Chennai, India", lat: 13.0827, lon: 80.2707, timeZone: "Asia/Kolkata", emergencyNumber: "112" },
  { id: "houston", shortName: "Houston", name: "Houston, USA", lat: 29.7604, lon: -95.3698, timeZone: "America/Chicago", emergencyNumber: "911" },
  { id: "cologne", shortName: "Cologne", name: "Cologne, Germany", lat: 50.9375, lon: 6.9603, timeZone: "Europe/Berlin", emergencyNumber: "112" },
];

export function compactModePill(mode, state) {
  if (mode === "byok") return "BYOK Model Active";
  if (mode === "demo_proxy" && state === "live") return "Live AI Proxy";
  if (mode === "scripted") return "Scripted Test Router";
  return "Built by rules · Zero-key ready";
}

export async function readLlmState(config) {
  try {
    const response = await fetch(new URL(config.statusPath, BASE), { cache: "no-store" });
    const body = await response.json();
    return { state: String(body.state), mode: String(body.mode), reason: String(body.reason || "") };
  } catch {
    return { state: "unreachable", mode: "deterministic", reason: "The demo model's status could not be read." };
  }
}

export async function directTransport({ desk, request }, onTelemetry) {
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

export async function loadWmoRegister() {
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

export async function loadRegionsConfig() {
  try {
    const response = await fetch(new URL("data/regions.json", BASE), { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Resolve the local emergency number from config/regions.json bounding boxes and presets.
 * Falls back to 112 (international GSM standard) when no regional match is found.
 */
export function resolveEmergencyNumber(lat, lon, regionsConfig) {
  const point = { lat, lon };
  if (regionsConfig?.capFeeds && Array.isArray(regionsConfig.presets)) {
    for (const preset of regionsConfig.presets) {
      const feedIds = new Set(preset.capFeeds || []);
      const hit = regionsConfig.capFeeds.some(
        (feed) => feedIds.has(feed.id) && (feed.bboxes || []).some((box) => bboxContains(box, point))
      );
      if (hit && preset.emergencyNumber) return preset.emergencyNumber;
    }
  }
  return "112";
}

export function downloadFile(name, type, text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function drillFromUrl() {
  const params = new URLSearchParams(location.search);
  const scenario = params.get("drill");
  return {
    scenario: scenario && DRILL_SCENARIOS.includes(scenario) ? scenario : null,
    start: params.get("start") === "1",
  };
}

export function getInitialTheme() {
  try {
    const saved = localStorage.getItem("lantern-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
