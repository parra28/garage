// El Garaje - la imagen del planificador en la portada.
//
// Un mapa dibujado (sin teselas: es un SVG dentro de la pagina) con una ruta
// de verdad: su trazado, las subidas detectadas en naranja, sus puntos de
// interes con el icono de la ficha y, encima, recordatorios de beber y gel
// repartidos como los pondria el plan automatico. Se ve a un tercio de su
// tamano, de ahi los trazos gruesos.

import { TIPOS_PUNTO } from "./puntos.mjs";

const ANCHO = 1200;
const ALTO = 900;
// zona donde cabe la ruta: casi toda la ficha (el texto de abajo va sobre un degradado oscuro)
const ZONA = { x0: 60, x1: 1140, y0: 40, y1: 640 };

const COLOR_BICI = { carretera: "#2c5f9e", gravel: "#3f6620", btt: "#b0442c", cicloturismo: "#7a4f9a" };
const SUBIDA = "#a8460f";
// por debajo de esta altura va el texto de la ficha: alli solo se dibuja la linea
const LIBRE = ALTO * 0.36;
const arriba = ([, y]) => y < LIBRE;
const BEBER = { color: "#2f7fb5", icono: '<path d="M10 2.5h4v2.5h-4zM9 5h6l1 2.5V20a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 20V7.5zM8 13c1.4-1 2.6-1 4 0s2.6 1 4 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' };
const GEL = { color: "#d9920f", icono: '<path d="M13.5 2.5 5.5 13.5h5.2L9.5 21.5l9-12h-5.4z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>' };

/** Proyecta lat/lon (equirrectangular, corregida por la latitud media) a la zona de dibujo. */
function proyector(perfil) {
  const lat0 = (perfil.reduce((s, p) => s + p[3], 0) / perfil.length) * (Math.PI / 180);
  const xs = perfil.map((p) => p[4] * Math.cos(lat0));
  const ys = perfil.map((p) => -p[3]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const escala = Math.min((ZONA.x1 - ZONA.x0) / (maxX - minX), (ZONA.y1 - ZONA.y0) / (maxY - minY));
  const dx = ZONA.x0 + ((ZONA.x1 - ZONA.x0) - (maxX - minX) * escala) / 2;
  const dy = ZONA.y0 + ((ZONA.y1 - ZONA.y0) - (maxY - minY) * escala) / 2;
  return (lat, lon) => [dx + (lon * Math.cos(lat0) - minX) * escala, dy + (-lat - minY) * escala];
}

const r1 = (n) => Math.round(n * 10) / 10;
const linea = (pts) => "M" + pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join("L");

/** Indice del punto del perfil mas cercano a una distancia (m). */
function indiceEn(perfil, metros) {
  let mejor = 0;
  for (let i = 0; i < perfil.length; i++) if (Math.abs(perfil[i][0] - metros) < Math.abs(perfil[mejor][0] - metros)) mejor = i;
  return mejor;
}

function marca([x, y], radio, color, icono, borde = "#fdfcf8") {
  const lado = radio * 1.15;
  return `<g transform="translate(${r1(x)} ${r1(y)})"><circle r="${radio}" fill="${color}" stroke="${borde}" stroke-width="6"/><svg x="${r1(-lado / 2)}" y="${r1(-lado / 2)}" width="${r1(lado)}" height="${r1(lado)}" viewBox="0 0 24 24" color="#fff">${icono}</svg></g>`;
}

/** SVG con la ruta dibujada, para el fondo de la ficha del planificador. */
export function mapaPlanificador(r) {
  const perfil = r.perfil.filter((p) => p.length >= 5 && Number.isFinite(p[3]) && Number.isFinite(p[4]));
  if (perfil.length < 2) return "";
  const xy = proyector(perfil);
  const pts = perfil.map((p) => xy(p[3], p[4]));
  const color = COLOR_BICI[r.bici] || COLOR_BICI.gravel;
  const total = perfil[perfil.length - 1][0];

  const subidas = (r.subidas || [])
    .map((s) => pts.slice(indiceEn(perfil, s.inicio), indiceEn(perfil, s.fin) + 1))
    .filter((t) => t.length > 1)
    .map((t) => `<path d="${linea(t)}"/>`)
    .join("");

  // marcas de km cada 20 (10 en rutas cortas)
  const paso = total > 60000 ? 20000 : 10000;
  const kms = [];
  for (let m = paso; m < total - paso / 3; m += paso) {
    const [x, y] = pts[indiceEn(perfil, m)];
    if (y >= LIBRE) continue;
    kms.push(`<g transform="translate(${r1(x)} ${r1(y)})"><rect x="-36" y="-23" width="72" height="46" rx="23" fill="#fdfcf8" stroke="#1c1a18" stroke-opacity=".18"/><text y="10" text-anchor="middle" font-size="29" font-weight="700" fill="#1c1a18" font-family="Archivo, system-ui, sans-serif">${m / 1000}</text></g>`);
  }

  // los puntos de la ruta, con el icono de su ficha
  const puntos = (r.puntos || []).filter((pt) => TIPOS_PUNTO[pt.tipo] && Number.isFinite(pt.lat));
  const marcasPuntos = puntos.map((pt) => xy(pt.lat, pt.lon)).map((p, i) => (arriba(p) ? marca(p, 40, "#1c1a18", TIPOS_PUNTO[puntos[i].tipo].icono) : ""));

  // recordatorios como los del plan: repartidos a lo largo de la ruta, lejos
  // de las paradas, y de los que quedan a la vista, uno de beber y otro de gel
  const recordatorios = [];
  let ultimo = -Infinity;
  for (let k = 1; k < 30 && recordatorios.length < 4; k++) {
    const m = (total * k) / 30;
    const p = pts[indiceEn(perfil, m)];
    if (!arriba(p) || m - ultimo < total / 9 || puntos.some((pt) => Math.abs(pt.metros - m) < total / 14)) continue;
    if (kms.length && Math.abs((m % paso) - paso / 2) > paso * 0.4) continue; // lejos de las marcas de km
    ultimo = m;
    const t = recordatorios.length % 2 ? GEL : BEBER;
    recordatorios.push(marca(p, 30, t.color, t.icono));
  }

  const rejilla = [];
  for (let x = 75; x < ANCHO; x += 75) rejilla.push(`M${x} 0V${ALTO}`);
  for (let y = 75; y < ALTO; y += 75) rejilla.push(`M0 ${y}H${ANCHO}`);

  return `<svg class="seccion-mapa" viewBox="0 0 ${ANCHO} ${ALTO}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Mapa de ${r.nombre} con sus subidas, paradas y recordatorios de comer y beber">
  <defs><radialGradient id="mapa-luz" cx="50%" cy="35%" r="75%"><stop offset="0" stop-color="#f5f1e6"/><stop offset="1" stop-color="#ddd6c3"/></radialGradient></defs>
  <rect width="${ANCHO}" height="${ALTO}" fill="url(#mapa-luz)"/>
  <path d="${rejilla.join("")}" stroke="#1c1a18" stroke-opacity=".07" stroke-width="3" fill="none"/>
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${linea(pts)}" stroke="#fdfcf8" stroke-width="34"/>
    <path d="${linea(pts)}" stroke="${color}" stroke-width="16"/>
    <g stroke="${SUBIDA}" stroke-width="16">${subidas}</g>
  </g>
  ${kms.join("")}
  ${recordatorios.join("")}
  ${marcasPuntos.join("")}
</svg>`;
}
