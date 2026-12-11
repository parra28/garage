#!/usr/bin/env node
// El Garaje - fuentes, tiendas, gasolineras y bares de cada ruta, precalculados.
//
// Para cada ruta de la web descarga de OpenStreetMap (Overpass) todo lo que
// busca el planificador a menos de 1 km del trazado y lo guarda en
// datos/osm/<slug>.json. El build lo mete en planificar/rutas/<slug>.json y el
// planificador lo filtra por tipo y distancia sin consultar a nadie: rápido y
// sin depender de que Overpass conteste en ese momento.
//
// Necesita el build hecho antes (lee el trazado de dist/planificar/rutas/).
// Lo lanza cada semana .github/workflows/osm.yml.
//
//   node src/build.mjs && node src/osm-rutas.mjs [slug ...]
//
// Si una ruta no sale entera (algún tramo sin contestar), se deja el archivo
// que hubiera. Si lo descargado es igual que lo guardado, no se reescribe.

import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cerca from "../assets/cerca.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR_RUTAS = path.join(RAIZ, "dist", "planificar", "rutas");
const DIR_OSM = path.join(RAIZ, "datos", "osm");
/** Hasta dónde se guarda: la distancia más grande que se puede elegir. */
export const RADIO_OSM = Math.max(...cerca.RADIOS);
// solo las etiquetas que usa el planificador
const ETIQUETAS = ["name", "amenity", "shop", "man_made", "natural", "drinking_water", "access", "disused", "disused:amenity", "abandoned", "seasonal", "opening_hours"];
const PAUSA_ENTRE_RUTAS = Number(process.env.PAUSA_OSM || 3000);

// sin prisa: más tiempo por consulta, de una en una y con reintentos
cerca.opciones.cabeceras = { "User-Agent": "ElGaraje-planificador/1.0 (rutas de la web, una vez por semana)" };
cerca.opciones.timeout = 90;
cerca.opciones.espera = 100000;
const PARALELO = 1;
const REINTENTOS = Number(process.env.REINTENTOS_OSM ?? 3);
const ESPERA_REINTENTO = Number(process.env.ESPERA_REINTENTO_OSM ?? 30000);
// cada consulta, al log: servidor, código y tiempo, para saber por qué falla
let consultas = [];
cerca.opciones.alConsultar = (c) => consultas.push(c);
const nombreServidor = (u) => new URL(u).host;

/** Lo que se guarda de cada elemento: posición y etiquetas útiles, en orden estable. */
export function aligerar(elementos, trazado, distancia) {
  const pedidos = Object.keys(cerca.BUSQUEDAS).map((tipo) => ({ tipo, radio: RADIO_OSM }));
  const radios = Object.fromEntries(pedidos.map((q) => [q.tipo, q.radio]));
  const cerca1km = new Set(cerca.situar(elementos, trazado, distancia, radios).map((s) => s.id));
  return elementos
    .filter((e) => cerca1km.has(e.type + "/" + e.id))
    .map((e) => {
      const lat = e.lat !== undefined ? e.lat : e.center.lat;
      const lon = e.lon !== undefined ? e.lon : e.center.lon;
      const tags = {};
      for (const k of ETIQUETAS) if (e.tags[k] !== undefined) tags[k] = e.tags[k];
      return { type: e.type, id: e.id, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, tags };
    })
    .sort((a, b) => (a.type === b.type ? a.id - b.id : a.type < b.type ? -1 : 1));
}

/** Una consulta mínima a cada servidor, para el log: cómo está cada uno hoy. */
async function probarServidores(r) {
  const q = cerca.consulta(cerca.cajas(r.trazado, r.distancia).slice(0, 1), [{ tipo: "gasolinera", radio: 100 }]);
  for (const servidor of cerca.SERVIDORES) {
    const t0 = Date.now();
    let linea;
    try {
      const res = await fetch(servidor, {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }, cerca.opciones.cabeceras),
        body: "data=" + encodeURIComponent(q),
        signal: AbortSignal.timeout(30000),
      });
      const texto = await res.text();
      let json = true;
      try { JSON.parse(texto); } catch (e) { json = false; }
      linea = `${res.status} ${res.headers.get("content-type") || "?"}${json ? "" : ` no es JSON: «${texto.replace(/\s+/g, " ").slice(0, 200)}»`}`;
    } catch (e) {
      linea = `sin respuesta (${e.name === "TimeoutError" ? "30 s" : e.message})`;
    }
    console.log(`  ${nombreServidor(servidor).padEnd(26)} ${linea} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  console.log("");
}

async function main() {
  const pedidas = process.argv.slice(2);
  let archivos;
  try {
    archivos = (await readdir(DIR_RUTAS)).filter((f) => f.endsWith(".json"));
  } catch (e) {
    console.error("No encuentro dist/planificar/rutas: ejecuta antes node src/build.mjs");
    process.exit(1);
  }
  await mkdir(DIR_OSM, { recursive: true });
  const slugs = archivos.map((f) => f.replace(/\.json$/, "")).filter((s) => !pedidas.length || pedidas.includes(s));
  const pedidos = Object.keys(cerca.BUSQUEDAS).map((tipo) => ({ tipo, radio: RADIO_OSM }));
  if (slugs.length) {
    console.log("  Servidores:");
    await probarServidores(JSON.parse(await readFile(path.join(DIR_RUTAS, slugs[0] + ".json"), "utf8")));
  }
  let cambiadas = 0, fallidas = 0;
  for (let n = 0; n < slugs.length; n++) {
    const slug = slugs[n];
    const r = JSON.parse(await readFile(path.join(DIR_RUTAS, slug + ".json"), "utf8"));
    const destino = path.join(DIR_OSM, slug + ".json");
    process.stdout.write(`  ${slug.padEnd(34)} `);
    let res;
    consultas = [];
    const informe = () => {
      const malas = consultas.filter((c) => c.motivo !== "bien");
      const linea = `${consultas.length} consultas, ${malas.length} fallidas`;
      return malas.length ? `${linea}: ${malas.map((c) => `${nombreServidor(c.servidor)} ${c.estado || ""} ${c.motivo} ${(c.ms / 1000).toFixed(0)} s (${c.cajas} cajas)`).join("; ")}` : linea;
    };
    try {
      res = await cerca.descargar({ trazado: r.trazado, distancia: r.distancia, pedidos, paralelo: PARALELO, reintentos: REINTENTOS, esperaReintento: ESPERA_REINTENTO });
    } catch (e) {
      console.log(`falla (${e.motivo || e.message}): se deja lo que hubiera\n      ${informe()}`);
      fallidas++;
      continue;
    }
    if (res.fallos.length) {
      console.log(`a medias (${res.fallos.map((f) => `km ${(f.desde / 1000).toFixed(1)}-${(f.hasta / 1000).toFixed(1)}`).join(", ")}): se deja lo que hubiera\n      ${informe()}`);
      fallidas++;
      continue;
    }
    const elementos = aligerar(res.elementos, r.trazado, r.distancia);
    let anterior = null;
    try { anterior = JSON.parse(await readFile(destino, "utf8")); } catch (e) {}
    const cuenta = {};
    for (const s of cerca.situar(elementos, r.trazado, r.distancia, Object.fromEntries(pedidos.map((q) => [q.tipo, q.radio])))) cuenta[s.cat] = (cuenta[s.cat] || 0) + 1;
    const resumen = Object.entries(cuenta).map(([k, v]) => `${v} ${k}`).join(", ") || "nada";
    if (anterior && JSON.stringify(anterior.elementos) === JSON.stringify(elementos) && anterior.radio === RADIO_OSM) {
      console.log(`sin cambios (${resumen}) · ${informe()}`);
    } else {
      await writeFile(destino, JSON.stringify({ fecha: new Date().toISOString(), radio: RADIO_OSM, elementos }) + "\n");
      console.log(`guardada (${resumen}) · ${informe()}`);
      cambiadas++;
    }
    if (n < slugs.length - 1) await new Promise((z) => setTimeout(z, PAUSA_ENTRE_RUTAS));
  }
  console.log(`\n  ${cambiadas} rutas cambiadas, ${fallidas} sin poder descargar, de ${slugs.length}.`);
  // que falle el paso si no ha salido ninguna: algo va mal con Overpass
  if (slugs.length && fallidas === slugs.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
