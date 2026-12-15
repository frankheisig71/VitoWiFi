import { bulkRead } from "./heizung-common.js";
import { readPoint } from "./heizung-common.js";
import { writePoint } from "./heizung-common.js";


const pumpState = {
  heizPumpe: 0,
  wwPumpe: 0
};

const burnerState = {
  request: null,
  burning: null,
  error: null
};

const operationState = {
  operationMode: null,
  outsideTemp: null,
  frostLine: null,
  heatPump: null,
  wwPump: null,
  errorStatus: null
};

const points = {
  controlId:    { addr: "00f9", len: 1, conv: "noconv", type: "uint8" },
  operationMode:{ addr: "3500", len: 1, conv: "noconv", type: "uint8" },  //Arbeitsmodus 0=Aus, 1=Reduziert, 2=Normal, 3=Dauer-Normal 
  heatPump:     { addr: "3906", len: 1, conv: "noconv", type: "bool" },   //Heizkreispumpe
  wwPump:       { addr: "0845", len: 1, conv: "noconv", type: "bool" },   //Warmwasserpumpe
  mode:         { addr: "3301", len: 1, conv: "noconv", type: "uint8" },  //Betriebsart: 0=Sommer, 4=Winter, 5=Au
  errorStatus:  { addr: "7579", len: 1, conv: "noconv", type: "bool" },   //Sammel-Fehler
  boilerTemp:   { addr: "0802", len: 2, conv: "div10",  type: "uint16" }, //Kesseltemperatur - 5500
  flowTemp:     { addr: "080c", len: 2, conv: "div10",  type: "uint16" }, //Vorlauftemperatur - 3900
  hotWaterTemp: { addr: "0804", len: 2, conv: "div10",  type: "uint16" }, //Warmwassertemperatur
  burnerRequest:{ addr: "0842", len: 1, conv: "noconv", type: "bool" },   //Brenner Anforderung
  burnerBurning:{ addr: "087f", len: 1, conv: "noconv", type: "bool" },   //Brenner Rückmeldung
  burnerError:  { addr: "0883", len: 1, conv: "noconv", type: "bool" },   //Brenner Fehler
  party:        { addr: "3303", len: 1, conv: "noconv", type: "bool" },   //Party-Modus
  frostLine:    { addr: "37A3", len: 1, conv: "noconv", type: "uint8"},   //Grenze Frostschutz -9 .. 15 (in int8 convertieren!)
  outsideTemp:  { addr: "080e", len: 2, conv: "div10",  type: "uint16" }, //Außentemperatur
};
/*
Brenner: 0842 = 0, 087f = 0 - "AUS" (grau) 
         0842 = 1, 087f = 0 - "EXTERN" (gelb)
         0842 = 1, 087f = 1 - "AN" (grün)
         0883 = 1 - "FEHLER" (rot)

Betrieb:
         3500 = 0 - "AUS" (grau)
         3500 = 1, 080e > 37A3 - "NACHT" (dunkelgrün)
         3500 = 1, 080e <= 37A3 - "FROST" (blau)
         3500 = 2, 3906 = 1, 0845 = 0 -"HEIZEN" (grün)
         3500 = 2, 3906 = 0, 0845 = 1 -"WARMWASSER" (grün)
         3500 = 3 - "DAUER" (orange)
         7579 = 1 - "FEHLER" (rot)
*/
function setStatusElement(el, text, color) {
  if (!el) return;
  el.textContent = text;
  el.style.background = color;
}

function statusBit(value) {
  if (value === true || value === 1 || value === "1" || value === "true") return 1;
  return 0;
}

function updateBurnerStatus() {
  const el = document.getElementById("burner");
  if (!el) return;

  if (burnerState.error > 0) {
    setStatusElement(el, "FEHLER", "#b71c1c");
  } else if (burnerState.request > 0 && burnerState.burning > 0) {
    setStatusElement(el, "AN", "#2e7d32");
  } else if (burnerState.request > 0) {
    setStatusElement(el, "AUS(ext)", "#f9a825");
  } else {
    setStatusElement(el, "AUS", "#555");
  }
}

function updatePumpStatus() {
  const el = document.getElementById("pumpStatus");
  if (!el) return;

  if (operationState.errorStatus > 0) {
    setStatusElement(el, "FEHLER", "#b71c1c");
  } else if (operationState.operationMode === 0) {
    setStatusElement(el, "AUS", "#555");
  } else if (operationState.operationMode === 1) {
    const frostLine = Number(operationState.frostLine);
    const outsideTemp = Number(operationState.outsideTemp);
    if (Number.isFinite(frostLine) && Number.isFinite(outsideTemp) && outsideTemp <= frostLine) {
      setStatusElement(el, "FROST", "#1976d2");
    } else {
      setStatusElement(el, "NACHT", "#1b5e20");
    }
  } else if (operationState.operationMode === 2) {
    if (operationState.heatPump > 0 && operationState.wwPump === 0) {
      setStatusElement(el, "HEIZEN", "#2e7d32");
    } else if (operationState.heatPump === 0 && operationState.wwPump > 0) {
      setStatusElement(el, "WARMWASSER", "#2e7d32");
    } else {
      setStatusElement(el, "AUS", "#555");
    }
  } else if (operationState.operationMode === 3) {
    setStatusElement(el, "DAUER", "#ef6c00");
  } else {
    setStatusElement(el, "–", "#555");
  }
}

async function setElement(id, value){
  switch (id) {
    // Brennerzustand wird aus burnerRequest, burnerBurning und burnerError berechnet
    case "party": {
      const btn = document.getElementById("partyBtn");
      if (btn) {
        const active = parseInt(value) !== 0;
        btn.classList.toggle("btn-on", active);
        btn.classList.toggle("btn-off", !active);
        btn.textContent = active ? "An" : "Aus";
        btn.disabled = false;
      }
      break;
    }
    case "roomTemp": {
      const inp = document.getElementById("roomTempInput");
      const btn = document.getElementById("setRoomTemp");
      if (inp) {
        if (value !== "error") {
          inp.value = value;
          inp.disabled = false;  // Eingabe erlauben
        } else {
          inp.value = "";
          inp.disabled = true;
        }
        inp.dataset.origValue = value;
      }
      if (btn) btn.disabled = true; // Startzustand immer deaktiviert
      break;
    }
    case "errorStatus": {
      operationState.errorStatus = Number(value);
      const el = document.getElementById("errorStatus");
      if (el){
         if (value > 0) {
          el.textContent = "Fehler";
          el.style.background = "#b71c1c";
        } else if (value == 0) {
          el.textContent = "OK";
          el.style.background = "#2e7d32";
        } else {
          el.textContent = "–";
          el.style.background = "#555";
        }
      }
      updatePumpStatus();
      break;
    }
    case "heatPump": {
      pumpState.heizPumpe = Number(value);
      operationState.heatPump = Number(value);
      updatePumpStatus();
      break;
    }
    case "wwPump": {
      pumpState.wwPumpe = Number(value);
      operationState.wwPump = Number(value);
      updatePumpStatus();
      break;
    }
    case "mode": {
      const btn = document.getElementById("modeBtn");
      if (btn) {
        const mode = parseInt(value);
    
        btn.classList.remove("mode-off","mode-summer","mode-winter");
    
        if (mode === 5) {
          btn.textContent = "Aus";
          btn.classList.add("mode-off");
        } else if (mode === 0) {
          btn.textContent = "Sommer";
          btn.classList.add("mode-summer");
        } else if (mode === 4) {
          btn.textContent = "Winter";
          btn.classList.add("mode-winter");
        } else {
          btn.textContent = "Unknown";
          btn.classList.add("mode-off");
        }
    
        btn.disabled = false;
      }
      break;
    }
    case "operationMode": {
      operationState.operationMode = Number(value);
      updatePumpStatus();
      break;
    }
    case "outsideTemp": {
      operationState.outsideTemp = Number(value);
      updatePumpStatus();
      break;
    }
    case "frostLine": {
      const raw = Number(value);
      operationState.frostLine = (raw & 0x80) ? raw - 256 : raw;
      updatePumpStatus();
      break;
    }
    case "burnerRequest": {
      burnerState.request = statusBit(value);
      updateBurnerStatus();
      break;
    }
    case "burnerBurning": {
      burnerState.burning = statusBit(value);
      updateBurnerStatus();
      break;
    }
    case "burnerError": {
      burnerState.error = statusBit(value);
      updateBurnerStatus();
      break;
    }
    default: {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
      break;
    }
  }
}

async function updateAll() {
  const ids = Object.keys(points);
  console.log("updateAll:", ids);

  let data;
  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    attempts++;
    try {
      data = await bulkRead(ids, points);
      // Sicherheit: bulkRead liefert evtl. undefined oder leeres Array
      if (!data || !Array.isArray(data) || data.length === 0) {
        console.warn("bulkRead returned no data");
        continue;
      }
      const firstVal = data[0]?.value;
      console.log(`bulkRead attempt ${attempts}: first value =`, firstVal);
      // Prüfung auf 0x98 (dezimal 152)
      if (firstVal == 152) {
        // Alles gut → abbrechen
        break;
      }

      console.warn(`bulkRead attempt ${attempts} failed (first value != 152 [0x98])`);
    } catch (err) {
      console.error(`bulkRead attempt ${attempts} threw error:`, err);
    }
    // Kurze Pause zwischen Versuchen (optional)
    await new Promise(r => setTimeout(r, 200));
  }
  if (!data) {
    console.error("updateAll: No data after all attempts!");
    return;
  }
  // Werte aktualisieren
  data.forEach(r => setElement(r.id, r.value));
}

document.addEventListener("DOMContentLoaded", () => {
  const roomTinp = document.getElementById("roomTempInput");
  const roomTbtn = document.getElementById("setRoomTemp");

  document.getElementById("partyBtn").addEventListener("click", async () => {
    const btn = document.getElementById("partyBtn");
    const isOn = btn.classList.contains("btn-on");
    btn.disabled = true;
    await writePoint(points["party"], isOn ? 0 : 1);
    const value = await readPoint(points["party"]);
    setElement("party", value);
  });

  document.getElementById("modeBtn").addEventListener("click", async () => {
    const btn = document.getElementById("modeBtn");
    btn.disabled = true;
  
    const current = await readPoint(points["mode"]);
    let newMode;
  
    switch (parseInt(current)) {
      case 5: newMode = 0; break;  // Aus → Sommer
      case 0: newMode = 4; break;  // Sommer → Winter
      default: newMode = 5; break; // Winter → Aus
    }
  
    await writePoint(points["mode"], newMode);
    const value = await readPoint(points["mode"]);
    setElement("mode", value);
  });

  roomTbtn.addEventListener("click", async () => {
    const temp = parseInt(document.getElementById("roomTempInput").value);
    if (isNaN(temp)) return alert("Bitte gültige Temperatur eingeben.");

    roomTinp.disabled = true;
    roomTbtn.disabled = true;
    await writePoint(points["roomTemp"], temp, points);
    const value = await readPoint(points["roomTemp"], points);
    setElement("roomTemp", value);
  });

  roomTinp.addEventListener("input", () => {
    const orig = roomTinp.dataset.origValue;
    roomTbtn.disabled = ((roomTinp.value === orig) || (roomTinp.value === ""));
  });

  document.getElementById("partyBtn").disabled = true;
  document.getElementById("modeBtn").disabled = true;
  roomTinp.disabled = true;
  roomTbtn.disabled = true;

});

updateAll();
setInterval(updateAll, 300000); //alle 5 Minuten aktualisieren

// Brennerzustand wird aus burnerRequest, burnerBurning und burnerError berechnet

