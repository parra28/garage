// El Garaje - plantillas HTML.
//
// El fondo es un tablero perforado y el contenido cuelga de el en paneles de
// tamanos desiguales. Dos colores con funcion: azul de plano para la bici,
// laton para el gimnasio. Nunca decoran.
//
// Dos usos mandan sobre todo lo demas:
//   - el gimnasio se mira en el movil, entre series: animacion grande,
//     numeros grandes y la teoria plegada;
//   - en una ruta lo primero es descargar el GPX y saber como es.

import { esc, markdown } from "./content.mjs";
import { TIPOS_PUNTO } from "./puntos.mjs";
import { analizarVideo } from "./video.mjs";
import { TIPOS_BICI, TIPOS_RECORRIDO, DIFICULTADES, km, entero, decimal, duracion, fechaLarga } from "./formato.mjs";

const SITIO = "El Garaje";
const HOST = "https://parra28.github.io";

const FUENTES = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..700&family=Gochi+Hand&display=swap" rel="stylesheet">`;

export const LEAFLET = `<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>`;

// --------------------------------------------------------------- silueta

// rampa: más de este % medido sobre al menos estos metros
const RAMPA = 8;
const RAMPA_MEDIDA = 200;

/** El perfil con un punto más (interpolado) donde empieza y acaba cada subida, para cortar justo ahí. */
function cortarEnSubidas(validos, subidas) {
  const cortes = [...new Set(subidas.flatMap((x) => [x.inicio, x.fin]))].sort((a, b) => a - b);
  const res = [];
  let c = 0;
  for (let i = 0; i < validos.length; i++) {
    const p = validos[i];
    while (c < cortes.length && i > 0 && cortes[c] < p[0]) {
      const q = validos[i - 1];
      if (cortes[c] > q[0]) {
        const t = (cortes[c] - q[0]) / (p[0] - q[0]);
        const extra = p.slice();
        extra[0] = cortes[c];
        extra[1] = q[1] + (p[1] - q[1]) * t;
        res.push(extra);
      }
      c++;
    }
    while (c < cortes.length && i === 0 && cortes[c] <= p[0]) c++;
    res.push(p);
  }
  return res;
}

/** Color de una subida en la franja y en la lista: oscura, o negra si de media pasa del 8 %. */
const bandaSubida = (media) => (media >= RAMPA ? 3 : 2);

/** Paso redondo para las lineas de altitud: como mucho cuatro lineas. */
function pasoAltitud(rango) {
  for (const p of [25, 50, 100, 200, 250, 500, 1000]) if (rango / p <= 4) return p;
  return 2000;
}

/**
 * El perfil de altimetria como silueta maciza. En la ficha (hero) la silueta
 * se parte en tramos por pendiente, que es lo que de verdad dice como es una
 * ruta, y lleva lineas de altitud y la regla de kilometros.
 */
export function silueta(perfil, { puntos = [], subidas = [], hero = false, clase = "" } = {}) {
  const W = 1000;
  const H = 240;
  const validos = perfil.filter((p) => p[1] !== null && p[1] !== undefined);
  if (validos.length < 2) return "";
  const dTotal = perfil[perfil.length - 1][0];
  const eles = validos.map((p) => p[1]);
  const techo = Math.max(...eles);
  const suelo = Math.min(...eles);
  const rango = Math.max(40, techo - suelo);
  const base = suelo - rango * 0.28;
  const alto = techo + rango * 0.12;
  const X = (d) => (d / dTotal) * W;
  const Y = (e) => H - ((e - base) / (alto - base)) * H;
  const xy = (p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`;

  if (!hero) {
    const d = `M0,${H} ` + validos.map((p) => `L${xy(p)}`).join(" ") + ` L${W},${H} Z`;
    return `<svg class="silueta${clase ? ` ${clase}` : ""}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  // El sombreado dice lo mismo que las subidas detectadas (gpx.mjs): fuera de
  // ellas, claro; dentro, oscuro, y negro donde la pendiente pasa del 8 % al
  // menos 200 m seguidos (las rampas). Antes se sombreaba por pendiente con su
  // propio suavizado y no casaba: subidas enteras en claro (los trozos cortos
  // de una subida irregular se borraban) y rampas sueltas en oscuro.
  const conCortes = cortarEnSubidas(validos, subidas);
  validos.length = 0;
  validos.push(...conCortes);
  const enSubida = (a, b) => subidas.some((x) => (a + b) / 2 > x.inicio && (a + b) / 2 < x.fin);
  const bandas = validos.map((p, i) => (i > 0 && enSubida(validos[i - 1][0], p[0]) ? 2 : 1));
  // pendiente de cada tramo dentro de una subida, sobre 200 m como poco
  for (let i = 1; i < validos.length; i++) {
    if (bandas[i] !== 2) continue;
    let a = i - 1, b = i;
    while (validos[b][0] - validos[a][0] < RAMPA_MEDIDA && (a > 0 || b < validos.length - 1)) {
      if (a > 0 && bandas[a] === 2) a--;
      else if (b < validos.length - 1 && bandas[b + 1] === 2) b++;
      else break;
    }
    const dd = validos[b][0] - validos[a][0];
    if (dd > 0 && ((validos[b][1] - validos[a][1]) / dd) * 100 >= RAMPA) bandas[i] = 3;
  }
  // rampas de menos de 200 m: subida normal
  for (let i = 1; i < validos.length; ) {
    if (bandas[i] !== 3) { i++; continue; }
    let k = i;
    while (k < validos.length && bandas[k] === 3) k++;
    if (validos[k - 1][0] - validos[i - 1][0] < RAMPA_MEDIDA) for (let q = i; q < k; q++) bandas[q] = 2;
    i = k;
  }

  // tramos seguidos con la misma banda de pendiente, cada uno su poligono
  const tramos = [];
  let actual = null;
  for (let i = 1; i < validos.length; i++) {
    const b = bandas[i];
    if (!actual || actual.b !== b) {
      actual = { b, pts: [validos[i - 1]] };
      tramos.push(actual);
    }
    actual.pts.push(validos[i]);
  }
  const relleno = tramos
    .map((t) => {
      const x0 = X(t.pts[0][0]).toFixed(1);
      const x1 = X(t.pts[t.pts.length - 1][0]).toFixed(1);
      return `<path class="pend-${t.b}" d="M${x0},${H} ${t.pts.map((p) => `L${xy(p)}`).join(" ")} L${x1},${H} Z"/>`;
    })
    .join("");

  const paso = pasoAltitud(alto - base);
  const niveles = [];
  for (let e = Math.ceil(base / paso) * paso; e < alto; e += paso) {
    if (Y(e) > 14 && Y(e) < H - 10) niveles.push(e);
  }
  const lineasAlt = niveles
    .map((e) => `<line x1="0" x2="${W}" y1="${Y(e).toFixed(1)}" y2="${Y(e).toFixed(1)}"/>`)
    .join("");
  const etiquetasAlt = niveles
    .map((e) => `<span style="top:${((Y(e) / H) * 100).toFixed(2)}%">${entero(e)} m</span>`)
    .join("");

  const kmTotal = dTotal / 1000;
  const pasoKm = kmTotal > 100 ? 20 : kmTotal > 40 ? 10 : kmTotal > 15 ? 5 : 2;
  const marcas = [];
  for (let k = pasoKm; k < kmTotal; k += pasoKm) marcas.push(k);

  const cortes = puntos
    .map((pt) => {
      const x = X(Math.min(pt.metros, dTotal));
      return `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${H}"><title>${esc(
        `${pt.etiqueta}, km ${decimal(pt.km)}`
      )}</title></line>`;
    })
    .join("");

  const etiquetas = puntos
    .map((pt) => {
      const pos = Math.min(pt.metros, dTotal) / dTotal;
      return `<span class="corte-etiqueta${pos > 0.8 ? " al-final" : ""}" style="left:${(pos * 100).toFixed(
        3
      )}%">${esc(pt.etiqueta)}, km ${decimal(pt.km)}</span>`;
    })
    .join("");

  const regla = marcas
    .map((k) => `<span class="marca-km" style="left:${(((k * 1000) / dTotal) * 100).toFixed(3)}%"><i></i><b>${entero(k)}</b></span>`)
    .join("");

  // Franja de subidas bajo el perfil: cada subida, con su numero, en su
  // tramo de kilometros. Si dos numeros caen muy juntos, el segundo baja una
  // fila para que no se pisen.
  let filasFranja = 0;
  const FILAS = 3;
  const ultimoCentro = Array(FILAS).fill(-Infinity);
  const durezas = subidas.map((x) => x.desnivel * x.media);
  const iDura = subidas.length > 1 ? durezas.indexOf(Math.max(...durezas)) : -1;
  const franja = subidas
    .map((x, i) => {
      const izq = (x.inicio / dTotal) * 100;
      const ancho = Math.max(0.4, ((x.fin - x.inicio) / dTotal) * 100);
      const centro = izq + ancho / 2;
      // la primera fila libre; si no hay ninguna, la que tenga el numero mas lejos
      let fila = ultimoCentro.findIndex((c) => centro - c >= 5.5);
      if (fila < 0) fila = ultimoCentro.indexOf(Math.min(...ultimoCentro));
      ultimoCentro[fila] = centro;
      filasFranja = Math.max(filasFranja, fila + 1);
      return `<button type="button" class="subida-tramo fila-${fila}${i === iDura ? " es-la-dura" : ""}" data-inicio="${Math.round(x.inicio)}" data-fin="${Math.round(x.fin)}"
        style="left:${izq.toFixed(3)}%;width:${ancho.toFixed(3)}%"
        aria-label="Subida ${i + 1}: km ${decimal(x.inicio / 1000)} a ${decimal(x.fin / 1000)}, +${entero(x.desnivel)} m al ${decimal(x.media)} %. Ver en el mapa"
        title="Subida ${i + 1} · km ${decimal(x.inicio / 1000)} → ${decimal(x.fin / 1000)} · +${entero(x.desnivel)} m · ${decimal(x.media)} %"><i class="pend-${bandaSubida(
        x.media
      )}"></i><b>${i + 1}</b></button>`;
    })
    .join("");

  return `<div class="perfil-caja">
  <div class="hero-etiquetas">${etiquetas}</div>
  <div class="perfil-lienzo">
    <svg id="perfil" class="silueta hero" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"
      role="img" aria-label="Perfil de altimetría, de ${entero(suelo)} a ${entero(techo)} metros a lo largo de ${decimal(kmTotal)} kilómetros"
      data-dtotal="${dTotal}" data-base="${base.toFixed(2)}" data-alto="${alto.toFixed(2)}" data-h="${H}" data-w="${W}">
      <g class="rejilla-alt">${lineasAlt}</g>
      ${relleno}
      <rect id="perfil-subida" class="perfil-subida" x="0" y="0" width="0" height="${H}" hidden/>
      <g class="cortes">${cortes}</g>
      <line id="perfil-cruz" class="perfil-cruz" x1="0" y1="0" x2="0" y2="${H}" hidden/>
      <circle id="perfil-punto" class="perfil-punto" r="5" hidden/>
    </svg>
    <div class="eje-alt" aria-hidden="true">${etiquetasAlt}</div>
  </div>
  ${subidas.length ? `<div class="hero-subidas filas-${filasFranja}" aria-label="Subidas de la ruta">${franja}</div>` : ""}
  <div class="hero-regla">${regla}</div>
  <div class="perfil-leyenda" aria-hidden="true">
    <span><i class="pend-1"></i>Sin subida</span>
    <span><i class="pend-2"></i>Subida</span>
    <span><i class="pend-3"></i>Rampa de más del 8 %</span>
  </div>
  <div id="perfil-globo" class="globo" hidden></div>
</div>`;
}

/**
 * El trazado de la ruta dibujado en el build, sobre fondo liso. Sin teselas:
 * la tarjeta cuenta la forma de la ruta y la portada no pide nada a nadie.
 */
function trazadoSvg(trazado, maximo = 260) {
  if (!trazado || trazado.length < 2) return "";
  const paso = Math.max(1, Math.ceil(trazado.length / maximo));
  const pts = [];
  for (let i = 0; i < trazado.length; i += paso) pts.push(trazado[i]);
  pts.push(trazado[trazado.length - 1]);

  const latMedia = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const k = Math.cos((latMedia * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k);
  const ys = pts.map((p) => -p[0]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const ancho = Math.max(maxX - minX, 1e-6);
  const alto = Math.max(maxY - minY, 1e-6);
  const escala = 1000 / Math.max(ancho, alto);
  const margen = 70;
  const W = ancho * escala + margen * 2;
  const H = alto * escala + margen * 2;
  const P = (i) => `${((xs[i] - minX) * escala + margen).toFixed(1)},${((ys[i] - minY) * escala + margen).toFixed(1)}`;
  const d = "M" + pts.map((_, i) => P(i)).join("L");
  const [sx, sy] = P(0).split(",");

  return `<svg class="trazado" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <path class="trazado-borde" d="${d}"/><path class="trazado-linea" d="${d}"/>
    <circle class="trazado-salida" cx="${sx}" cy="${sy}" r="16"/>
  </svg>`;
}

/** Trazado reducido para el mapa de cada tarjeta, que se monta en el navegador. */
function trazadoMini(trazado, maximo = 170) {
  if (!trazado || trazado.length === 0) return [];
  const paso = Math.max(1, Math.ceil(trazado.length / maximo));
  const r4 = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  const out = [];
  for (let i = 0; i < trazado.length; i += paso) out.push(r4(trazado[i]));
  out.push(r4(trazado[trazado.length - 1]));
  return out;
}

/** Datos y scripts de los mapas de las tarjetas de ruta. */
export function scriptsMapas(rutas, base, ver) {
  if (!rutas.length) return "";
  const datos = {};
  for (const r of rutas) datos[r.slug] = trazadoMini(r.trazado);
  return `${LEAFLET}
<script type="application/json" id="datos-mapas">${JSON.stringify(datos).replace(/</g, "\\u003c")}</script>
<script src="${base}assets/minimapas.js${ver ? `?v=${ver}` : ""}"></script>`;
}

// ---------------------------------------------------------------- piezas

export function dato(valor, unidad, etiqueta, { grande = false } = {}) {
  if (valor === null || valor === undefined || valor === "") return "";
  return `<div class="dato${grande ? " grande" : ""}"><b>${valor}${
    unidad ? `<small>${esc(unidad)}</small>` : ""
  }</b><span>${esc(etiqueta)}</span></div>`;
}

function tiempos(r) {
  if (r.tiempoMovimiento) {
    return [
      { etiqueta: "En movimiento", valor: duracion(r.tiempoMovimiento) },
      { etiqueta: "Tiempo total", valor: duracion(r.tiempoTotal) || "—" },
    ];
  }
  return [{ etiqueta: "Tiempo estimado", valor: duracion(r.tiempoEstimado) }];
}

function tipoBici(r) {
  const b = TIPOS_BICI[r.bici];
  if (!b) return "";
  return `<span class="tipo tipo-${esc(r.bici)}">${
    b.icono ? `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">${b.icono}</svg>` : ""
  }${esc(b.etiqueta)}</span>`;
}

/** Lugar y forma de la ruta, en lenguaje llano. */
function lugarRuta(r) {
  const partes = [r.zona, TIPOS_RECORRIDO[r.tipoRecorrido]];
  if (r.dificultad) partes.push(DIFICULTADES[r.dificultad].toLowerCase());
  return esc(partes.filter(Boolean).join(", "));
}

// ------------------------------------------------------------- esqueleto

/** Una nota escrita a mano, como las de un cuaderno de rutas. */
export function nota(texto, { clase = "" } = {}) {
  return `<p class="nota${clase ? ` ${clase}` : ""}">${esc(texto)}<svg class="nota-flecha" viewBox="0 0 60 34" aria-hidden="true"><path d="M3 6c14 2 30 6 40 16m0 0-1-9m1 9-9-1"/></svg></p>`;
}

export function layout({ base, titulo, descripcion, seccion = "", contenido, scripts = "", imagen = "", ver = "", clase = "", bruto = false }) {
  const v = ver ? `?v=${ver}` : "";
  const marca = (s) => (seccion === s ? ' aria-current="page"' : "");
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo === SITIO ? SITIO : `${titulo} · ${SITIO}`)}</title>
<meta name="description" content="${esc(descripcion)}">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descripcion)}">
<meta property="og:type" content="website">
${imagen ? `<meta property="og:image" content="${esc(imagen)}">\n<meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="theme-color" content="#f5f3ec">
${FUENTES}
<link rel="stylesheet" href="${base}assets/styles.css${v}">
<link rel="icon" href="${base}assets/icono.svg${v}" type="image/svg+xml">
<link rel="icon" href="${base}assets/icono-32.png${v}" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${base}assets/icono-180.png${v}">
<link rel="manifest" href="${base}manifest.webmanifest${v}">
<meta name="apple-mobile-web-app-title" content="${SITIO}">
</head>
<body${clase ? ` class="${clase}"` : ""}>
<a class="salto" href="#principal">Ir al contenido</a>
<header class="barra">
  <div class="caja barra-fila">
    <a class="marca" href="${base}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 21.5V12a9.5 9.5 0 0 1 19 0v9.5h-6V12a3.5 3.5 0 0 0-7 0v9.5z"/></svg>${SITIO}</a>
    <nav class="navega">
      <a href="${base}rutas/"${marca("rutas")}>Rutas</a>
      <a href="${base}planificar/"${marca("planificar")}>Planificar</a>
      <a href="${base}gimnasio/"${marca("gimnasio")}>Gimnasio</a>
    </nav>
  </div>
</header>
<main id="principal">${bruto ? contenido : `<div class="caja">
${contenido}
</div>`}</main>
<footer class="cierre">
  <div class="caja">
    <div class="cierre-fila">
      <div>
        <p class="nota nota-clara">Hasta la próxima salida</p>
        <a class="marca marca-grande" href="${base}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 21.5V12a9.5 9.5 0 0 1 19 0v9.5h-6V12a3.5 3.5 0 0 0-7 0v9.5z"/></svg>${SITIO}</a>
      </div>
      <nav class="cierre-enlaces" aria-label="Secciones">
        <a href="${base}rutas/">Rutas</a>
        <a href="${base}planificar/">Planificar</a>
        <a href="${base}gimnasio/">Gimnasio</a>
      </nav>
    </div>
    <p class="cierre-legal">Mapas © colaboradores de OpenStreetMap. Animaciones de free-exercise-db, de dominio público.</p>
  </div>
</footer>
${scripts}
</body>
</html>
`;
}

// ------------------------------------------------------- paneles sueltos

/**
 * Tarjeta de ruta: arriba la forma del trazado, debajo una franja con el
 * perfil. La destacada ocupa el doble y tiene las cifras grandes.
 */
export function panelRuta(r, base, { destacada = false } = {}) {
  const t = tiempos(r);
  const op = { grande: destacada };
  return `<a class="panel enlace ajustado ruta-panel es-bici ${destacada ? "c8 destacada" : "c4"}" href="${base}ruta/${r.slug}/"
  data-busqueda="${esc([r.nombre, r.zona, r.provincia, (r.tags || []).join(" ")].filter(Boolean).join(" ").toLowerCase())}"
  data-zona="${esc(r.zona || "")}" data-bici="${esc(r.bici || "")}"
  data-dist="${r.distancia}" data-dplus="${r.desnivelPositivo}" data-dif="${r.dificultad || 0}" data-orden="${r.orden}">
  <div class="ruta-mapa" data-slug="${esc(r.slug)}">${trazadoSvg(r.trazado)}</div>
  <div class="ruta-perfil">${silueta(r.perfil, { clase: "mini" })}</div>
  <div class="ruta-cuerpo">
    ${destacada ? `<p class="antetitulo">La última ruta</p>` : ""}
    <h3>${esc(r.nombre)}</h3>
    <p class="ruta-lugar">${lugarRuta(r)}</p>
    <div class="ruta-cifras">
      ${dato(km(r.distancia), "km", "Distancia", op)}
      ${dato(entero(r.desnivelPositivo), "m", "Desnivel", op)}
      ${dato(t[0].valor, "", t[0].etiqueta, op)}
    </div>
    <div class="material">${tipoBici(r)}</div>
  </div>
  ${r.dificultad ? `<span class="dificultad dif-${r.dificultad}">${esc(DIFICULTADES[r.dificultad])}</span>` : ""}
</a>`;
}

function panelRutina(r, base, { destacada = false } = {}) {
  const gif = r.gifs && r.gifs.length ? r.gifs[0].archivo : "";
  const op = { grande: destacada };
  return `<a class="panel enlace ajustado rutina-panel es-gimnasio ${destacada ? "c8 destacada" : "c4"}" href="${base}gimnasio/${r.slug}/">
  ${
    gif
      ? `<div class="rutina-gif"><img src="${base}gimnasio/${r.slug}/videos/${encodeURIComponent(
          gif
        )}" alt="" loading="lazy" decoding="async"></div>`
      : ""
  }
  <div class="rutina-cuerpo">
  ${destacada && r.dia ? `<p class="antetitulo">${esc(r.dia)}</p>` : ""}
  <h3>${esc(sinEmoji(r.nombre))}</h3>
  ${r.resumen ? `<p class="rutina-resumen">${esc(r.resumen)}</p>` : ""}
  <div class="datos">
    ${dato(entero(r.duracion), "min", "Duración", op)}
    ${dato(entero(r.ejercicios), "", "Ejercicios", op)}
    ${dato(entero(r.series), "", "Series", op)}
  </div>
  ${
    r.intensidad || r.material.length
      ? `<div class="material">${r.intensidad ? `<span>${esc(r.intensidad)}</span>` : ""}${r.material
          .map((m) => `<span>${esc(m)}</span>`)
          .join("")}</div>`
      : ""
  }
  </div>
</a>`;
}

/** Cabecera de una seccion: titulo y cifras en un solo panel. */
function cabeceraSeccion(titulo, frase, cifras, extra = "", apunte = "") {
  return `<section class="panel c12 cabecera-seccion">
    <div class="cabecera-texto">
      ${apunte ? nota(apunte) : ""}
      <h1 class="titular">${esc(titulo)}</h1>
      <p class="sub">${frase}</p>
      ${extra}
    </div>
    <div class="datos">${cifras}</div>
  </section>`;
}

// ----------------------------------------------------------- lista rutas

function grupoFiltros(id, titulo, opciones) {
  return `<div class="filtros" role="group" aria-labelledby="g-${id}">
      <span class="filtros-titulo" id="g-${id}">${esc(titulo)}</span>
      <button type="button" class="chip activo" data-grupo="${id}" data-valor="" aria-pressed="true">Todas</button>
      ${opciones
        .map(
          ([valor, etiqueta]) =>
            `<button type="button" class="chip${id === "bici" ? ` chip-tipo tipo-${esc(valor)}` : ""}" data-grupo="${id}" data-valor="${esc(valor)}" aria-pressed="false">${esc(etiqueta)}</button>`
        )
        .join("")}
    </div>`;
}

/** Un filtro del mapa: una pildora que despliega sus opciones. */
function filtroMapa(id, titulo, opciones, icono) {
  return `<details class="filtro" data-grupo="${id}">
      <summary>${icono}<span class="filtro-nombre" data-titulo="${esc(titulo)}">${esc(titulo)}</span></summary>
      <div class="filtro-opciones" role="group" aria-label="${esc(titulo)}">
        <button type="button" class="chip activo" data-grupo="${id}" data-valor="" aria-pressed="true">Todas</button>
        ${opciones
          .map(
            ([valor, etiqueta]) =>
              `<button type="button" class="chip${id === "bici" ? ` chip-tipo tipo-${esc(valor)}` : ""}" data-grupo="${id}" data-valor="${esc(valor)}" aria-pressed="false">${esc(etiqueta)}</button>`
          )
          .join("")}
      </div>
    </details>`;
}

const ICONOS_FILTRO = {
  bici: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16 10 8h5l3 8M10 8l3 8h-7"/></svg>`,
  dif: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19v-3M10 19v-6M15 19v-9M20 19V7"/></svg>`,
  dist: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M12 13V9M10 3h4"/></svg>`,
  zona: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/></svg>`,
};

/** Una ruta en la lista del mapa: foto, etiquetas, nombre y cifras. */
function itemRuta(r, base) {
  const foto = (r.fotos || [])[0];
  const src = foto
    ? `${base}fotos/${r.slug}/${foto.pequena ? `640/${encodeURIComponent(foto.pequena.archivo)}` : encodeURIComponent(foto.archivo)}`
    : "";
  const t = tiempos(r)[0];
  return `<li class="item-ruta" data-slug="${esc(r.slug)}"
    data-busqueda="${esc([r.nombre, r.zona, r.provincia, (r.tags || []).join(" ")].filter(Boolean).join(" ").toLowerCase())}"
    data-zona="${esc(r.zona || "")}" data-bici="${esc(r.bici || "")}" data-dif="${r.dificultad || 0}"
    data-dist="${r.distancia}" data-dplus="${r.desnivelPositivo}" data-orden="${r.orden}">
    <div class="item-foto">${
      src ? `<img src="${src}" alt="" loading="lazy" decoding="async">` : `<div class="item-sin-foto">${trazadoSvg(r.trazado)}</div>`
    }</div>
    <div class="item-texto">
      <div class="item-etiquetas">
        ${r.dificultad ? `<span class="dificultad dif-${r.dificultad}">${esc(DIFICULTADES[r.dificultad])}</span>` : ""}
        ${tipoBici(r)}
      </div>
      <h2><a href="${base}ruta/${r.slug}/">${esc(r.nombre)}</a></h2>
      <p class="item-cifras">${t.valor ? `<span>${esc(t.valor)}</span>` : ""}<span>${km(r.distancia)} km</span><span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 10 10 2M4.5 2H10v5.5"/></svg>${entero(r.desnivelPositivo)} m</span></p>
      ${r.zona ? `<p class="item-zona">${esc(r.zona)}</p>` : ""}
    </div>
  </li>`;
}

export function paginaIndice({ base, rutas, zonas, ver = "" }) {
  const v = ver ? `?v=${ver}` : "";
  const bicis = [...new Set(rutas.map((r) => r.bici).filter(Boolean))];
  const difs = [...new Set(rutas.map((r) => r.dificultad).filter(Boolean))].sort();

  // lo que el mapa necesita de cada ruta: el trazado reducido y la ficha del globo
  const textoPlano = (html) =>
    String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  const datos = rutas.map((r) => {
    const foto = (r.fotos || [])[0];
    const urlFoto = (f) => `${base}fotos/${r.slug}/${f.pequena ? `640/${encodeURIComponent(f.pequena.archivo)}` : encodeURIComponent(f.archivo)}`;
    const avisos = r.avisos ? textoPlano(markdown(r.avisos)) : "";
    return {
      fotos: (r.fotos || []).slice(0, 3).map(urlFoto),
      numFotos: (r.fotos || []).length,
      resumen: textoPlano(r.descripcionHtml),
      aviso: avisos,
      zona: r.zona || "",
      lugar: textoPlano(lugarRuta(r)),
      gpx: `${base}gpx/${r.slug}.gpx`,
      perfil: silueta(r.perfil, { clase: "mini" }),
      slug: r.slug,
      nombre: r.nombre,
      url: `${base}ruta/${r.slug}/`,
      bici: r.bici || "",
      tipo: TIPOS_BICI[r.bici] ? TIPOS_BICI[r.bici].etiqueta : "",
      dif: r.dificultad ? DIFICULTADES[r.dificultad] : "",
      nivel: r.dificultad || 0,
      km: km(r.distancia),
      dplus: entero(r.desnivelPositivo),
      tiempo: tiempos(r)[0].valor || "",
      foto: foto ? `${base}fotos/${r.slug}/${foto.pequena ? `640/${encodeURIComponent(foto.pequena.archivo)}` : encodeURIComponent(foto.archivo)}` : "",
      trazado: trazadoMini(r.trazado, 400),
    };
  });

  const contenido = `
<div class="explorar">
  <div class="explorar-mapa" id="mapa-rutas" role="region" aria-label="Mapa con todas las rutas"></div>

  <div class="explorar-filtros">
    ${bicis.length > 1 ? filtroMapa("bici", "Tipo", bicis.map((b) => [b, TIPOS_BICI[b] ? TIPOS_BICI[b].etiqueta : b]), ICONOS_FILTRO.bici) : ""}
    ${difs.length > 1 ? filtroMapa("dif", "Dificultad", difs.map((d) => [String(d), DIFICULTADES[d]]), ICONOS_FILTRO.dif) : ""}
    ${filtroMapa("dist", "Distancia", [["0-60", "Menos de 60 km"], ["60-100", "De 60 a 100 km"], ["100-9999", "Más de 100 km"]], ICONOS_FILTRO.dist)}
    ${zonas.length > 1 ? filtroMapa("zona", "Zona", zonas.map((z) => [z, z]), ICONOS_FILTRO.zona) : ""}
  </div>

  <aside class="explorar-lista" aria-labelledby="rutas-h">
    <div class="explorar-cab">
      <div class="explorar-cab-fila">
        <h1 id="rutas-h">Rutas</h1>
        <label for="f-orden" class="sr">Ordenar</label>
        <select id="f-orden">
          <option value="orden">Más recientes</option>
          <option value="dist">Más cortas</option>
          <option value="-dist">Más largas</option>
          <option value="dplus">Menos desnivel</option>
          <option value="-dplus">Más desnivel</option>
          <option value="dif">Más fáciles</option>
          <option value="-dif">Más difíciles</option>
        </select>
      </div>
      <label for="f-buscar" class="sr">Buscar</label>
      <input type="search" id="f-buscar" class="explorar-buscar" placeholder="Buscar por nombre, zona o pueblo" autocomplete="off">
      <p class="contador" id="contador" aria-live="polite">${rutas.length} rutas</p>
    </div>
    <ol class="explorar-items" id="listado-rutas">
      ${rutas.map((r) => itemRuta(r, base)).join("\n")}
    </ol>
    <p class="vacio" id="vacio" hidden>No hay ninguna ruta que coincida. <button type="button" id="limpiar">Quitar los filtros</button></p>
  </aside>

  <section class="detalle-ruta" id="detalle" hidden aria-labelledby="detalle-h">
    <div class="detalle-scroll">
      <div class="detalle-fotos" id="detalle-fotos"></div>
      <div class="detalle-botones">
        <a class="detalle-redondo" id="detalle-abrir" href="#" aria-label="Abrir la ficha completa de la ruta"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>
        <button type="button" class="detalle-redondo" id="detalle-cerrar" aria-label="Cerrar el detalle"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </div>
      <div class="detalle-cuerpo">
        <div class="item-etiquetas" id="detalle-etiquetas"></div>
        <h2 id="detalle-h"></h2>
        <p class="detalle-cifras" id="detalle-cifras"></p>
        <p class="detalle-lugar" id="detalle-lugar"></p>
        <p class="detalle-resumen" id="detalle-resumen"></p>
        <p class="detalle-aviso" id="detalle-aviso" hidden></p>
        <h3 class="detalle-sub">Perfil de la ruta</h3>
        <div class="detalle-perfil" id="detalle-perfil"></div>
      </div>
    </div>
    <div class="detalle-acciones">
      <div class="detalle-enlaces">
        <a id="detalle-gpx" href="#" download><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4 20h16"/></svg>Descargar GPX</a>
        <button type="button" id="detalle-compartir"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/></svg>Compartir</button>
      </div>
      <a class="boton detalle-ir" id="detalle-ir" href="#">Ver la ruta completa<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6h9M6.5 2.5 10 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
    </div>
  </section>
</div>`;

  return layout({
    base,
    titulo: "Rutas",
    seccion: "rutas",
    descripcion: `${rutas.length} rutas en bici de carretera, gravel y MTB en un mapa, con su perfil de altimetría y el GPX para descargar.`,
    contenido,
    bruto: true,
    clase: "pagina-explorar",
    scripts: `${LEAFLET}
<script type="application/json" id="datos-explorar">${JSON.stringify(datos).replace(/</g, "\\u003c")}</script>
<script src="${base}assets/explorar.js${v}"></script>
<script src="${base}assets/viento.js${v}"></script>`,
    ver,
  });
}

// ------------------------------------------------------------ ficha ruta

// --------------------------------------------------------------- subidas

/**
 * Las subidas de la ruta, detectadas en el build (ver detectarSubidas en
 * gpx.mjs), en el orden en que aparecen y numeradas igual que en la franja
 * del perfil. Se ven las cinco más duras y el resto queda en un desplegable,
 * también en orden de ruta. Cada fila se pulsa para ver el tramo en el mapa
 * y en el perfil. Va en la columna lateral, encima de las paradas.
 */
const SUBIDAS_A_LA_VISTA = 5;

export function bloqueSubidas(r) {
  const subidas = r.subidas || [];
  if (!r.conAltitud) return "";
  if (subidas.length === 0) {
    return `<div class="bloque-lateral subidas-bloque">
    <h2 class="titulo-panel">Subidas</h2>
    <p class="subidas-nada">Ninguna. No hay ningún tramo de más de 500 metros que gane 40 metros o más a una media del 3 % o superior.</p>
  </div>`;
  }
  // dureza: desnivel por pendiente media, premia lo largo y lo empinado
  const dureza = (x) => x.desnivel * x.media;
  const numeradas = subidas.map((x, i) => ({ ...x, n: i + 1 })); // ya vienen en orden de ruta
  const porDureza = [...numeradas].sort((a, b) => dureza(b) - dureza(a));
  const laDura = numeradas.length > 1 ? porDureza[0] : null;
  const elegidas = new Set(porDureza.slice(0, SUBIDAS_A_LA_VISTA).map((x) => x.n));
  const vista = numeradas.filter((x) => elegidas.has(x.n));
  const resto = numeradas.filter((x) => !elegidas.has(x.n));
  const mayor = Math.max(...numeradas.map(dureza));

  const fila = (x) => `<li><button type="button" class="subida${x === laDura ? " es-la-dura" : ""}" data-inicio="${Math.round(x.inicio)}" data-fin="${Math.round(x.fin)}"
        aria-label="Subida ${x.n}: del km ${decimal(x.inicio / 1000)} al ${decimal(x.fin / 1000)}, ${km(x.largo)} kilómetros, ${entero(
    x.desnivel
  )} metros de desnivel al ${decimal(x.media)} por ciento${x === laDura ? ", la más dura" : ""}. Ver en el mapa">
        <span class="subida-num">${x.n}</span>
        <span class="subida-donde"><b>km ${decimal(x.inicio / 1000)} → ${decimal(x.fin / 1000)}</b><small>de ${entero(x.altInicio)} a ${entero(x.altFin)} m${
    x === laDura ? ` · <em>la más dura</em>` : ""
  }</small></span>
        <span class="subida-cifras">
          <span><b>${km(x.largo)}</b> km</span>
          <span><b>+${entero(x.desnivel)}</b> m</span>
          <span><b>${decimal(x.media)}</b> %</span>
          <span>máx <b>${decimal(x.maxima)}</b> %</span>
        </span>
        <span class="subida-barra"><i class="pend-${bandaSubida(x.media)}" style="width:${((dureza(x) / mayor) * 100).toFixed(1)}%"></i></span>
      </button></li>`;

  const suma = subidas.reduce((a, x) => a + x.desnivel, 0);
  const total = subidas.length === 1 ? "Una subida" : `${subidas.length} subidas`;
  const cuales = resto.length ? ` Aquí, las ${vista.length} más duras, en orden de ruta.` : subidas.length > 1 ? " En orden de ruta." : "";
  return `<div class="bloque-lateral subidas-bloque">
    <h2 class="titulo-panel">Subidas</h2>
    <p class="subidas-resumen">${total} de más de 500 m, con ${entero(suma)} de los ${entero(
      r.desnivelPositivo
    )} m de desnivel.${cuales} Pulsa una, aquí o en el perfil, para verla en el mapa.</p>
    <ol class="subidas">${vista.map(fila).join("")}</ol>
    ${
      resto.length
        ? `<details class="subidas-resto">
      <summary>${resto.length === 1 ? "Ver la otra subida" : `Ver las otras ${resto.length}`}</summary>
      <ol class="subidas">${resto.map(fila).join("")}</ol>
    </details>`
        : ""
    }
  </div>`;
}

/**
 * El panel del viento bajo el mapa: hora de salida, resumen, barra y leyenda.
 * Lo comparten la ficha de ruta y el planificador; viento.js lo rellena.
 */
export function panelViento(explicacion = "") {
  return `<section class="panel c12 viento-panel" id="viento" hidden>
    <h2 class="titulo-panel">Viento</h2>
    <div class="viento-hora">
      <label for="viento-hora">Salida</label>
      <input type="range" id="viento-hora" disabled>
      <output id="viento-hora-texto" for="viento-hora">…</output>
    </div>
    <p class="viento-resumen" id="viento-resumen">Cargando la previsión…</p>
    <div class="viento-barra" id="viento-barra" aria-hidden="true"></div>
    <div class="viento-leyenda" aria-hidden="true">
      <span><i class="v-cara"></i>De cara</span>
      <span><i class="v-lateral"></i>Lateral</span>
      <span><i class="v-favor"></i>A favor</span>
    </div>
    <p class="viento-pista">Para ver los km/h en cualquier punto, toca el mapa (o pasa el ratón por encima en el ordenador). El color de las flechas también los dice: de gris, flojo, a azul oscuro, más de 30 km/h.</p>
    <p class="viento-pie">Previsión de <a href="https://open-meteo.com/" rel="noopener noreferrer" target="_blank">Open-Meteo</a> a 10 m del suelo, en una malla de puntos sobre la zona. ${explicacion} Es una previsión: en valles y cerros el viento real cambia.</p>
  </section>`;
}

export function paginaRuta({ base, r, otras, ver = "" }) {
  const v = ver ? `?v=${ver}` : "";
  const videos = (r.videos || []).map(analizarVideo).filter(Boolean);
  const t = tiempos(r);
  // los videos verticales (reels) van en una columna estrecha junto a las fotos
  const soloVerticales = videos.length > 0 && videos.every((vi) => vi.vertical);

  // El punto de salida es el primer punto del GPX: con sus coordenadas y un
  // enlace para ir en coche hasta él.
  let salida = r.parking ? esc(r.parking) : "";
  if (r.inicio) {
    const lat = r.inicio.lat.toFixed(5);
    const lon = r.inicio.lon.toFixed(5);
    const coords = `${lat.replace(".", ",")}, ${lon.replace(".", ",")}`;
    salida += `${salida ? "<br>" : ""}<span class="salida">
      <button type="button" class="salida-punto" data-metros="0" aria-label="Ver el punto de salida en el mapa">${coords}</button>
      <a href="https://www.google.com/maps/dir/?api=1&amp;destination=${lat},${lon}" rel="noopener noreferrer" target="_blank">Cómo llegar</a>
    </span>`;
  }

  const practicos = [
    salida ? ["Dónde se sale", salida] : null,
    r.epoca ? ["Mejor época", esc(r.epoca)] : null,
    r.agua ? ["Agua", esc(r.agua)] : null,
    r.superficie ? ["Superficie", esc(r.superficie)] : null,
    r.fecha ? ["Registrada el", esc(fechaLarga(r.fecha) || r.fecha)] : null,
  ].filter(Boolean);

  const contenido = `
<div class="rejilla">
  <section class="panel c8 cabecera-ficha">
    ${r.zona ? nota(`Por ${r.zona}`) : ""}
    <h1 class="titular">${esc(r.nombre)}</h1>
    <p class="sub">${lugarRuta(r)}</p>
    <div class="material arriba">${tipoBici(r)}</div>
  </section>

  <section class="panel oscuro c4 descarga">
    <a class="descarga-boton" id="descarga-gpx" href="${base}gpx/${r.slug}.gpx" download>
      Descargar GPX
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 20h16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </a>
    <a class="planificar-boton" href="${base}planificar/?ruta=${encodeURIComponent(r.slug)}">Planificar esta ruta<small>Viento, horario de paso y llegada con tu FTP</small></a>
    <p class="descarga-pie">${esc(r.pesoGpx)}, ${entero(r.numPuntos)} puntos. Listo para el GPS.</p>
  </section>

  <section class="panel c12">
    <div class="datos">
      ${dato(km(r.distancia), "km", "Distancia", { grande: true })}
      ${dato(entero(r.desnivelPositivo), "m", "Desnivel positivo", { grande: true })}
      ${t.map((x) => dato(x.valor, "", x.etiqueta, { grande: true })).join("")}
      ${r.conAltitud ? dato(entero(r.altitudMaxima), "m", "Altitud máxima", { grande: true }) : ""}
    </div>
  </section>

  <section class="panel ajustado c12"><div id="mapa" class="mapa"></div></section>

  ${panelViento(
    `Las flechas del mapa dan el viento a la hora elegida; los colores de la ruta, el de la hora a la que pasarías por cada tramo${
      r.distancia && (r.tiempoMovimiento || r.tiempoEstimado)
        ? ` a ${decimal((r.distancia / (r.tiempoMovimiento || r.tiempoEstimado)) * 3.6)} km/h de media${r.tiempoMovimiento ? ", la de esta ruta" : ", la estimada"}`
        : ""
    }.`
  )}

  ${
    r.conAltitud
      ? `<section class="panel ajustado c12">${silueta(r.perfil, { puntos: r.puntos || [], subidas: r.subidas || [], hero: true })}</section>`
      : ""
  }


  ${
    r.descripcionHtml
      ? `<section class="panel c7"><div class="prosa">${r.descripcionHtml}</div></section>`
      : ""
  }

  <section class="panel c5 columna-lateral">
    ${bloqueSubidas(r)}
    ${
      r.puntos && r.puntos.length
        ? `<h2 class="titulo-panel">Paradas</h2>
    <ul class="paradas">
      ${r.puntos
        .map(
          (pt) => `<li><button type="button" class="parada" data-metros="${Math.round(pt.metros)}" aria-label="Ver ${esc(pt.etiqueta)}, km ${decimal(pt.km)}, en el mapa">
        <span class="parada-km">km ${decimal(pt.km)}</span>
        <span class="parada-texto"><b>${esc(pt.etiqueta)}</b>${pt.texto ? ` ${esc(pt.texto)}` : ""}</span>
      </button></li>`
        )
        .join("")}
    </ul>`
        : ""
    }
    ${
      practicos.length
        ? `<dl class="practicos">${practicos
            .map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`)
            .join("")}</dl>`
        : ""
    }
  </section>

  ${
    r.fotos && r.fotos.length
      ? `<section class="panel ${videos.length && soloVerticales ? "c8" : "c12"}">
    <div class="galeria" id="galeria">
      ${r.fotos
        .map(
          (f, i) => `<button type="button" class="galeria-item" data-indice="${i}" aria-label="Ampliar la foto ${i + 1}${
            f.pie ? `: ${esc(f.pie)}` : ""
          }">
        <img src="${base}fotos/${r.slug}/${encodeURIComponent(f.archivo)}" alt="${esc(f.pie)}" loading="lazy" decoding="async">
        ${f.pie ? `<span class="galeria-pie">${esc(f.pie)}</span>` : ""}
      </button>`
        )
        .join("")}
    </div>
  </section>`
      : ""
  }

  ${
    videos.length
      ? `<section class="panel ${r.fotos && r.fotos.length && soloVerticales ? "c4" : "c12"}">
    <div class="videos${soloVerticales ? " verticales" : ""}">
      ${videos
        .map(
          (vi) => `<figure class="video${vi.vertical ? " vertical" : ""}${vi.publicacion ? " publicacion" : ""}" data-incrustar="${esc(vi.incrustar)}" data-plataforma="${esc(vi.plataforma)}">
        <div class="video-marco">
          <button type="button" class="video-boton">
            <span class="video-play" aria-hidden="true">▶</span>
            Cargando el vídeo<small>Se pide a ${esc(vi.plataforma)} al llegar aquí</small>
          </button>
        </div>
        <figcaption class="video-enlace"><a href="${esc(vi.enlace)}" rel="noopener noreferrer" target="_blank">Abrir en ${esc(vi.plataforma)}</a></figcaption>
      </figure>`
        )
        .join("")}
    </div>
  </section>`
      : ""
  }

  ${r.avisos ? `<section class="panel c12"><h2 class="titulo-panel">Ojo con esto</h2><div class="prosa">${markdown(r.avisos)}</div></section>` : ""}

  ${
    otras.length
      ? `<section class="panel c12 cabecera es-bici"><div><h2>Otras rutas</h2></div></section>
  ${otras.map((o) => panelRuta(o, base)).join("")}`
      : ""
  }
</div>
<div class="barra-gpx" id="barra-gpx" aria-hidden="true">
  <span class="barra-gpx-cifras"><b>${km(r.distancia)} km</b> · ${entero(r.desnivelPositivo)} m</span>
  <a href="${base}gpx/${r.slug}.gpx" download tabindex="-1">Descargar GPX</a>
</div>
${
  r.fotos && r.fotos.length
    ? `<div class="visor" id="visor" hidden role="dialog" aria-modal="true" aria-label="Foto ampliada">
  <button type="button" class="visor-cerrar" id="visor-cerrar" aria-label="Cerrar">×</button>
  <button type="button" class="visor-nav visor-antes" id="visor-antes" aria-label="Foto anterior">‹</button>
  <figure class="visor-figura"><img id="visor-img" src="" alt=""><figcaption id="visor-pie"></figcaption></figure>
  <button type="button" class="visor-nav visor-despues" id="visor-despues" aria-label="Foto siguiente">›</button>
</div>`
    : ""
}`;

  const datosRuta = JSON.stringify({
    trazado: r.trazado,
    perfil: r.perfil,
    inicio: r.inicio,
    fin: r.fin,
    distancia: r.distancia,
    // media en m/s para el viento: la real si el GPX trae tiempos, si no la estimada
    velocidad: (() => {
      const t = r.tiempoMovimiento || r.tiempoEstimado;
      return t ? Math.round((r.distancia / t) * 100) / 100 : 0;
    })(),
    puntos: (r.puntos || []).map((pt) => ({
      lat: pt.lat, lon: pt.lon, km: pt.km, etiqueta: pt.etiqueta, texto: pt.texto,
      aviso: pt.aviso, icono: (TIPOS_PUNTO[pt.tipo] || TIPOS_PUNTO.otro).icono,
    })),
  });

  return layout({
    base,
    titulo: r.nombre,
    seccion: "rutas",
    descripcion: `${km(r.distancia)} km y ${entero(r.desnivelPositivo)} m de desnivel${r.zona ? ` por ${r.zona}` : ""}. Mapa, perfil y GPX para descargar.`,
    imagen: r.fotos && r.fotos.length ? `${HOST}${base}fotos/${r.slug}/${encodeURIComponent(r.fotos[0].archivo)}` : "",
    contenido,
    scripts: `${LEAFLET}
<script type="application/json" id="datos-ruta">${datosRuta.replace(/</g, "\\u003c")}</script>
<script src="${base}assets/ruta.js${v}"></script>
<script src="${base}assets/viento.js${v}"></script>
${r.fotos && r.fotos.length ? `<script src="${base}assets/galeria.js${v}"></script>` : ""}
${videos.length ? `<script src="${base}assets/video.js${v}"></script>` : ""}
${otras.length ? `<script type="application/json" id="datos-mapas">${JSON.stringify(
      Object.fromEntries(otras.map((o) => [o.slug, trazadoMini(o.trazado)]))
    ).replace(/</g, "\\u003c")}</script>
<script src="${base}assets/minimapas.js${v}"></script>` : ""}`,
    clase: "con-barra-gpx",
    ver,
  });
}

// -------------------------------------------------------- lista rutinas

export function paginaGimnasio({ base, rutinas, ver = "" }) {
  const totalEj = rutinas.reduce((a, r) => a + r.ejercicios, 0);
  const totalGif = rutinas.reduce((a, r) => a + r.gifs.length, 0);
  const fase = rutinas.find((r) => r.fase);

  const contenido = `
<div class="rejilla">
  ${cabeceraSeccion(
    "Gimnasio",
    "Rutinas de fuerza para ciclista, con las series, las cargas, los descansos y la animación de cada ejercicio.",
    `${dato(entero(rutinas.length), "", "Rutinas")}
      ${dato(entero(totalEj), "", "Ejercicios")}
      ${dato(entero(totalGif), "", "Animaciones")}`,
    fase ? `<p class="sub">${esc(fase.fase)}</p>` : "",
    "Fuerza para pedalear mejor"
  )}

  ${
    rutinas.length
      ? rutinas.map((r) => panelRutina(r, base)).join("\n")
      : `<p class="panel c12">Todavía no hay ninguna rutina publicada.</p>`
  }

  <section class="panel c12"><p class="pie">Animaciones de <a href="https://github.com/yuhonas/free-exercise-db" rel="noopener noreferrer" target="_blank">free-exercise-db</a>,
  de dominio público. Metodología basada en <em>Ciclismo 2.0</em>, de Sebastián Sitko.</p></section>
</div>`;

  return layout({
    base,
    titulo: "Gimnasio",
    seccion: "gimnasio",
    descripcion: `${rutinas.length} rutinas de fuerza para ciclista con ${totalEj} ejercicios y la animación de cada uno.`,
    contenido,
    ver,
  });
}

// ------------------------------------------------------------------- 404

// ----------------------------------------------------------- planificador

/**
 * El planificador: cualquier GPX, analizado en el navegador con el mismo
 * código que las rutas (assets/lib/*.mjs), con el viento a la hora de paso y
 * un horario calculado con el FTP o con una media en llano. El GPX no sale
 * del móvil de quien lo usa. Lo monta assets/planificar.js.
 */
export function paginaPlanificar({ base, rutas, ver = "" }) {
  const v = ver ? `?v=${ver}` : "";
  const opcion = (nombre, valor, texto, marcada) =>
    `<label class="plan-opcion"><input type="radio" name="${nombre}" value="${valor}"${marcada ? " checked" : ""}><span>${texto}</span></label>`;
  const misRutas = [...rutas].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const datos = {
    base,
    ver,
    rutas: misRutas.map((r) => ({ slug: r.slug, nombre: r.nombre, bici: r.bici })),
  };

  const contenido = `
<div class="rejilla">
  <section class="panel c12 cabecera-ficha">
    ${nota("Antes de salir")}
    <h1 class="titular">Planificar una ruta</h1>
    <p class="sub">Carga cualquier GPX y elige cuándo sales: te dice el viento que te vas a encontrar en cada tramo, las subidas y a qué hora pasas por cada sitio. El archivo se lee en tu móvil y no se sube a ningún sitio.</p>
  </section>

  <section class="panel c5 plan-bloque">
    <h2 class="titulo-panel"><span class="plan-paso">1</span>La ruta</h2>
    <label class="plan-archivo" id="plan-soltar">
      <!-- sin accept: el iPhone y muchos Android no conocen el .gpx y lo dejan en gris; el formato se comprueba al leerlo -->
      <input type="file" id="plan-gpx">
      <span class="plan-archivo-boton">Elegir GPX</span>
      <span class="plan-archivo-pista">En el iPhone, desde Archivos; en Android, desde Descargas. De Komoot, Wikiloc, Strava, Garmin… En el ordenador también puedes arrastrarlo aquí.</span>
    </label>
    <label class="plan-campo">
      <span>O una de mis rutas</span>
      <select id="plan-mis-rutas">
        <option value="">Elige una ruta…</option>
        ${misRutas.map((r) => `<option value="${esc(r.slug)}">${esc(r.nombre)}</option>`).join("")}
      </select>
    </label>
    <p class="plan-estado" id="plan-estado" role="status" aria-live="polite"></p>
    <p class="plan-recordado" id="plan-recordado" hidden><span id="plan-recordado-texto"></span> <button type="button" id="plan-olvidar">Olvidar</button></p>
  </section>

  <section class="panel c7 plan-bloque">
    <h2 class="titulo-panel"><span class="plan-paso">2</span>Tu salida</h2>
    <label class="plan-campo">
      <span>Día y hora de salida</span>
      <input type="datetime-local" id="plan-salida" step="3600">
    </label>
    <div class="plan-grupo" role="radiogroup" aria-label="Bici">
      <span class="plan-etiqueta">Bici</span>
      ${opcion("plan-bici", "carretera", "Carretera")}${opcion("plan-bici", "gravel", "Gravel", true)}${opcion("plan-bici", "btt", "MTB")}
    </div>
    <div id="plan-con-ftp" class="plan-ftp">
      <div class="plan-dos">
        <label class="plan-campo"><span>FTP</span><span class="plan-unidad"><input type="number" id="plan-ftp" min="60" max="600" step="1" inputmode="numeric" placeholder="250"> W</span></label>
        <label class="plan-campo"><span>Peso total <small>tú + bici + bolsas</small></span><span class="plan-unidad"><input type="number" id="plan-peso" min="35" max="220" step="0.5" inputmode="decimal" placeholder="85"> kg</span></label>
      </div>
      <div class="plan-grupo" role="radiogroup" aria-label="Intensidad">
        <span class="plan-etiqueta">Intensidad</span>
        ${opcion("plan-intensidad", "0.6", "Suave · 60 %")}${opcion("plan-intensidad", "0.7", "Media · 70 %", true)}${opcion("plan-intensidad", "0.8", "Fuerte · 80 %")}
      </div>
    </div>
    <div id="plan-sin-ftp-campos" class="plan-ftp" hidden>
      <label class="plan-campo"><span>Media en llano</span><span class="plan-unidad"><input type="number" id="plan-kmh" min="6" max="50" step="0.5" inputmode="decimal" placeholder="22"> km/h</span></label>
    </div>
    <label class="plan-check"><input type="checkbox" id="plan-sin-ftp"> No tengo FTP: calcular con mi media en km/h</label>
    <div class="plan-paradas">
      <span class="plan-etiqueta">Paradas, recordatorios y avisos</span>
      <p class="plan-ayuda">Toca la ruta en el mapa o en el perfil para añadirlos donde quieras. O por kilómetro:</p>
      <div class="plan-nueva-parada">
        <label><span>Km</span><input type="number" id="plan-parada-km" min="0" step="0.1" inputmode="decimal" placeholder="52"></label>
        <label><span>Tipo</span><select id="plan-parada-tipo"></select></label>
        <button type="button" id="plan-anadir-parada">Añadir</button>
      </div>
    </div>
  </section>

  <section class="panel c12 plan-bloque" id="plan-comida">
    <h2 class="titulo-panel"><span class="plan-paso">3</span>Comida y bebida</h2>
    <div class="plan-comida-campos">
      <label class="plan-campo"><span>Carbohidratos por hora</span><span class="plan-unidad"><input type="number" id="plan-carbs" min="0" max="150" step="5" inputmode="numeric" value="60"> g/h</span></label>
      <label class="plan-campo"><span>Gramos por gel</span><span class="plan-unidad"><input type="number" id="plan-g-gel" min="5" max="100" step="1" inputmode="numeric" value="25"> g</span></label>
      <label class="plan-campo"><span>Beber cada</span><span class="plan-unidad"><input type="number" id="plan-beber" min="5" max="90" step="1" inputmode="numeric" value="20"> min</span></label>
      <label class="plan-campo"><span>Bidones</span><span class="plan-unidad"><input type="number" id="plan-bidones" min="0" max="6" step="1" inputmode="numeric" value="2"> ×</span></label>
      <label class="plan-campo"><span>Capacidad del bidón</span><span class="plan-unidad"><input type="number" id="plan-bidon-ml" min="250" max="2000" step="50" inputmode="numeric" value="750"> ml</span></label>
      <label class="plan-campo"><span>Agua por hora <small>hasta 20 °C</small></span><span class="plan-unidad"><input type="number" id="plan-agua" min="100" max="2000" step="50" inputmode="numeric" value="500"> ml/h</span></label>
    </div>
    <label class="plan-check"><input type="checkbox" id="plan-barritas"> Barritas en vez de geles en la primera mitad</label>
    <label class="plan-campo plan-campo-corto" id="plan-g-barrita-campo" hidden><span>Gramos por barrita</span><span class="plan-unidad"><input type="number" id="plan-g-barrita" min="5" max="100" step="1" inputmode="numeric" value="30"> g</span></label>
    <div class="plan-comida-botones">
      <button type="button" id="plan-generar" class="plan-boton-principal">Generar plan de avituallamiento</button>
      <button type="button" id="plan-quitar-auto">Quitar los automáticos</button>
    </div>
    <div class="plan-comida-resumen" id="plan-comida-resumen" role="status" aria-live="polite">Carga una ruta para generar el plan.</div>
    <p class="plan-ayuda">Los recordatorios se reparten por tiempo, con tu horario de paso, y evitan las bajadas y las subidas duras. <b>El agua sube sola con el calor</b> de cada tramo a la hora a la que pasas: cada grado por encima de 20 °C suma un 5 % a tus ml/h, como mucho el doble, y los avisos de beber se acercan en la misma medida. Los valores son orientativos: lo que necesita cada uno depende de la intensidad, del calor y de la persona.</p>

    <div class="plan-cerca" id="plan-cerca">
      <h3 class="plan-subtitulo">Agua y comida en el camino</h3>
      <p class="plan-ayuda">Fuentes, tiendas, gasolineras y bares de OpenStreetMap cerca de la ruta, con su kilómetro, lo que te desvías y la hora a la que pasas. Se buscan solos al cargar la ruta; marca qué buscar y a qué distancia de la ruta, y toca cada sitio para añadirlo al plan.</p>
      <div class="plan-cerca-tipos" id="plan-cerca-tipos"></div>
      <div class="plan-cerca-buscar">
        <button type="button" id="plan-cerca-boton" class="plan-boton-principal" disabled hidden>Buscar otra vez</button>
      </div>
      <p class="plan-cerca-aviso">Para buscar se envía la zona de la ruta a Overpass, el servicio de consultas de OpenStreetMap. Lo encontrado se guarda en este móvil 7 días. En el campo pueden faltar fuentes, y una fuente sin confirmar puede no ser potable.</p>
      <div id="plan-cerca-resultado" class="plan-cerca-resultado" role="status" aria-live="polite"></div>
    </div>
  </section>
</div>

<div class="rejilla plan-resultado" id="plan-resultado" hidden></div>`;

  return layout({
    base,
    titulo: "Planificar una ruta",
    seccion: "planificar",
    clase: "pagina-planificar",
    descripcion: "Carga cualquier GPX y mira el viento en cada tramo, las subidas y tu horario de paso calculado con tu FTP.",
    contenido,
    scripts: `${LEAFLET}
<script type="application/json" id="datos-planificar">${JSON.stringify(datos).replace(/</g, "\\u003c")}</script>
<script src="${base}assets/ruta.js${v}"></script>
<script src="${base}assets/viento.js${v}"></script>
<script type="module" src="${base}assets/planificar.js${v}"></script>`,
    ver,
  });
}

export function pagina404({ base, ver = "" }) {
  return layout({
    base,
    titulo: "Página no encontrada",
    descripcion: "Esta página no existe.",
    contenido: `
<div class="rejilla">
  <section class="panel c12 no-existe">
    <h1 class="titular">Esta página no existe</h1>
    <p class="sub">Puede que la ruta o la rutina haya cambiado de nombre.</p>
    <p class="no-existe-enlaces"><a href="${base}rutas/">Ver las rutas</a> <a href="${base}gimnasio/">Ver las rutinas</a></p>
  </section>
</div>`,
    ver,
  });
}

// ----------------------------------------------------- limpieza del texto

/** Fuera los emoji: en una rutina estorban más que ayudan. */
function sinEmoji(t) {
  return String(t)
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

/**
 * Al quitar los emoji, las tablas que usaban una columna de iconos se quedan
 * con una columna vacía. Se elimina.
 */
function limpiarTablas(html) {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (todo, dentro) => {
    const filas = [...dentro.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
    if (filas.length === 0) return todo;
    const celdas = filas.map((f) => [...f.matchAll(/<(t[hd])([^>]*)>([\s\S]*?)<\/\1>/g)]);
    const columnas = Math.max(...celdas.map((c) => c.length));
    const vacias = [];
    for (let i = 0; i < columnas; i++) {
      const todoVacio = celdas.every((fila) => {
        const c = fila[i];
        return !c || c[3].replace(/<[^>]+>/g, "").trim() === "";
      });
      if (todoVacio) vacias.push(i);
    }
    if (vacias.length === 0) return todo;
    let i = 0;
    const limpio = dentro.replace(/<tr>([\s\S]*?)<\/tr>/g, (f, interior) => {
      const cs = [...interior.matchAll(/<(t[hd])([^>]*)>([\s\S]*?)<\/\1>/g)];
      i++;
      return `<tr>${cs.filter((_, j) => !vacias.includes(j)).map((c) => c[0]).join("")}</tr>`;
    });
    return `<table>${limpio}</table>`;
  });
}

// -------------------------------------------------- un ejercicio del día

/** El numero mas alto de un texto como "3–4" o "5". */
function numeroMayor(texto) {
  const n = (texto.match(/\d+/g) || []).map(Number);
  return n.length ? Math.max(...n) : 0;
}

/** "3 min", "2–3 min", "90 s", "60–90 s" -> segundos (el tope del rango). */
function segundosDescanso(texto) {
  const n = numeroMayor(texto);
  if (!n) return 0;
  if (/min/i.test(texto)) return n * 60;
  if (/\bs\b|seg/i.test(texto)) return n;
  return 0;
}

/**
 * Titulos de seccion: las mayusculas de grito pasan a minusculas y lo que
 * va entre parentesis (el tiempo) se separa como dato secundario.
 */
function tituloSeccion(t) {
  let texto = t.trim();
  let nota = "";
  const m = texto.match(/\s*\(([^)]*)\)\s*$/);
  if (m) {
    nota = m[1].trim();
    texto = texto.slice(0, m.index).trim();
  }
  texto = texto.replace(/[A-ZÁÉÍÓÚÜÑ]{2,}/g, (w) => (["RPE", "RM", "GPX"].includes(w) ? w : w.toLowerCase()));
  texto = texto.charAt(0).toUpperCase() + texto.slice(1);
  const corto = texto.split(/\s+—\s+/)[0];
  return { texto, nota, corto };
}

/**
 * Convierte el trozo de HTML de un ejercicio en una ficha de entreno:
 * el código y el nombre arriba, la animación encuadrada, la dosis en
 * números grandes y, debajo, la técnica.
 */
function ejercicio(trozo) {
  const mTitulo = trozo.match(/^<h3[^>]*>([\s\S]*?)<\/h3>/);
  if (!mTitulo) return `<div class="notas prosa">${trozo}</div>`;
  let resto = trozo.slice(mTitulo[0].length);

  const titulo = sinEmoji(mTitulo[1].replace(/<[^>]+>/g, " "));
  const mCodigo = titulo.match(/^([A-Z]\d+)\s*·\s*(.+)$/);
  const codigo = mCodigo ? mCodigo[1] : "";
  let nombre = mCodigo ? mCodigo[2] : titulo;
  // lo que iba en cursiva tras el nombre es un apunte, no parte del nombre
  const mApunte = mTitulo[1].match(/<em>([\s\S]*?)<\/em>\s*$/);
  const apunte = mApunte ? sinEmoji(mApunte[1].replace(/<[^>]+>/g, "")) : "";
  if (apunte) nombre = sinEmoji(nombre.replace(new RegExp(apunte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"), ""));

  // La animación principal es la que va suelta. Las que llevan pie van
  // envueltas en <figure> y son variantes, así que se quedan en las notas.
  let gif = "";
  const mSuelta = resto.match(/<p class="animacion">\s*(<img[^>]*>)\s*<\/p>/);
  if (mSuelta) {
    gif = mSuelta[1];
    resto = resto.replace(mSuelta[0], "");
  } else {
    const mFigura = resto.match(/<figure class="animacion">[\s\S]*?(<img[^>]*>)[\s\S]*?<\/figure>/);
    if (mFigura) {
      gif = mFigura[1];
      resto = resto.replace(mFigura[0], "");
    }
  }

  // la primera tabla es la dosis: series, reps, descanso e intensidad
  const mTabla = resto.match(/<div class="tabla-scroll"><table>([\s\S]*?)<\/table><\/div>/);
  let dosis = "";
  if (mTabla) {
    const encabezados = [...mTabla[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
      sinEmoji(m[1].replace(/<[^>]+>/g, ""))
    );
    const valores = [...mTabla[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
      sinEmoji(m[1].replace(/<\/?(strong|b|em|i)>/g, ""))
    );
    if (encabezados.length && valores.length) {
      let series = 0;
      let segundos = 0;
      const casillas = encabezados.map((h, i) => {
        if (valores[i] === undefined) return "";
        const clave = h.trim().toLowerCase();
        const texto = valores[i].replace(/<[^>]+>/g, "").trim();
        let extra = "";
        if (clave === "series") series = numeroMayor(texto);
        if (clave === "descanso") {
          segundos = segundosDescanso(texto);
          if (segundos) extra = ` data-segundos="${segundos}"`;
        }
        // la intensidad es texto largo: va a todo el ancho
        const ancho = clave === "intensidad" || texto.length > 14;
        return `<div${ancho ? ' class="ancho"' : ""}><dt>${h}</dt><dd${extra}>${valores[i]}</dd></div>`;
      });
      dosis = `<dl class="dosis">${casillas.join("")}</dl>`;
      // las series se marcan al hacerlas (lo monta rutina.js)
      if (series > 0 && series <= 10) {
        dosis += `<div class="series-hechas" data-series="${series}"${segundos ? ` data-segundos="${segundos}"` : ""}${
          codigo ? ` data-clave="${esc(codigo)}"` : ""
        }></div>`;
      }
      resto = resto.replace(mTabla[0], "");
    }
  }

  return `<article class="ejercicio">
  <header class="ejercicio-cab">
    ${codigo ? `<span class="codigo">${esc(codigo)}</span>` : ""}
    <div>
      <h4>${esc(nombre)}</h4>
      ${apunte ? `<p class="ejercicio-apunte">${esc(apunte)}</p>` : ""}
    </div>
  </header>
  <div class="ejercicio-cuerpo${gif ? "" : " sin-animacion"}">
    ${gif ? `<div class="ejercicio-gif">${gif}</div>` : ""}
    <div class="ejercicio-datos">
      ${dosis}
      <div class="notas prosa">${resto.trim()}</div>
    </div>
  </div>
</article>`;
}

/** Parte el cuerpo de una sección en sus ejercicios. */
function cuerpoSeccion(html) {
  const trozos = html.split(/(?=<h3)/).map((t) => t.trim()).filter(Boolean);
  const tieneEjercicios = trozos.some((t) => /^<h3[^>]*>\s*[A-Z]\d+\s*(·|&middot;)/.test(t));
  if (!tieneEjercicios) return `<div class="prosa">${html}</div>`;
  return `<div class="ejercicios">${trozos.map(ejercicio).join("")}</div>`;
}

// -------------------------------------------------------- ficha rutina

/** Parte el cuerpo de la rutina por sus titulos de primer nivel. */
function secciones(html) {
  return html
    .split(/(?=<h2)/)
    .map((trozo) => trozo.trim())
    .filter(Boolean)
    .map((trozo) => {
      const m = trozo.match(/^<h2[^>]*>([\s\S]*?)<\/h2>/);
      return m
        ? { titulo: m[1].replace(/<[^>]+>/g, ""), cuerpo: trozo.slice(m[0].length) }
        : { titulo: "", cuerpo: trozo };
    });
}

export function paginaRutina({ base, r, otras, ver = "" }) {
  // Las reglas y la teoría van antes del primer titular: se pliegan, porque
  // en el gimnasio lo que se mira entre series son los bloques.
  const bloques = secciones(limpiarTablas(sinEmoji(r.cuerpoHtml))).map((b) =>
    b.titulo
      ? { ...tituloSeccion(sinEmoji(b.titulo)), cuerpo: b.cuerpo, abierto: true }
      : { texto: "Antes de empezar", corto: "Antes de empezar", nota: "", cuerpo: b.cuerpo, abierto: false }
  );

  const contenido = `
<div class="rejilla">
  <section class="panel c8 cabecera-ficha">
    ${r.dia ? nota(sinEmoji(r.dia)) : ""}
    <h1 class="titular">${esc(r.nombre)}</h1>
    <p class="sub">${esc([r.dia, r.grupo, r.objetivo].filter(Boolean).join(", "))}</p>
    ${r.fase ? `<p class="sub">${esc(r.fase)}</p>` : ""}
    ${r.resumen ? `<p class="resumen-largo">${esc(r.resumen)}</p>` : ""}
  </section>
  <section class="panel c4">
    <div class="datos">
      ${dato(entero(r.duracion), "min", "Duración")}
      ${dato(entero(r.ejercicios), "", "Ejercicios")}
      ${dato(entero(r.series), "", "Series")}
    </div>
    ${r.intensidad ? `<div class="material"><span>${esc(r.intensidad)}</span></div>` : ""}
  </section>

  ${
    bloques.length > 1
      ? `<nav class="c12 indice-rutina" aria-label="Secciones de la rutina">
    ${bloques.map((b, i) => `<a href="#s${i}">${esc(b.corto)}</a>`).join("")}
  </nav>`
      : ""
  }

  ${bloques
    .map(
      (b, i) => `<details class="panel ajustado seccion-rutina c12" id="s${i}"${b.abierto ? " open" : ""}>
    <summary><span>${esc(b.texto)}${b.nota ? ` <small>${esc(b.nota)}</small>` : ""}</span></summary>
    <div class="seccion-cuerpo">${cuerpoSeccion(b.cuerpo)}</div>
  </details>`
    )
    .join("\n")}

  ${
    otras.length
      ? `<section class="panel c12 cabecera es-gimnasio"><div><h2>Otras rutinas</h2></div></section>
  ${otras.map((o) => panelRutina(o, base)).join("")}`
      : ""
  }

  ${
    r.material.length
      ? `<section class="panel c12"><h2 class="titulo-panel">Material</h2>
    <div class="material">${r.material.map((m) => `<span>${esc(m)}</span>`).join("")}</div></section>`
      : ""
  }
</div>`;

  return layout({
    base,
    titulo: r.nombre,
    seccion: "gimnasio",
    descripcion: `${r.nombre}: ${r.ejercicios} ejercicios, ${r.series} series, ${r.duracion} minutos. Con la animación de cada movimiento.`,
    contenido,
    scripts: `<script src="${base}assets/rutina.js${ver ? `?v=${ver}` : ""}"></script>`,
    ver,
  });
}
