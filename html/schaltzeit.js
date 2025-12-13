import { bulkRead } from "./heizung-common.js";
import { readPoint } from "./heizung-common.js";
import { writePoint } from "./heizung-common.js";

const points = {
  mon: { addr: "3000", len: 8, conv: "noconv", type: "array" },
  die: { addr: "3008", len: 8, conv: "noconv", type: "array" },
  mit: { addr: "3010", len: 8, conv: "noconv", type: "array" },
  don: { addr: "3018", len: 8, conv: "noconv", type: "array" },
  fre: { addr: "3020", len: 8, conv: "noconv", type: "array" },
  sam: { addr: "3028", len: 8, conv: "noconv", type: "array" },
  son: { addr: "3030", len: 8, conv: "noconv", type: "array" }
};

document.addEventListener("DOMContentLoaded", async () => {
  await updateAll();
});

async function updateAll() {
  try {
    const ids = Object.keys(points);
    const data = await bulkRead(ids, points);

    data.forEach(d => {
      if (d.value) setDayElements(d.id, d.value);
    });
  } catch (e) {
    console.error("updateAll error:", e);
  }
}

function setDayElements(day, raw) {
  // raw kann z. B. "31 34 50 98 ff ff ff ff" sein
  const bytes = raw.trim().split(/\s+/).map(b => parseInt(b, 16));

  for (let i = 0; i < 4; i++) {
    const on = bytes[i * 2];
    const off = bytes[i * 2 + 1];
    const onStr = decodeTime(on);
    const offStr = decodeTime(off);

    const inpOn = document.getElementById(`${day}_on${i + 1}`);
    const inpOff = document.getElementById(`${day}_off${i + 1}`);

    if (inpOn) inpOn.value = onStr;
    if (inpOff) inpOff.value = offStr;
  }
}

function decodeTime(byte) {
  if (byte === 0xFF) return "-";
  const hour = (byte >> 3) & 0x1F;
  const tenMin = byte & 0x07;
  const minutes = tenMin * 10;
  const ret =  `${hour.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}`;
  return ret;
  //return `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function collectDayBytes(day) {
  const bytes = [];
  for (let i = 0; i < 4; i++) {
    const on = document.getElementById(`${day}_on${i + 1}`).value;
    const off = document.getElementById(`${day}_off${i + 1}`).value;

    bytes.push(encodeTime(on));
    bytes.push(encodeTime(off));
  }
  return bytes;
}

// "HH:MM" → Byte (Bit 3–7 Stunde, Bit 0–2 10-Minuten-Segment)
function encodeTime(str) {
  if (!str) return 0xff;
  const [h, m] = str.split(":").map(Number);
  const tenMin = Math.floor(m / 10);
  return ((h & 0x1f) << 3) | (tenMin & 0x07);
}


document.addEventListener("DOMContentLoaded", () => {
  updateAll();

  const days = Object.keys(points);
  days.forEach(day => {
    const inputs = document.querySelectorAll(`[id^=${day}_on], [id^=${day}_off]`);
    const saveBtn = document.getElementById(`${day}_save`);

    inputs.forEach(inp => {
      inp.addEventListener("input", () => {
        // Button aktivieren, sobald sich etwas ändert
        saveBtn.classList.add("active");
        saveBtn.textContent = "Speichern";
        saveBtn.disabled = false;
      });
    });

    saveBtn.addEventListener("click", async () => {
      const raw = collectDayBytes(day);
      console.log(`Writing ${day}:`, raw);

      saveBtn.textContent = "Speichern…";
      saveBtn.disabled = true;

      const hexString = raw.map(b => b.toString(16).padStart(2, "0")).join("");
      const rawText = await writePoint(points[day], hexString);

      console.log(`response ${day}:`, rawText);
      let js;
      try {
        js = JSON.parse(rawText);
      } catch (err) {
        console.error(`JSON-Fehler bei ${id}:`, err.message);
        throw new Error(`Keine gültige JSON-Antwort`);
      }
      try {
        if (js.ok) {
          console.log(`${day} erfolgreich gespeichert`);
          setDayElements(day, js.raw);
          saveBtn.textContent = "Gespeichert";
          saveBtn.classList.remove("active");
        } else {
          throw new Error("Gateway meldet Fehler");
        }
      } catch (err) {
        saveBtn.textContent = "Fehler!";
        saveBtn.classList.add("active");
        saveBtn.disabled = false;
        console.warn(`Fehler beim Schreiben von ${day}:`, err);
        // nur diesen einen Punkt neu lesen
        try {
          const reread = await readPoint(p);
          if (reread.ok && reread.raw) {
            setDayElements(day, reread.raw);
          }
        } catch (reErr) {
          console.error(`Fehler beim Nachlesen von ${day}:`, reErr);
        }
      }
    });
  });
});
