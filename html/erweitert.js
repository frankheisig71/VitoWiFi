import { bulkRead, readPoint, writePoint } from "./heizung-common.js";

const points = {
  burnerStarts:  { addr: "088A", len: 2, conv: "noconv", type: "uint16" },
  burnerTimeSec: { addr: "08A7", len: 4, conv: "noconv", type: "uint32" },
  roomTemp:      { addr: "3306", len: 1, conv: "noconv", type: "uint8" },
  frostLine:     { addr: "37A3", len: 1, conv: "noconv", type: "uint8" },
  maxFlowTemp:   { addr: "37c6", len: 1, conv: "noconv", type: "uint8" },
  minFlowTemp:   { addr: "37c5", len: 1, conv: "noconv", type: "uint8" },
  niveau:        { addr: "3304", len: 1, conv: "noconv", type: "uint8" },
  slope:         { addr: "3305", len: 1, conv: "noconv", type: "uint8" }
};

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

async function updateAll() {
  const ids = Object.keys(points);
  const data = await bulkRead(ids, points);

  data.forEach(({ id, value }) => {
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
      setValueInput("slopeInput", "setSlope", value);
    }
  });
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
    await writePoint(points[pointId], value);
    const reread = await readPoint(points[pointId]);
    if (pointId === "frostLine") {
      setValueInput(inputId, buttonId, reread, uint8ToInt8);
    } else {
      setValueInput(inputId, buttonId, reread);
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  updateAll();
  setInterval(updateAll, 300000);

  setupWrite("roomTempInput", "setRoomTemp", "roomTemp", v => v, v => v >= 15 && v <= 35);
  setupWrite("frostLineInput", "setFrostLine", "frostLine", int8ToUint8, v => v >= -9 && v <= 15);
  setupWrite("maxFlowTempInput", "setMaxFlowTemp", "maxFlowTemp", v => v, v => v >= 20 && v <= 85);
  setupWrite("minFlowTempInput", "setMinFlowTemp", "minFlowTemp", v => v, v => v >= 20 && v <= 85);
  setupWrite("niveauInput", "setNiveau", "niveau", v => v, v => v >= 0 && v <= 20);
  setupWrite("slopeInput", "setSlope", "slope", v => v, v => v >= 0 && v <= 20);
});
