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

cerca.opciones.cabeceras = { "User-Agent": "ElGaraje-planificador/1.0 (rutas de la web, una vez por semana)" };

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
  let cambiadas = 0, fallidas = 0;
  for (let n = 0; n < slugs.length; n++) {
    const slug = slugs[n];
    const r = JSON.parse(await readFile(path.join(DIR_RUTAS, slug + ".json"), "utf8"));
    const destino = path.join(DIR_OSM, slug + ".json");
    process.stdout.write(`  ${slug.padEnd(34)} `);
    let res;
    try {
      res = await cerca.descargar({ trazado: r.trazado, distancia: r.distancia, pedidos });
    } catch (e) {
      console.log(`falla (${e.motivo || e.message}): se deja lo que hubiera`);
      fallidas++;
      continue;
    }
    if (res.fallos.length) {
      console.log(`a medias (${res.fallos.map((f) => `km ${(f.desde / 1000).toFixed(1)}-${(f.hasta / 1000).toFixed(1)}`).join(", ")}): se deja lo que hubiera`);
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
      console.log(`sin cambios (${resumen})`);
    } else {
      await writeFile(destino, JSON.stringify({ fecha: new Date().toISOString(), radio: RADIO_OSM, elementos }) + "\n");
      console.log(`guardada (${resumen})`);
      cambiadas++;
    }
    if (n < slugs.length - 1) await new Promise((z) => setTimeout(z, PAUSA_ENTRE_RUTAS));
  }
  console.log(`\n  ${cambiadas} rutas cambiadas, ${fallidas} sin poder descargar, de ${slugs.length}.`);
  // que falle el paso si no ha salido ninguna: algo va mal con Overpass
  if (slugs.length && fallidas === slugs.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
