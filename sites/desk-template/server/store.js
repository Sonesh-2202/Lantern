// Re-export the shared DEMO store from vendored server-kit (source: packages/server-kit/store.js).
export {
  HOLD_MS,
  REPORT_MS,
  STORAGE_UPSTASH,
  STORAGE_MEMORY,
  MEMORY_WARNING,
  createStore,
  defaultStore,
  heldPlaces,
} from "../server-kit/store.js";
