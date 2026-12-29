import { bulkRead, readPoint, writePoint } from "./heizung-common.js";

const points = {
  burnerStarts:  { addr: "088A", len: 2, conv: "noconv", type: "uint16" },
  burnerTimeSec: { addr: "08A7", len: 4, conv: "noconv", type: "uint32" },
  roomTemp:      { addr: "3306", len: 1, conv: "noconv", type: "uint8" },
  frostLine:     { addr: "37A3", len: 1, conv: "noconv", type: "uint8" },
  maxFlowTemp:   { addr: "37c6", len: 1, conv: "noconv", type: "uint8" },
  minFlowTemp:   { addr: "37c5", len: 1, conv: "noconv", type: "uint8" },
  niveau:        { addr: "3304", len: 1, conv: "noconv", type: "uint8" },
  slope:         { addr: "3305", len: 1, conv: "noconv", type: "uint8" },
  outsideTemp:   { addr: "080e", len: 2, conv: "div10", type: "uint16" },
  operationMode: { addr: "3500", len: 1, conv: "noconv", type: "uint8" }
};

const calculatedValues = {};

function uint8ToInt8(value) {
  const raw = Number(value);
  return (raw & 0x80) ? raw - 256 : raw;
}

function int8ToUint8(value) {
  return ((Number(value) + 256) & 0xff);
}

function formatDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total < 0) return "–";

  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  return `${String(days).padStart(2, "0")}d ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function setValueInput(id, buttonId, value, transform = v => v) {
  const input = document.getElementById(id);
  const button = document.getElementById(buttonId);
  if (!input || !button) return;

  button.classList.add("small-margin");

  if (value === null || value === undefined || value === "error") {
    input.value = "";
    input.disabled = true;
  } else {
    input.value = transform(value);
    input.disabled = false;
  }
  input.dataset.origValue = input.value;
  button.disabled = true;
}
function calcViessmannVlSoll(
  tAussenGed,
  tRaumSoll,
  neigung,
  niveau = 0,
  statusM2 = 2,
  vlMin = 20,
  vlMax = 55
) {
  const values = [tAussenGed, tRaumSoll, neigung, niveau, vlMin, vlMax];

  if (!values.every(Number.isFinite)) return null;
  if (statusM2 === 0) return 0;

  const dar = tAussenGed - tRaumSoll;
  let tVl;

  if (dar >= 0) {
    tVl = tRaumSoll + niveau;
  } else {
    tVl =
      tRaumSoll +
      niveau -
      neigung * dar *
      (1.4347 + 0.021 * dar + 0.0002479 * dar * dar);
  }

  const limited = Math.max(vlMin, Math.min(vlMax, tVl));
  return Math.round(limited * 10) / 10;
}

function updateCalculatedFlowTemp() {
  const el = document.getElementById("calculatedFlowTemp");
  if (!el) return;

  const vlMin = Number(calculatedValues.minFlowTemp);
  const vlMax = Number(calculatedValues.maxFlowTemp);

  const soll = calcViessmannVlSoll(
    Number(calculatedValues.outsideTemp),
    Number(calculatedValues.roomTemp),
    Number(calculatedValues.slope) / 10,
    Number(calculatedValues.niveau),
    Number(calculatedValues.operationMode),
    vlMin,
    vlMax
  );

  el.textContent = soll === null ? "–" : `${soll.toFixed(1)} °C`;
}
async function updateAll() {
  const ids = Object.keys(points);
  const data = await bulkRead(ids, points);

  data.forEach(({ id, value }) => {
    calculatedValues[id] = value;

    if (id === "burnerTimeSec") {
      document.getElementById("burnerTimeSec").textContent = formatDuration(value);
    } else if (id === "burnerStarts") {
      document.getElementById("burnerStarts").textContent = value ?? "–";
    } else if (id === "roomTemp") {
      setValueInput("roomTempInput", "setRoomTemp", value);
    } else if (id === "frostLine") {
      setValueInput("frostLineInput", "setFrostLine", value, uint8ToInt8);
    } else if (id === "maxFlowTemp") {
      setValueInput("maxFlowTempInput", "setMaxFlowTemp", value);
    } else if (id === "minFlowTemp") {
      setValueInput("minFlowTempInput", "setMinFlowTemp", value);
    } else if (id === "niveau") {
      setValueInput("niveauInput", "setNiveau", value);
    } else if (id === "slope") {
      setValueInput("slopeInput", "setSlope", value, v => Number(v) / 10);
    }
  });
  updateCalculatedFlowTemp();
}

function setupWrite(inputId, buttonId, pointId, transformValue = v => v, validate = () => true) {
  const input = document.getElementById(inputId);
  const button = document.getElementById(buttonId);
  if (!input || !button) return;

  button.classList.add("small-margin");

  input.addEventListener("input", () => {
    const value = input.value;
    button.disabled = value === "" || value === input.dataset.origValue || !validate(value);
  });

  button.addEventListener("click", async () => {
    const value = transformValue(Number(input.value));
    if (!validate(input.value)) return;

    input.disabled = true;
    button.disabled = true;
    const point = points[pointId];
    if (point.conv === "div10") {
      const rawValue = getDiv10RawValue(value, point.len);
      if (rawValue === null) {
        alert(`Ungültiger div10-Wert: ${input.value}`);
        input.disabled = false;
        button.disabled = false;
        return;
      }
    }
    await writePoint(points[pointId], value);
    const reread = await readPoint(points[pointId]);
    calculatedValues[pointId] = reread;
    updateCalculatedFlowTemp();
    if (pointId === "frostLine") {
      setValueInput(inputId, buttonId, reread, uint8ToInt8);
    } else if (pointId === "slope") {
      setValueInput(inputId, buttonId, reread, v => Number(v) / 10);
    } else {
      setValueInput(inputId, buttonId, reread);
    }
  });
}

function getDiv10RawValue(value, byteLength) {
  const raw = Math.round(Number(value) * 10);
  const limit = byteLength === 1 ? 128 : 32768;
  if (!Number.isFinite(raw) || raw < -limit || raw > limit - 1) return null;
  return raw;
}

document.addEventListener("DOMContentLoaded", () => {
  updateAll();
  setInterval(updateAll, 300000);

  setupWrite("roomTempInput", "setRoomTemp", "roomTemp", v => v, v => v >= 15 && v <= 35);
  setupWrite("frostLineInput", "setFrostLine", "frostLine", int8ToUint8, v => v >= -9 && v <= 15);
  setupWrite("maxFlowTempInput", "setMaxFlowTemp", "maxFlowTemp", v => v, v => v >= 20 && v <= 85);
  setupWrite("minFlowTempInput", "setMinFlowTemp", "minFlowTemp", v => v, v => v >= 20 && v <= 85);
  setupWrite("niveauInput", "setNiveau", "niveau", v => v, v => v >= 0 && v <= 20);
  setupWrite("slopeInput", "setSlope", "slope", v => Math.round(v * 10), v => Number.isFinite(Number(v)) && v >= 0 && v <= 20);
  setupWrite("outsideTempInput", "setOutsideTemp", "outsideTemp", v => v, v => v >= -30 && v <= 50);
  setupWrite("operationModeInput", "setOperationMode", "operationMode", v => v, v => v >= 0 && v <= 3);
});
