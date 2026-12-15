const vitoHost = "/vito"; // http://192.168.178.29:8080/

function rawToInteger(raw, byteLength) {
  if (typeof raw !== "string") return null;

  const bytes = raw.trim().split(/\s+/)
    .filter(Boolean)
    .map(part => parseInt(part, 16));

  if (bytes.length !== byteLength || bytes.some(byte => !Number.isInteger(byte))) {
    return null;
  }

  // Vitotronic/VS2-Datenpunkte werden in der Regel Little-Endian übertragen.
  let value = 0;
  for (let i = bytes.length - 1; i >= 0; i--) {
    value = value * 256 + bytes[i];
  }
  return value;
}

async function bulkRead(ids, points) {
  if (typeof points !== "object" || points === null)  throw new Error("bulkRead expects array of points");
  // aus den Namen die Read-Parameter zusammenstellen
  const queryPoints = ids.map(id => {
    const p = points[id];
    if (!p) throw new Error(`Unbekannter Punkt: ${id}`);
    return { address: p.addr, length: p.len, converter: p.conv };
  });

  try {
    const url = `${vitoHost}/read`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: queryPoints }),
    });

    const raw = await res.text();

    console.log("Bulk-Read Antwort (roh):", raw);

    let js;
    try {
      js = JSON.parse(raw);
    } catch (e) {
      console.error("JSON-Fehler beim Parsen:", e);
      throw new Error("Antwort ist kein gültiges JSON");
    }

    // const js = await res.json();

    if (!js.ok || !Array.isArray(js.results)) {
      throw new Error("Ungültige Antwort vom Gateway");
    }

    // IDs wieder zuordnen → einfaches Format für setElement()
    return js.results.map((r, i) => {
      const id = ids[i];
      const p = points[id];
      let value = null;
      if (r.ok) {
        if (p.conv && p.conv !== "noconv") {
          value = r.data;
        } else if (p.type === "array") {
          value = r.raw;
        } else if (p.type === "uint16") {
          value = rawToInteger(r.raw, 2);
        } else if (p.type === "uint32") {
          value = rawToInteger(r.raw, 4);
        } else {
          value = r.data;
        }
      }
      return { id, value, raw: r.raw, bytes: r.bytes };
    });
  } catch (err) {
    console.error("Bulk-Read-Fehler:", err);
    return ids.map(id => ({ id, value: null }));
  }
}

async function readPoint(p, retry = 1) {
  const url = `${vitoHost}/read?address=${p.addr}&length=${p.len}&converter=${p.conv}`;
  console.log(`request: ${url}`);
  try {
    const res = await fetch(url);
    // **************  debug  ******************************
    // Rohtext (z. B. falls kein JSON kommt)
    const rawText = await res.text();
    //console.log(`Antwort (${id}):`, rawText);
    let js;
    try {
      js = JSON.parse(rawText);
    } catch (err) {
      console.error(`JSON-Fehler bei ${id}:`, err.message);
      throw new Error(`Keine gültige JSON-Antwort`);
    }
    // *****************************************************
    // const js = await res.json();
    if (!js.ok) throw new Error(js.error || "Fehler");
    if (p.conv && p.conv !== "noconv") return js.data;
    if (p.type === "uint16") return rawToInteger(js.raw, 2);
    if (p.type === "uint32") return rawToInteger(js.raw, 4);
    return js.data;
  } catch (e) {
    if (retry > 0) {
      console.warn(`Timeout bei ${id}, erneuter Versuch...`);
      await new Promise(r => setTimeout(r, 500));
      return readPoint(p, retry - 1);
    }
    console.warn(`Fehler bei ${id}:`, e);
  }
}

async function writePoint(p, value) {
  const url = `${vitoHost}/write?address=${p.addr}&length=${p.len}&converter=${p.conv}&value=${value}&datatype=${p.type}`;
  console.log(`request: ${url}`);
  try {
    const res = await fetch(url);
    // **************  debug  ******************************
    // Rohtext (z. B. falls kein JSON kommt)
    const rawText = await res.text();
    //console.log(`Antwort (${id}):`, rawText);
    let js;
    try {
      js = JSON.parse(rawText);
    } catch (err) {
      console.error(`JSON-Fehler bei ${id}:`, err.message);
      throw new Error(`Keine gültige JSON-Antwort`);
    }
    // *****************************************************
    // const js = await res.json();
    if (!js.ok) throw new Error(js.error || "Schreibfehler");
    console.log("Schreiben erfolgreich");
    return rawText;
  } catch (e) {
    alert(`Fehler beim Schreiben von ${id}: ${e.message}`);
    return rawText;
  }
}

export { bulkRead, readPoint, writePoint };

