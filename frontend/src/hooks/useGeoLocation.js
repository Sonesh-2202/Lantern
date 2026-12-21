import { useCallback, useState } from "react";
import { geohashEncode } from "../../lib/index.js";
import { LOCATION_PRESETS, resolveEmergencyNumber } from "../services/deskTransport.js";

export function useGeoLocation({ coreRef, makeSession, onResetOutputs }) {
  const [locationPreset, setLocationPreset] = useState(LOCATION_PRESETS[0]);
  const [cell, setCell] = useState(() => geohashEncode(LOCATION_PRESETS[0].lat, LOCATION_PRESETS[0].lon, 5));
  const [geoStatus, setGeoStatus] = useState("");

  const applyLocation = useCallback(
    (preset, statusMessage) => {
      setLocationPreset(preset);
      const nextCell = geohashEncode(preset.lat, preset.lon, 5);
      setCell(nextCell);
      setGeoStatus(statusMessage.replace("{cell}", nextCell));
      if (coreRef.current.config) {
        coreRef.current.config = {
          ...coreRef.current.config,
          region: { timeZone: preset.timeZone, emergencyNumber: preset.emergencyNumber },
        };
      }
      if (coreRef.current.household) {
        coreRef.current.household = {
          ...coreRef.current.household,
          location: {
            ...(coreRef.current.household.location || {}),
            precise: { lat: preset.lat, lon: preset.lon },
          },
        };
        onResetOutputs();
        makeSession();
      }
    },
    [coreRef, makeSession, onResetOutputs]
  );

  const handleSelectLocation = useCallback(
    (id) => {
      const preset = LOCATION_PRESETS.find((p) => p.id === id);
      if (!preset || !coreRef.current.config || !coreRef.current.household) return;
      applyLocation(preset, `Local vault moved to ${preset.name} — desks only ever see geohash {cell}.`);
    },
    [applyLocation, coreRef]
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
        const emergencyNumber = resolveEmergencyNumber(lat, lon, coreRef.current.regions);
        applyLocation(
          {
            id: "gps",
            shortName: "My GPS",
            name: `Your area (${nextCell})`,
            lat,
            lon,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
            emergencyNumber,
          },
          "GPS locked locally. Only coarsened cell {cell} (~5 km) can ever leave this device."
        );
      },
      () => {
        setGeoStatus("Location permission declined. Staying on the selected city preset.");
      },
      { timeout: 8000, maximumAge: 60000 }
    );
  }, [applyLocation, coreRef]);

  return { locationPreset, cell, geoStatus, handleSelectLocation, handleUseMyLocation };
}
