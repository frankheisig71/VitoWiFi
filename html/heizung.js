import { bulkRead } from "./heizung-common.js";
import { readPoint } from "./heizung-common.js";
import { writePoint } from "./heizung-common.js";


const pumpState = {
  heizPumpe: 0,
  wwPumpe: 0
};

const points = {
  controlId:   { addr: "00f9", len: 1, conv: "noconv", type: "uint8" },
  heatPump:    { addr: "3906", len: 1, conv: "noconv", type: "bool" },
  wwPump:      { addr: "0845", len: 1, conv: "noconv", type: "bool" },
  mode:        { addr: "2323", len: 1, conv: "noconv", type: "uint8" },
  errorStatus: { addr: "7579", len: 1, conv: "noconv", type: "bool" },
  boilerTemp:  { addr: "0802", len: 2, conv: "div10",  type: "uint16" },
  flowTemp:    { addr: "080c", len: 2, conv: "div10",  type: "uint16" },
  hotWaterTemp:{ addr: "0804", len: 2, conv: "div10",  type: "uint16" },
  roomTemp:    { addr: "3306", len: 1, conv: "noconv", type: "uint8" },
  burner:      { addr: "551e", len: 1, conv: "noconv", type: "bool" },
  party:       { addr: "3303", len: 1, conv: "noconv", type: "bool" }
};

function updatePumpStatus() {
  const el = document.getElementById("pumpStatus");
  if (!el) {
    console.log("pumpStatus not found");
    return;
  }
  const { heizPumpe, wwPumpe } = pumpState;
  if (heizPumpe > 0) {
    el.textContent = "Heizung";
    el.style.background = "#2e7d32";
  } else if (wwPumpe > 0) {
    el.textContent = "Warmwasser";
    el.style.background = "#2e7d32";
  } else {
    el.textContent = "Aus";
    el.style.background = "#555";
  }
}


async function setElement(id, value){
  switch (id) {
    case "burner": {
      const el = document.getElementById("burner");
      if (el) el.textContent = value == 1 ? "AN" : "AUS";
      break;
    }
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
      const el = document.getElementById("errorStatus");
      if (el){
         if (value > 0) {
          el.textContent = "Fehler";
          el.style.background = "#b71c1c"; // rot
        } else if (value == 0) {
          el.textContent = "OK";
          el.style.background = "#2e7d32"; // grün
        } else {
          el.textContent = "–";
          el.style.background = "#555"; // grau
        }
      }
      break;
    }
    case "heatPump": {
      pumpState.heizPumpe = Number(value);
      updatePumpStatus();
      break;
    }
    case "wwPump": {
      pumpState.wwPumpe = Number(value);
      updatePumpStatus();
      break;
    }
    case "mode": {
      const btn = document.getElementById("modeBtn");
      if (btn) {
        const mode = parseInt(value);
    
        btn.classList.remove("mode-off","mode-summer","mode-winter");
    
        if (mode === 0) {
          btn.textContent = "Aus";
          btn.classList.add("mode-off");
        } else if (mode === 1) {
          btn.textContent = "Sommer";
          btn.classList.add("mode-summer");
        } else if (mode === 2) {
          btn.textContent = "Winter (2)";
          btn.classList.add("mode-winter");
        } else if (mode === 3) {
          btn.textContent = "Winter (3)";
          btn.classList.add("mode-winter");
        } else {
          btn.textContent = "Winter";
          btn.classList.add("mode-winter");
        }
    
        btn.disabled = false;
      }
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
      case 0: newMode = 1; break;  // Aus → Sommer
      case 1: newMode = 2; break;  // Sommer → Winter
      default: newMode = 0; break; // Winter → Aus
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

