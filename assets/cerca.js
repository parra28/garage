// El Garaje - agua y comida cerca de la ruta.
//
// Pregunta a Overpass (la API de consulta de OpenStreetMap) por fuentes,
// tiendas, gasolineras y, si se quiere, bares cerca del trazado, cada tipo a
// su distancia, y coloca cada uno en la ruta: kilómetro y distancia al
// camino. Cada tipo se guarda 7 días por separado (ruta, tipo y distancia):
// añadir uno no vuelve a pedir los demás.
//
// La consulta no usa "around" sobre la línea (con cientos de puntos, el
// servidor tiene que medir la distancia de cada candidato y en rutas largas se
// pasa de tiempo): cubre la ruta con cajas pequeñas, que Overpass resuelve con
// su índice espacial, y la distancia exacta se calcula aquí. Si una consulta
// tarda, se parte en dos; si un servidor falla, se prueba el siguiente.
//
// Las funciones de calcular no tocan el DOM: se prueban en Node.

// los que sugiere overpass-turbo, en su orden
export const SERVIDORES = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
export const RADIOS = [100, 300, 500, 1000];
const CLAVE_CACHE = "garaje-plan-cerca";
const DIAS_CACHE = 7;
const MAX_CACHE = 40;

/**
 * Lo que se puede buscar, con lo que trae por defecto: el agua más lejos
 * (merece desviarse) y el resto pegado a la ruta. Cada uno con sus filtros de
 * OpenStreetMap y las categorías que salen de él.
 */
export const BUSQUEDAS = {
  agua: { etiqueta: "Fuentes", activo: true, radio: 300, cats: ["agua", "dudosa"], amenity: ["drinking_water", "water_point", "fountain"], otros: ['["man_made"="water_tap"]', '["natural"="spring"]'] },
  tienda: { etiqueta: "Tiendas", activo: true, radio: 100, cats: ["tienda"], shop: ["supermarket", "convenience", "bakery"] },
  gasolinera: { etiqueta: "Gasolineras", activo: true, radio: 100, cats: ["gasolinera"], amenity: ["fuel"] },
  bar: { etiqueta: "Bares", activo: false, radio: 100, cats: ["bar"], amenity: ["cafe", "bar", "pub", "restaurant"] },
};
/** La búsqueda de la que sale cada categoría. */
export const BUSQUEDA_DE = Object.fromEntries(Object.entries(BUSQUEDAS).flatMap(([k, b]) => b.cats.map((c) => [c, k])));
// cada caja cubre unos 4 km de ruta, y cada consulta unas 10 cajas (40 km)
const LARGO_CAJA = 4000;
const CAJAS_POR_CONSULTA = 10;
const MIN_CAJAS = 3;
// Overpass corta cada consulta a los 15 s (las pequeñas entran antes en su
// cola) y aquí se espera un poco más: si no contesta, al siguiente servidor
const TIMEOUT_OVERPASS = 15;
const ESPERA_CONSULTA = 18000;
// consultas a la vez, cada una empezando por un servidor distinto
const PARALELO = 2;
// dos pasadas por el mismo sitio, si entre una y otra hay mas de esto (m)
const SEPARA_PASOS = 1500;
const R_TIERRA = 6371000;
const rad = (g) => (g * Math.PI) / 180;

/** Las categorias que se muestran, en este orden. */
export const CATEGORIAS = {
  agua: { etiqueta: "Agua potable", plural: ["fuente", "fuentes"], parada: "avituallamiento", minutos: 5, accion: "Rellenar agua" },
  dudosa: { etiqueta: "Agua sin confirmar", plural: ["sin confirmar", "sin confirmar"], parada: "avituallamiento", minutos: 5, accion: "Rellenar agua" },
  tienda: { etiqueta: "Tienda", plural: ["tienda", "tiendas"], parada: "avituallamiento", minutos: 10, accion: "Avituallamiento" },
  gasolinera: { etiqueta: "Gasolinera", plural: ["gasolinera", "gasolineras"], parada: "avituallamiento", minutos: 10, accion: "Avituallamiento" },
  bar: { etiqueta: "Bar o restaurante", plural: ["bar", "bares"], parada: "avituallamiento", minutos: 10, accion: "Parada corta" },
};

const NOMBRES = {
  drinking_water: "Fuente", water_point: "Punto de agua", water_tap: "Grifo", fountain: "Fuente", spring: "Manantial",
  supermarket: "Supermercado", convenience: "Tienda", bakery: "Panadería", fuel: "Gasolinera",
  cafe: "Cafetería", bar: "Bar", pub: "Bar", restaurant: "Restaurante",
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
  else if (t.amenity === "fuel") { cat = "gasolinera"; tipo = "fuel"; }
  else if (["cafe", "bar", "pub", "restaurant"].includes(t.amenity)) { cat = "bar"; tipo = t.amenity; }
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

/** Distancia acumulada (m) de cada punto del trazado, escalada a la de la ruta. */
function acumulada(trazado, distancia) {
  const xy = proyector(trazado[0][0]);
  const p = trazado.map(([la, lo]) => xy(la, lo));
  const acum = [0];
  for (let i = 1; i < p.length; i++) acum.push(acum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const escala = acum[acum.length - 1] > 0 && distancia ? distancia / acum[acum.length - 1] : 1;
  return { p, acum: acum.map((a) => a * escala) };
}

/**
 * Cajas que cubren la ruta: un trozo de unos 4 km cada una, justo lo que
 * ocupa (la consulta las amplía con la distancia de cada tipo).
 * { s, w, n, e, desde, hasta }.
 */
export function cajas(trazado, distancia, largo = LARGO_CAJA) {
  if (trazado.length < 2) return [];
  const { acum } = acumulada(trazado, distancia);
  const res = [];
  let ini = 0;
  for (let i = 1; i < trazado.length; i++) {
    if (acum[i] - acum[ini] < largo && i < trazado.length - 1) continue;
    let s = 90, n = -90, w = 180, e = -180;
    for (let k = ini; k <= i; k++) {
      const [la, lo] = trazado[k];
      if (la < s) s = la;
      if (la > n) n = la;
      if (lo < w) w = lo;
      if (lo > e) e = lo;
    }
    res.push({ s, w, n, e, desde: Math.round(acum[ini]), hasta: Math.round(acum[i]) });
    ini = i;
  }
  return res;
}

/** Las cajas en grupos, uno por consulta. */
export function grupos(lista, tam = CAJAS_POR_CONSULTA) {
  // del mismo tamaño: 11 cajas son 6 + 5, no 10 + 1
  const n = Math.max(1, Math.ceil(lista.length / tam));
  const res = [];
  for (let k = 0; k < n; k++) res.push(lista.slice(Math.round((k * lista.length) / n), Math.round(((k + 1) * lista.length) / n)));
  return res.filter((g) => g.length);
}

/** Una caja ampliada m metros (más 20 de margen) a cada lado, para Overpass. */
function ampliada(c, m) {
  const dLat = (m + 20) / 111320;
  const dLon = (m + 20) / (111320 * Math.cos(rad((c.s + c.n) / 2)));
  const f = (x) => x.toFixed(5);
  return `(${f(c.s - dLat)},${f(c.w - dLon)},${f(c.n + dLat)},${f(c.e + dLon)})`;
}

/**
 * Los filtros de las búsquedas pedidas ([{ tipo, radio }]), juntos por
 * distancia: los "amenity" de varios tipos a la misma distancia van en uno.
 * [{ radio, filtros: [...] }]
 */
export function filtrosPorRadio(pedidos) {
  const porRadio = new Map();
  for (const { tipo, radio } of pedidos) {
    const b = BUSQUEDAS[tipo];
    if (!b) continue;
    if (!porRadio.has(radio)) porRadio.set(radio, { amenity: [], shop: [], otros: [] });
    const g = porRadio.get(radio);
    g.amenity.push(...(b.amenity || []));
    g.shop.push(...(b.shop || []));
    g.otros.push(...(b.otros || []));
  }
  return [...porRadio].map(([radio, g]) => ({
    radio,
    filtros: [
      g.amenity.length ? `["amenity"~"^(${g.amenity.join("|")})$"]` : "",
      g.shop.length ? `["shop"~"^(${g.shop.join("|")})$"]` : "",
      ...g.otros,
    ].filter(Boolean),
  }));
}

/** La consulta de Overpass para un grupo de cajas y las búsquedas pedidas. */
export function consulta(grupo, pedidos) {
  const lineas = [];
  for (const c of grupo) {
    for (const { radio, filtros } of filtrosPorRadio(pedidos)) {
      const caja = ampliada(c, radio);
      for (const filtro of filtros) lineas.push(`  nwr${filtro}${caja};`);
    }
  }
  // timeout y maxsize bajos: el servidor admite antes las consultas pequeñas
  return `[out:json][timeout:${opciones.timeout}][maxsize:67108864];\n(\n${lineas.join("\n")}\n);\nout tags center qt;`;
}

/**
 * Situa los elementos en la ruta: el punto mas cercano del trazado, su
 * kilometro (escalado a la distancia de la ruta, la del perfil) y a cuantos
 * metros queda del camino. Los que caen fuera de la distancia de su tipo
 * ("radios": { tipo: m }) o de un tipo no pedido se descartan (las cajas
 * traen tambien lo que queda en sus esquinas).
 */
export function situar(elementos, trazado, distancia, radios) {
  if (trazado.length < 2) return [];
  const xy = proyector(trazado[0][0]);
  const { p, acum } = acumulada(trazado, distancia);
  const res = [];
  for (const e of elementos) {
    const lat = e.lat !== undefined ? e.lat : e.center && e.center.lat;
    const lon = e.lon !== undefined ? e.lon : e.center && e.center.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const c = clasificar(e.tags);
    if (!c) continue;
    const radio = radios[BUSQUEDA_DE[c.cat]];
    if (!radio) continue;
    const [x, y] = xy(lat, lon);
    // cada vez que la ruta pasa cerca (ida y vuelta, o salida y llegada en el
    // mismo sitio) es una pasada: el tramo mas cercano de cada una
    const limite = radio + 5;
    const pasos = [];
    let actual = null;
    for (let i = 1; i < p.length; i++) {
      const [x1, y1] = p[i - 1], [x2, y2] = p[i];
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      let t = l2 ? ((x - x1) * dx + (y - y1) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      const m = acum[i - 1] + t * (acum[i] - acum[i - 1]);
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
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Ajustes de la red. El script semanal (src/osm-rutas.mjs) se identifica, da
 * más tiempo a cada consulta y anota cada una en "alConsultar"; el navegador
 * usa lo de por defecto.
 */
export const opciones = { cabeceras: {}, timeout: TIMEOUT_OVERPASS, espera: ESPERA_CONSULTA, alConsultar: null };

/** Lo que dice una página de error de Overpass (viene en HTML aunque se pida JSON). */
export function textoDeError(html) {
  const texto = String(html).replace(/<head[\s\S]*?<\/head>/i, " ").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const i = texto.search(/error|remark|runtime|rate|timeout|busy/i);
  return texto.slice(Math.max(0, i), Math.max(0, i) + 240);
}

/** Una consulta a un servidor: los elementos, o un ErrorCerca. */
async function pedir(servidor, grupo, pedidos, senal) {
  const control = new AbortController();
  const cortar = () => control.abort();
  if (senal) senal.addEventListener("abort", cortar, { once: true });
  const plazo = setTimeout(cortar, opciones.espera);
  const t0 = Date.now();
  const anotar = (estado, motivo) => { if (opciones.alConsultar) opciones.alConsultar({ servidor, cajas: grupo.length, estado, motivo, ms: Date.now() - t0 }); };
  try {
    let r;
    try {
      r = await fetch(servidor, {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }, opciones.cabeceras),
        body: "data=" + encodeURIComponent(consulta(grupo, pedidos)),
        signal: control.signal,
      });
    } catch (e) {
      if (senal && senal.aborted) throw new ErrorCerca("cancelado");
      const motivo = e && e.name === "AbortError" ? "tiempo" : "red";
      anotar(0, motivo + (motivo === "red" && e && e.message ? ` (${e.message})` : ""));
      throw new ErrorCerca(motivo);
    }
    const fallo = (motivo) => { anotar(r.status, motivo); return new ErrorCerca(motivo, r.status); };
    if (r.status === 429 || r.status === 503) throw fallo("ocupado");
    if (r.status === 504 || r.status === 502) throw fallo("tiempo");
    if (!r.ok) throw fallo("servidor");
    let datos, texto = "";
    try { texto = await r.text(); datos = JSON.parse(texto); }
    catch (e) { throw fallo("servidor: no es JSON (" + (r.headers.get("content-type") || "?") + ") «" + textoDeError(texto) + "»"); }
    // si se pasa de tiempo o de memoria contesta 200 con un aviso y datos a medias
    if (datos.remark && /timed out|timeout|out of memory|runtime error/i.test(datos.remark)) throw fallo("tiempo");
    anotar(r.status, "bien");
    return datos.elements || [];
  } finally {
    clearTimeout(plazo);
    if (senal) senal.removeEventListener("abort", cortar);
  }
}

/**
 * Un grupo de cajas. Primero se prueba otro servidor (lo normal es que uno
 * esté saturado): la lista "servidores" es viva y el que contesta se queda el
 * primero para las siguientes. Si todos se pasan de tiempo, el grupo se parte
 * y el tamaño que funciona se recuerda para el resto ("ctx.limite"), hasta un
 * mínimo de 3 cajas.
 */
async function pedirGrupo(grupo, ctx, senal) {
  if (grupo.length > ctx.limite) {
    const res = [];
    for (let i = 0; i < grupo.length; i += ctx.limite) res.push(...(await pedirGrupo(grupo.slice(i, i + ctx.limite), ctx, senal)));
    return res;
  }
  const errores = [];
  for (let intento = 0; intento < ctx.servidores.length; intento++) {
    try {
      return await pedir(ctx.servidores[0], grupo, ctx.pedidos, senal);
    } catch (e) {
      if (e.motivo === "cancelado") throw e;
      errores.push(e);
      ctx.servidores.push(ctx.servidores.shift());
      if (e.motivo === "ocupado" && intento < ctx.servidores.length - 1) await esperar(1500);
    }
  }
  if (errores.every((e) => e.motivo === "tiempo") && grupo.length > MIN_CAJAS) {
    ctx.limite = Math.max(MIN_CAJAS, Math.ceil(grupo.length / 2));
    return pedirGrupo(grupo, ctx, senal);
  }
  throw errores.find((e) => e.motivo === "tiempo") || errores[0];
}

/**
 * Descarga lo que hay cerca de toda la ruta: los elementos de OpenStreetMap
 * sin situar. Las consultas van de dos en dos, cada una empezando por un
 * servidor distinto. "alTramo(elementos)" se llama con lo de cada consulta
 * según llega y "alAvanzar(hechas, total)" al terminar cada una. Si un tramo
 * no sale con ningún servidor, sigue con el resto y lo devuelve en "fallos"
 * ({ desde, hasta } en metros); si fallan dos y no ha salido ninguno, no
 * insiste con los demás.
 */
export async function descargar({ trazado, distancia, pedidos, senal, alAvanzar, alTramo, paralelo = PARALELO, reintentos = 0, esperaReintento = 30000 }) {
  const gs = grupos(cajas(trazado, distancia));
  const comun = { limite: CAJAS_POR_CONSULTA, bien: 0, mal: 0, hechas: 0 };
  const recibidos = [];
  const fallos = [];
  let siguiente = 0, ultimoError = null;
  async function trabajador(k) {
    const servidores = SERVIDORES.slice(k % SERVIDORES.length).concat(SERVIDORES.slice(0, k % SERVIDORES.length));
    // el tamaño que funciona se comparte entre los dos
    const ctx = { servidores, pedidos, get limite() { return comun.limite; }, set limite(v) { comun.limite = Math.min(comun.limite, v); } };
    while (siguiente < gs.length) {
      const i = siguiente++;
      const tramo = { desde: gs[i][0].desde, hasta: gs[i][gs[i].length - 1].hasta };
      if (comun.mal >= 2 && !comun.bien) fallos.push(tramo);
      else {
        try {
          const el = await pedirGrupo(gs[i], ctx, senal);
          comun.bien++;
          recibidos.push(...el);
          if (alTramo) alTramo(el);
        } catch (e) {
          if (e.motivo === "cancelado") throw e;
          ultimoError = e;
          comun.mal++;
          fallos.push(tramo);
        }
      }
      comun.hechas++;
      if (alAvanzar) alAvanzar(comun.hechas, gs.length);
    }
  }
  if (alAvanzar) alAvanzar(0, gs.length);
  await Promise.all(Array.from({ length: Math.min(paralelo, gs.length) }, (_, k) => trabajador(k)));
  // el script semanal vuelve a por los tramos que fallaron, dejando descansar a los servidores
  for (let vuelta = 0; vuelta < reintentos && fallos.length; vuelta++) {
    await esperar(esperaReintento * (vuelta + 1));
    const pendientes = fallos.splice(0);
    const ctx = { servidores: SERVIDORES.slice(), pedidos, get limite() { return comun.limite; }, set limite(v) { comun.limite = Math.min(comun.limite, v); } };
    for (const tramo of pendientes) {
      const g = gs.find((x) => x[0].desde === tramo.desde);
      try {
        const el = await pedirGrupo(g, ctx, senal);
        recibidos.push(...el);
        if (alTramo) alTramo(el);
      } catch (e) {
        if (e.motivo === "cancelado") throw e;
        ultimoError = e;
        fallos.push(tramo);
      }
    }
  }
  if (gs.length && fallos.length === gs.length) throw ultimoError || new ErrorCerca("servidor");
  // tramos fallidos seguidos, juntos
  fallos.sort((a, b) => a.desde - b.desde);
  const juntos = [];
  for (const f of fallos) {
    const u = juntos[juntos.length - 1];
    if (u && u.hasta === f.desde) u.hasta = f.hasta;
    else juntos.push(Object.assign({}, f));
  }
  return { elementos: unicos(recibidos), fallos: juntos };
}

/** Un elemento puede salir en dos cajas: una vez cada uno. */
function unicos(lista) {
  const vistos = new Set();
  return lista.filter((e) => (vistos.has(e.type + e.id) ? false : vistos.add(e.type + e.id)));
}

/** Los elementos situados en la ruta, cada tipo a su distancia, y sin repetidos. */
export function deElementos(elementos, trazado, distancia, pedidos, yaEnRuta) {
  const radios = Object.fromEntries(pedidos.map((q) => [q.tipo, q.radio]));
  return sinRepetir(situar(unicos(elementos), trazado, distancia, radios), yaEnRuta);
}

/**
 * Busca a lo largo de toda la ruta y devuelve los sitios ya situados.
 * "alParcial(sitios)" recibe lo encontrado hasta el momento, consulta a
 * consulta, para enseñarlo sin esperar al final.
 */
export async function buscar({ trazado, distancia, pedidos, yaEnRuta, senal, alAvanzar, alParcial, paralelo }) {
  const llegados = [];
  const { elementos, fallos } = await descargar({
    trazado, distancia, pedidos, senal, alAvanzar, paralelo,
    alTramo: alParcial ? (el) => { llegados.push(...el); alParcial(deElementos(llegados, trazado, distancia, pedidos, yaEnRuta)); } : null,
  });
  return { sitios: deElementos(elementos, trazado, distancia, pedidos, yaEnRuta), fallos };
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
    case "ocupado": return "Los servidores de OpenStreetMap están ocupados. Prueba otra vez dentro de un minuto.";
    case "tiempo": return "Los servidores de OpenStreetMap han tardado demasiado en contestar. Prueba otra vez dentro de un rato.";
    case "red": return "No se ha podido conectar con OpenStreetMap. ¿Tienes conexión?";
    default: return "OpenStreetMap ha devuelto un error" + (e && e.estado ? ` (${e.estado})` : "") + ". Prueba otra vez dentro de un rato.";
  }
}

// ------------------------------------------------------------- cache
/** Una huella corta de la ruta, para la cache. */
export function huella(trazado, distancia) {
  const n = trazado.length;
  const muestra = [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), n - 1].map((i) => trazado[i].map((x) => x.toFixed(4)).join(","));
  return [Math.round(distancia), n, ...muestra].join("|");
}
/** La clave de un tipo a una distancia en una ruta. */
export const claveDe = (ruta, tipo, radio) => `${ruta}#${tipo}@${radio}`;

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
  // las de versiones anteriores (sin "#tipo@") ya no sirven
  const resto = leerCache().filter((x) => x.clave !== clave && /#\w+@\d+$/.test(x.clave) && ahora - x.fecha < DIAS_CACHE * 86400000);
  const lista = [{ clave, fecha: ahora, sitios }, ...resto].slice(0, MAX_CACHE);
  try { localStorage.setItem(CLAVE_CACHE, JSON.stringify(lista)); } catch (e) {
    try { localStorage.setItem(CLAVE_CACHE, JSON.stringify(lista.slice(0, 1))); } catch (e2) {}
  }
}

/** Borra la cache (botón «Olvidar» del planificador). */
export function olvidar() {
  try { localStorage.removeItem(CLAVE_CACHE); } catch (e) {}
}

// ------------------------------------------------------------ horarios
// La etiqueta opening_hours de OpenStreetMap, en sus formas habituales:
// "24/7", "Mo-Fr 08:00-14:00,17:00-20:00; Sa 09:00-13:00; Su off",
// "08:00-22:00", días sueltos o en rango (también "Fr-Mo"), horas que pasan
// de medianoche ("22:00-02:00") y reglas posteriores que corrigen a las de
// antes para sus días. Lo que no se entiende (meses, semanas, festivos con
// horario propio, salida del sol, comentarios...) da null: mejor no decir
// nada que decir algo mal. Los festivos ("PH") no se pueden saber: sus
// reglas se ignoran.
const DIAS_OSM = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Las reglas de un horario, o null si no se entiende. [{ dias: [0..6] | null, tramos: [[ini, fin]] en minutos, suma }] */
export function leerHorario(texto) {
  const t = String(texto || "").trim();
  if (!t) return null;
  if (t === "24/7") return [{ dias: null, tramos: [[0, 1440]] }];
  if (/\|\||"|\[|\]|sunrise|sunset|dawn|dusk|week|easter|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\d{4}/.test(t)) return null;
  const reglas = [];
  // ";" separa reglas que corrigen a las de antes; ", " tras una hora y antes
  // de un día ("…20:00, Sa-Su 09:00-14:00") añade una regla que suma a las de antes
  const trozos = [];
  for (const r of t.split(";")) r.split(/(?<=\d)\s*,\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b)/).forEach((x, i) => trozos.push({ texto: x, suma: i > 0 }));
  for (const { texto: crudo, suma } of trozos) {
    const r = crudo.trim();
    if (!r) continue;
    const m = r.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)?\s*(.*)$/);
    if (!m) return null;
    let dias = null;
    if (m[1]) {
      const partes = m[1].split(/\s*,\s*/);
      const normales = partes.filter((x) => !/^(PH|SH)$/.test(x));
      // una regla solo de festivos o vacaciones: no se puede saber, fuera
      if (!normales.length) continue;
      dias = [];
      for (const p of normales) {
        const [a, b] = p.split("-").map((d) => DIAS_OSM.indexOf(d));
        if (b === undefined) dias.push(a);
        else for (let d = a; ; d = (d + 1) % 7) { dias.push(d); if (d === b) break; }
      }
    }
    const resto = m[2].trim();
    let tramos;
    if (/^(off|closed)$/i.test(resto)) tramos = [];
    else if (/^open$/i.test(resto)) tramos = [[0, 1440]];
    else {
      if (!resto) return null;
      tramos = [];
      for (const h of resto.split(/\s*,\s*/)) {
        const x = h.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?$/);
        if (!x) return null;
        const ini = +x[1] * 60 + +x[2], fin = +x[3] * 60 + +x[4];
        if (ini > 1440 || fin > 48 * 60 || +x[2] > 59 || +x[4] > 59) return null;
        tramos.push([ini, fin]);
      }
    }
    reglas.push({ dias, tramos, suma });
  }
  return reglas.length ? reglas : null;
}

/** Día de la semana (0 = lunes) y minuto del día de un instante, en una zona horaria. */
const relojes = new Map();
function relojEn(ms, zona) {
  // crear el formateador cuesta: uno por zona
  if (!relojes.has(zona)) relojes.set(zona, new Intl.DateTimeFormat("en-GB", { timeZone: zona, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  const partes = relojes.get(zona).formatToParts(new Date(ms));
  const v = (k) => partes.find((p) => p.type === k).value;
  return { dia: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(v("weekday")), minuto: +v("hour") * 60 + +v("minute") };
}

/** Los tramos de un día: los de la última regla que lo nombra (o que vale para todos), más las que suman. */
function tramosDelDia(reglas, dia) {
  let res = null;
  for (const r of reglas) if (!r.dias || r.dias.includes(dia)) res = r.suma ? (res || []).concat(r.tramos) : r.tramos;
  return res || [];
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/**
 * Si un sitio está abierto a una hora (ms): { estado: "abierto" } ,
 * { estado: "cerrado", abre: "17:00" | null (ese día ya no) } o
 * { estado: "desconocido" } si no hay horario o no se entiende.
 */
const leidos = new Map();
export function abiertoA(horario, ms, zona = "Europe/Madrid") {
  if (!leidos.has(horario)) leidos.set(horario, leerHorario(horario));
  const reglas = leidos.get(horario);
  if (!reglas || !Number.isFinite(ms)) return { estado: "desconocido" };
  const { dia, minuto } = relojEn(ms, zona);
  const hoy = tramosDelDia(reglas, dia);
  const ayer = tramosDelDia(reglas, (dia + 6) % 7);
  for (const [ini, fin] of hoy) {
    // "22:00-02:00": hoy desde las 22; "08:00-24:00" hasta medianoche
    if (fin > ini ? minuto >= ini && minuto < Math.min(fin, 1440) : minuto >= ini) return { estado: "abierto" };
  }
  // lo que viene de anoche: "22:00-02:00" o "18:00-26:00" del día anterior
  for (const [ini, fin] of ayer) {
    const hasta = fin < ini ? fin : fin > 1440 ? fin - 1440 : -1;
    if (minuto < hasta) return { estado: "abierto" };
  }
  const luego = hoy.map(([ini]) => ini).filter((ini) => ini > minuto).sort((a, b) => a - b)[0];
  return { estado: "cerrado", abre: luego !== undefined ? hhmm(luego) : null };
}
