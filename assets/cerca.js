// El Garaje - agua y comida cerca de la ruta.
//
// Pregunta a Overpass (la API de consulta de OpenStreetMap) por fuentes,
// tiendas, bares y gasolineras a menos de X metros del trazado, y coloca cada
// uno en la ruta: kilómetro y distancia al camino. Solo se llama al pulsar el
// botón (el trazado sale del móvil) y la respuesta se guarda 7 días.
//
// Las funciones de calcular no tocan el DOM: se prueban en Node.

export const SERVIDOR = "https://overpass-api.de/api/interpreter";
export const RADIOS = [100, 300, 500, 1000];
export const RADIO_POR_DEFECTO = 300;
const CLAVE_CACHE = "garaje-plan-cerca";
const DIAS_CACHE = 7;
const MAX_CACHE = 6;
// puntos de la linea por consulta: con mas, la consulta crece y Overpass tarda
const MAX_PUNTOS = 350;
// dos pasadas por el mismo sitio, si entre una y otra hay mas de esto (m)
const SEPARA_PASOS = 1500;
const R_TIERRA = 6371000;
const rad = (g) => (g * Math.PI) / 180;

/** Las categorias que se muestran, en este orden. */
export const CATEGORIAS = {
  agua: { etiqueta: "Agua potable", plural: ["fuente", "fuentes"], parada: "avituallamiento", minutos: 5, accion: "Rellenar agua" },
  dudosa: { etiqueta: "Agua sin confirmar", plural: ["sin confirmar", "sin confirmar"], parada: "avituallamiento", minutos: 5, accion: "Rellenar agua" },
  tienda: { etiqueta: "Tienda", plural: ["tienda", "tiendas"], parada: "avituallamiento", minutos: 10, accion: "Avituallamiento" },
  bar: { etiqueta: "Bar o restaurante", plural: ["bar", "bares"], parada: "avituallamiento", minutos: 10, accion: "Parada corta" },
  gasolinera: { etiqueta: "Gasolinera", plural: ["gasolinera", "gasolineras"], parada: "avituallamiento", minutos: 10, accion: "Avituallamiento" },
};

const NOMBRES = {
  drinking_water: "Fuente", water_point: "Punto de agua", water_tap: "Grifo", fountain: "Fuente", spring: "Manantial",
  supermarket: "Supermercado", convenience: "Tienda", bakery: "Panadería", cafe: "Cafetería", bar: "Bar", pub: "Bar",
  restaurant: "Restaurante", fuel: "Gasolinera",
};

/**
 * La categoria de un elemento de OpenStreetMap, o null si no sirve.
 * Agua confirmada: fuentes de agua potable y grifos o manantiales marcados
 * como potables. Sin confirmar: manantiales, grifos y fuentes sin esa marca
 * (una fuente puede ser de adorno). drinking_water=no o privado: fuera.
 */
export function clasificar(t) {
  if (!t) return null;
  const potable = t.drinking_water;
  if (potable === "no" || t.access === "private" || t.access === "no") return null;
  if (t.disused === "yes" || t["disused:amenity"] || t.abandoned === "yes") return null;
  const confirmada = potable === "yes" || potable === "treated";
  let cat = null, tipo = null;
  if (t.amenity === "drinking_water" || t.amenity === "water_point") { cat = "agua"; tipo = t.amenity; }
  else if (t.man_made === "water_tap") { cat = confirmada ? "agua" : "dudosa"; tipo = "water_tap"; }
  else if (t.amenity === "fountain") { cat = confirmada ? "agua" : "dudosa"; tipo = "fountain"; }
  else if (t.natural === "spring") { cat = confirmada ? "agua" : "dudosa"; tipo = "spring"; }
  else if (["supermarket", "convenience", "bakery"].includes(t.shop)) { cat = "tienda"; tipo = t.shop; }
  else if (["cafe", "bar", "pub", "restaurant"].includes(t.amenity)) { cat = "bar"; tipo = t.amenity; }
  else if (t.amenity === "fuel") { cat = "gasolinera"; tipo = "fuel"; }
  if (!cat) return null;
  const notas = [];
  if (t.seasonal && t.seasonal !== "no") notas.push("solo en temporada");
  if (potable === "conditional") notas.push("potable con condiciones");
  return { cat, tipo, generico: NOMBRES[tipo], notas };
}

// ------------------------------------------------------------ geometria
/** Proyeccion local en metros alrededor de una latitud (suficiente para decenas de km). */
function proyector(lat0) {
  const k = Math.cos(rad(lat0));
  return (lat, lon) => [rad(lon) * k * R_TIERRA, rad(lat) * R_TIERRA];
}

/** Ramer-Douglas-Peucker en metros sobre [[lat, lon], ...]. */
export function simplificar(linea, tolerancia) {
  if (linea.length < 3) return linea.slice();
  const xy = proyector(linea[0][0]);
  const p = linea.map(([la, lo]) => xy(la, lo));
  const guardar = new Uint8Array(linea.length);
  guardar[0] = guardar[linea.length - 1] = 1;
  const pila = [[0, linea.length - 1]];
  while (pila.length) {
    const [a, b] = pila.pop();
    const [x1, y1] = p[a], [x2, y2] = p[b];
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    let max = -1, iMax = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = p[i];
      let t = l2 ? ((x - x1) * dx + (y - y1) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      if (d > max) { max = d; iMax = i; }
    }
    if (max > tolerancia) { guardar[iMax] = 1; pila.push([a, iMax], [iMax, b]); }
  }
  return linea.filter((_, i) => guardar[i]);
}

/**
 * La linea en trozos de como mucho MAX_PUNTOS para las consultas: primero se
 * simplifica (30 m de error, muy por debajo del radio) y, si aun son muchos,
 * se parte con un punto de solape.
 */
export function trozos(linea, radio) {
  let tol = Math.min(30, radio / 4);
  let s = simplificar(linea, tol);
  // en rutas enormes se afloja un poco antes de partir
  while (s.length > MAX_PUNTOS * 3 && tol < radio / 2) { tol *= 1.5; s = simplificar(linea, tol); }
  // trozos iguales, cada uno empieza donde acaba el anterior
  const n = Math.max(1, Math.ceil((s.length - 1) / (MAX_PUNTOS - 1)));
  const tam = Math.ceil((s.length - 1) / n);
  const res = [];
  for (let i = 0; i < s.length - 1; i += tam) res.push(s.slice(i, i + tam + 1));
  return res.length ? res : [s];
}

/** La consulta de Overpass para un trozo de linea. */
export function consulta(trozo, radio) {
  const coords = trozo.map(([la, lo]) => `${la.toFixed(5)},${lo.toFixed(5)}`).join(",");
  const cerca = `nwr(around:${Math.round(radio)},${coords})`;
  return `[out:json][timeout:60];
(
  ${cerca}[amenity~"^(drinking_water|water_point|fountain|cafe|bar|pub|restaurant|fuel)$"];
  ${cerca}[shop~"^(supermarket|convenience|bakery)$"];
  ${cerca}[man_made=water_tap];
  ${cerca}[natural=spring];
);
out center tags;`;
}

/**
 * Situa los elementos en la ruta: el punto mas cercano del trazado, su
 * kilometro (escalado a la distancia de la ruta, la del perfil) y a cuantos
 * metros queda del camino. Los que caen fuera del radio se descartan.
 */
export function situar(elementos, trazado, distancia, radio) {
  if (trazado.length < 2) return [];
  const xy = proyector(trazado[0][0]);
  const p = trazado.map(([la, lo]) => xy(la, lo));
  const acum = [0];
  for (let i = 1; i < p.length; i++) acum.push(acum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const escala = acum[acum.length - 1] > 0 ? distancia / acum[acum.length - 1] : 1;
  const res = [];
  for (const e of elementos) {
    const lat = e.lat !== undefined ? e.lat : e.center && e.center.lat;
    const lon = e.lon !== undefined ? e.lon : e.center && e.center.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const c = clasificar(e.tags);
    if (!c) continue;
    const [x, y] = xy(lat, lon);
    // cada vez que la ruta pasa cerca (ida y vuelta, o salida y llegada en el
    // mismo sitio) es una pasada: el tramo mas cercano de cada una
    const limite = radio * 1.15; // margen: la consulta usa la linea simplificada
    const pasos = [];
    let actual = null;
    for (let i = 1; i < p.length; i++) {
      const [x1, y1] = p[i - 1], [x2, y2] = p[i];
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      let t = l2 ? ((x - x1) * dx + (y - y1) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      const m = (acum[i - 1] + t * Math.sqrt(l2)) * escala;
      if (d > limite) continue;
      if (actual && m - actual.hasta < SEPARA_PASOS) {
        actual.hasta = m;
        if (d < actual.desvio) { actual.desvio = d; actual.metros = m; }
      } else {
        actual = { metros: m, desvio: d, hasta: m };
        pasos.push(actual);
      }
    }
    if (!pasos.length) continue;
    const lista = pasos.map((q) => ({ metros: Math.round(q.metros), desvio: Math.round(q.desvio) }));
    const mejor = lista[0].desvio, metros = lista[0].metros;
    res.push({
      pasos: lista,
      id: e.type + "/" + e.id,
      cat: c.cat,
      tipo: c.tipo,
      nombre: (e.tags.name || "").trim(),
      generico: c.generico,
      notas: c.notas,
      horario: e.tags.opening_hours || "",
      lat, lon,
      metros: Math.round(metros),
      desvio: Math.round(mejor),
    });
  }
  return res.sort((a, b) => a.metros - b.metros);
}

/**
 * Quita repetidos: el mismo sitio como nodo y como edificio (misma categoria
 * a menos de 30 m y mismo nombre o sin nombre) y los que ya estan en la ruta
 * (puntos de la ficha o del GPX con agua, a menos de 50 m).
 */
export function sinRepetir(lista, yaEnRuta) {
  const dist = (a, b) => {
    const k = Math.cos(rad(a.lat));
    return Math.hypot(rad(b.lon - a.lon) * k, rad(b.lat - a.lat)) * R_TIERRA;
  };
  const res = [];
  for (const s of lista) {
    if ((yaEnRuta || []).some((w) => Number.isFinite(w.lat) && dist(s, w) < 50)) continue;
    const otro = res.find((r) => r.cat === s.cat && dist(r, s) < 30 && (!r.nombre || !s.nombre || r.nombre === s.nombre));
    if (otro) { if (!otro.nombre && s.nombre) otro.nombre = s.nombre; if (!otro.horario && s.horario) otro.horario = s.horario; continue; }
    res.push(s);
  }
  return res;
}

// --------------------------------------------------------------- red
/** Pide a Overpass todos los trozos, de uno en uno (el servidor limita las consultas a la vez). */
export async function buscar({ trazado, distancia, radio, yaEnRuta, senal }) {
  const lista = [];
  for (const trozo of trozos(trazado, radio)) {
    let r;
    try {
      r = await fetch(SERVIDOR, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: "data=" + encodeURIComponent(consulta(trozo, radio)),
        signal: senal,
      });
    } catch (e) {
      if (e && e.name === "AbortError") throw new ErrorCerca("tiempo");
      throw new ErrorCerca("red");
    }
    if (r.status === 429) throw new ErrorCerca("ocupado");
    if (r.status === 504 || r.status === 502 || r.status === 503) throw new ErrorCerca("tiempo");
    if (!r.ok) throw new ErrorCerca("servidor", r.status);
    let datos;
    try { datos = await r.json(); } catch (e) { throw new ErrorCerca("servidor"); }
    if (datos.remark && /timed out|runtime error/i.test(datos.remark) && !(datos.elements || []).length) throw new ErrorCerca("tiempo");
    lista.push(...(datos.elements || []));
  }
  // un elemento puede salir en dos trozos
  const vistos = new Set();
  const unicos = lista.filter((e) => (vistos.has(e.type + e.id) ? false : vistos.add(e.type + e.id)));
  return sinRepetir(situar(unicos, trazado, distancia, radio), yaEnRuta);
}

export class ErrorCerca extends Error {
  constructor(motivo, estado) {
    super(motivo);
    this.motivo = motivo;
    this.estado = estado;
  }
}

/** El texto para cada error, en cristiano. */
export function textoError(e) {
  switch (e && e.motivo) {
    case "ocupado": return "El servidor de OpenStreetMap está ocupado. Prueba otra vez dentro de un minuto.";
    case "tiempo": return "OpenStreetMap ha tardado demasiado en contestar. Prueba otra vez o con menos distancia a la ruta.";
    case "red": return "No se ha podido conectar con OpenStreetMap. ¿Tienes conexión?";
    default: return "OpenStreetMap ha devuelto un error" + (e && e.estado ? ` (${e.estado})` : "") + ". Prueba otra vez dentro de un rato.";
  }
}

// ------------------------------------------------------------- cache
/** Una huella corta de la ruta y el radio, para la cache. */
export function huella(trazado, distancia, radio) {
  const n = trazado.length;
  const muestra = [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), n - 1].map((i) => trazado[i].map((x) => x.toFixed(4)).join(","));
  return [Math.round(distancia), n, radio, ...muestra].join("|");
}

function leerCache() {
  try { return JSON.parse(localStorage.getItem(CLAVE_CACHE) || "[]") || []; } catch (e) { return []; }
}

export function deCache(clave) {
  const ahora = Date.now();
  const e = leerCache().find((x) => x.clave === clave && ahora - x.fecha < DIAS_CACHE * 86400000);
  return e ? { sitios: e.sitios, fecha: e.fecha } : null;
}

export function aCache(clave, sitios) {
  const ahora = Date.now();
  const resto = leerCache().filter((x) => x.clave !== clave && ahora - x.fecha < DIAS_CACHE * 86400000);
  const lista = [{ clave, fecha: ahora, sitios }, ...resto].slice(0, MAX_CACHE);
  try { localStorage.setItem(CLAVE_CACHE, JSON.stringify(lista)); } catch (e) {
    try { localStorage.setItem(CLAVE_CACHE, JSON.stringify(lista.slice(0, 1))); } catch (e2) {}
  }
}

/** Borra la cache (botón «Olvidar» del planificador). */
export function olvidar() {
  try { localStorage.removeItem(CLAVE_CACHE); } catch (e) {}
}
