// El Garaje - el planificador.
//
// Carga un GPX (un archivo del móvil o una de las rutas de la web), lo
// analiza en el navegador con el mismo código que las rutas al generar la
// web (assets/lib/*.mjs) y pinta lo mismo que una ficha de ruta: mapa, viento,
// perfil y subidas. Además calcula el horario de paso con el FTP o con una
// media en llano (assets/plan-modelo.mjs).
//
// Sobre la ruta se ponen puntos tocando el mapa o el perfil: paradas (paran
// el reloj), recordatorios de comer y beber y avisos. Un plan automático
// reparte los recordatorios por tiempo con el horario de paso, evitando las
// bajadas y las subidas duras, y comprueba si el agua llega.
//
// Nada sale del móvil: el archivo y el plan se guardan, si se puede, en el
// almacenamiento del navegador. A Open-Meteo solo van las coordenadas de la
// malla del viento (viento.js). El trazado solo sale si se pulsa «Buscar
// cerca de la ruta», hacia Overpass (OpenStreetMap), en cerca.js.

const nodo = document.getElementById("datos-planificar");
if (nodo) iniciar(JSON.parse(nodo.textContent));

async function iniciar(conf) {
  const V = "?v=" + conf.ver;
  const lib = (n) => import(conf.base + "assets/lib/" + n + V);
  const [gpx, puntosLib, render, formato, content, modelo, cerca] = await Promise.all([
    lib("gpx.mjs"),
    lib("puntos.mjs"),
    lib("render.mjs"),
    lib("formato.mjs"),
    lib("content.mjs"),
    import(conf.base + "assets/plan-modelo.mjs" + V),
    import(conf.base + "assets/cerca.js" + V),
  ]);
  const { esc } = content;
  const { km, entero, decimal } = formato;
  const TP = puntosLib.TIPOS_PUNTO;

  const $ = (id) => document.getElementById(id);
  const CLAVE_AJUSTES = "garaje-plan-ajustes";
  const CLAVE_COMIDA = "garaje-plan-comida";
  const CLAVE_GPX = "garaje-plan-gpx";
  const ZONA = "Europe/Madrid";
  const DIAS = 7;
  const MAX_BYTES = 30 * 1024 * 1024;

  // ------------------------------------------------------ tipos de punto
  const trazo = (d) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  /**
   * Lo que se puede poner sobre la ruta. Las paradas paran el reloj (con sus
   * minutos por defecto); los recordatorios y los avisos, no. "recarga": ahí
   * se rellenan los bidones. "come": ahí se come de verdad (reinicia la cuenta
   * de los geles).
   */
  const TIPOS = {
    desayuno: { grupo: "parada", etiqueta: "Desayuno o comida", min: 30, icono: TP.desayuno.icono, recarga: true, come: true },
    avituallamiento: { grupo: "parada", etiqueta: "Avituallamiento", min: 10, icono: TP.fuente.icono, recarga: true },
    descanso: { grupo: "parada", etiqueta: "Descanso o foto", min: 5, icono: TP.foto.icono },
    // beber: un bidón con tapón y agua dentro; gel: un rayo, la energía
    beber: { grupo: "recordatorio", etiqueta: "Beber", icono: trazo("M10 2.5h4v2.5h-4zM9 5h6l1 2.5V20a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 20V7.5zM8 13c1.4-1 2.6-1 4 0s2.6 1 4 0") },
    gel: { grupo: "recordatorio", etiqueta: "Gel", icono: '<path d="M13.5 2.5 5.5 13.5h5.2L9.5 21.5l9-12h-5.4z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>' },
    barrita: { grupo: "recordatorio", etiqueta: "Barrita", icono: trazo("M4 8.5h16a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 14v-4A1.5 1.5 0 0 1 4 8.5zM8.5 8.5v7M13.5 8.5v7") },
    sales: { grupo: "recordatorio", etiqueta: "Sales", icono: trazo("M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8zM12 8v8") },
    peligro: { grupo: "aviso", etiqueta: "Peligro", icono: TP.peligro.icono, aviso: true },
    cruce: { grupo: "aviso", etiqueta: "Cruce o desvío", icono: TP.cruce.icono },
    nota: { grupo: "aviso", etiqueta: "Nota", icono: TP.otro.icono },
  };
  const GRUPOS = { parada: "Paradas · paran el reloj", recordatorio: "Recordatorios · comer y beber", aviso: "Avisos" };
  const tiposDe = (g) => Object.keys(TIPOS).filter((t) => TIPOS[t].grupo === g);
  // waypoints del GPX donde hay agua: sirven para sugerir dónde rellenar
  const CON_AGUA = ["fuente", "tienda", "desayuno", "comida"];

  // El agua sube con el calor, sola: los ml/h que pone cada uno valen hasta
  // 20 °C y cada grado por encima suma un 5 %, como mucho el doble (a 30 °C,
  // un 50 % más). Es una regla sencilla y orientativa, no una medida de sudor.
  const AGUA_HASTA = 20, AGUA_POR_GRADO = 0.05, AGUA_TOPE = 2;
  const factorCalor = (t) => (t === null || t === undefined ? 1 : Math.min(AGUA_TOPE, 1 + Math.max(0, t - AGUA_HASTA) * AGUA_POR_GRADO));
  // avisos del tiempo en ruta
  const CALOR = 30, FRIO = 5, LLUVIA = 40;

  // -------------------------------------------------- almacenamiento local
  function leer(clave) {
    try { return JSON.parse(localStorage.getItem(clave) || "null"); } catch (e) { return null; }
  }
  function guardar(clave, valor) {
    try { localStorage.setItem(clave, JSON.stringify(valor)); return true; } catch (e) { return false; }
  }
  function borrar(clave) {
    try { localStorage.removeItem(clave); } catch (e) {}
  }

  // ------------------------------------------------------------- formatos
  const F_DIA = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", timeZone: ZONA });
  const F_HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });
  const hora = (ms) => F_HORA.format(new Date(ms));
  const diaHora = (ms) => F_DIA.format(new Date(ms)).replace(".", "") + ", " + hora(ms);
  function duracion(s) {
    const min = Math.round(s / 60);
    const h = Math.floor(min / 60), m = min % 60;
    return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
  }
  const litros = (ml) => decimal(ml / 1000) + " l";
  function proximaHora() {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d.getTime();
  }
  // <input type="datetime-local"> trabaja en hora local del dispositivo
  function aInput(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function deInput(texto) {
    const ms = new Date(texto).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const numero = (id) => parseFloat(String($(id).value).replace(",", "."));

  // -------------------------------------------------------------- ajustes
  function radio(nombre) {
    const r = document.querySelector(`input[name="${nombre}"]:checked`);
    return r ? r.value : "";
  }
  function ponerRadio(nombre, valor) {
    const r = document.querySelector(`input[name="${nombre}"][value="${valor}"]`);
    if (r) r.checked = true;
  }
  function ajustes() {
    return {
      modo: $("plan-sin-ftp").checked ? "media" : "ftp",
      ftp: numero("plan-ftp") || 0,
      peso: numero("plan-peso") || 0,
      intensidad: parseFloat(radio("plan-intensidad")) || 0.7,
      bici: radio("plan-bici") || "gravel",
      llanoKmh: numero("plan-kmh") || 0,
    };
  }
  function cargarAjustes() {
    const a = leer(CLAVE_AJUSTES);
    if (a) {
      if (a.ftp) $("plan-ftp").value = a.ftp;
      if (a.peso) $("plan-peso").value = a.peso;
      if (a.llanoKmh) $("plan-kmh").value = a.llanoKmh;
      if (a.intensidad) ponerRadio("plan-intensidad", String(a.intensidad));
      if (a.bici) ponerRadio("plan-bici", a.bici);
      $("plan-sin-ftp").checked = a.modo === "media";
    }
    const c = leer(CLAVE_COMIDA);
    if (c) {
      const poner = (id, v) => { if (v !== undefined && v !== null && v !== "") $(id).value = v; };
      poner("plan-carbs", c.carbs); poner("plan-g-gel", c.gGel); poner("plan-beber", c.beber);
      poner("plan-bidones", c.bidones); poner("plan-bidon-ml", c.bidonMl); poner("plan-agua", c.agua);
      poner("plan-g-barrita", c.gBarrita);
      $("plan-barritas").checked = !!c.barritas;
    }
  }
  function mostrarModo() {
    const sin = $("plan-sin-ftp").checked;
    $("plan-con-ftp").hidden = sin;
    $("plan-sin-ftp-campos").hidden = !sin;
    $("plan-g-barrita-campo").hidden = !$("plan-barritas").checked;
  }
  /** Lo del bloque "Comida y bebida". */
  function comida() {
    const n = (id, def) => { const v = numero(id); return Number.isFinite(v) && v >= 0 ? v : def; };
    return {
      carbs: n("plan-carbs", 60),
      gGel: Math.max(1, n("plan-g-gel", 25)),
      beber: n("plan-beber", 20),
      bidones: n("plan-bidones", 2),
      bidonMl: n("plan-bidon-ml", 750),
      agua: n("plan-agua", 500),
      barritas: $("plan-barritas").checked,
      gBarrita: Math.max(1, n("plan-g-barrita", 30)),
    };
  }

  // ---------------------------------------------------------------- estado
  const estado = {
    analisis: null,
    loc: null,
    nombre: "",
    slug: null,
    xml: "",
    waypoints: [],
    plan: [], // { id, metros, tipo, minutos, nota, auto }
    firmaPlan: null, // con qué horario se generó el plan automático
    salidaDeseada: proximaHora(),
    api: null, // el viento, cuando ha cargado: { elegir, horas, inicio, maximo, viento }
    iSalida: null,
    viento: null,
    horas: null,
    ultimo: null, // el último horario calculado
    sol: null, // { sale: [ms], pone: [ms] } de cada día de la previsión
    tiempo: null, // { temp: [], lluvia: [], noche: [] } por punto del perfil, a la hora de paso
    cerca: null, // { sitios, fecha, radio }: agua y comida de OpenStreetMap cerca de la ruta
    capaCerca: null,
  };
  let contador = 0;
  const nuevoId = () => "p" + Date.now().toString(36) + (contador++).toString(36);

  /** El plan guardado, también el de antes (solo { metros, minutos }). */
  function normalizarPlan(lista) {
    return (lista || [])
      .filter((p) => p && p.metros >= 0)
      .map((p) => {
        const tipo = TIPOS[p.tipo] ? p.tipo : "descanso";
        const q = { id: p.id || nuevoId(), metros: Math.round(p.metros), tipo, minutos: TIPOS[tipo].grupo === "parada" ? Math.max(1, Math.round(p.minutos || TIPOS[tipo].min)) : 0, nota: p.nota || "", auto: !!p.auto };
        if (p.osm) q.osm = p.osm; // añadido desde «Agua y comida en el camino»
        return q;
      })
      .sort((a, b) => a.metros - b.metros);
  }
  const paradasDelPlan = () => estado.plan.filter((p) => p.minutos > 0).map((p) => ({ metros: p.metros, minutos: p.minutos }));

  function avisar(texto, tipo) {
    const e = $("plan-estado");
    e.textContent = texto || "";
    e.className = "plan-estado" + (tipo ? " es-" + tipo : "");
  }

  /** Punto de la ruta a X metros, sobre el perfil (para las rutas de la web). */
  function localizadorDePerfil(perfil) {
    return {
      porDistancia(metros) {
        let lo = 0, hi = perfil.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (perfil[mid][0] < metros) lo = mid + 1; else hi = mid; }
        const b = perfil[lo], a = perfil[Math.max(0, lo - 1)];
        const t = b[0] - a[0] > 0 ? (metros - a[0]) / (b[0] - a[0]) : 0;
        return { lat: a[3] + (b[3] - a[3]) * t, lon: a[4] + (b[4] - a[4]) * t };
      },
    };
  }

  // ------------------------------------------------------------ cargar
  /** Una ruta de la web: sus datos ya analizados, los mismos que su ficha. */
  function cargarAnalizada(datos, slug, opciones = {}) {
    estado.analisis = datos;
    estado.loc = localizadorDePerfil(datos.perfil);
    estado.nombre = datos.nombre;
    estado.slug = slug;
    estado.xml = "";
    estado.waypoints = (datos.puntos || []).map((pt) => Object.assign({}, pt));
    estado.plan = normalizarPlan(opciones.plan);
    estado.firmaPlan = opciones.firmaPlan || null;
    estado.cerca = null;
    recordar();
    avisar(`Cargada «${estado.nombre}»: ${km(datos.distancia)} km.`, "ok");
    pintar();
    cercaGuardada();
    if (opciones.desplazar) $("plan-resultado").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Qué es el archivo cuando no es un GPX, para decir cómo conseguirlo. */
  function noEsGpx(texto) {
    const cab = texto.slice(0, 600);
    const exportar = " Expórtalo como GPX desde la app donde tienes la ruta y súbelo otra vez.";
    // un FIT es binario y lleva ".FIT" en el byte 8 de la cabecera
    if (/^[\s\S]{0,16}\.FIT/.test(cab)) return "Es un archivo FIT (Garmin, Coros, Wahoo), no un GPX." + exportar;
    if (/<TrainingCenterDatabase/i.test(cab)) return "Es un archivo TCX, no un GPX." + exportar;
    if (/<kml[\s>]/i.test(cab)) return "Es un archivo KML (Google Earth o Maps), no un GPX." + exportar;
    if (/^PK/.test(cab)) return "Es un archivo comprimido (ZIP o KMZ). Descomprímelo o expórtalo como GPX y súbelo otra vez.";
    return "Este archivo no es un GPX." + exportar;
  }

  function cargarXml(xml, nombre, opciones = {}) {
    if (!/<gpx[\s>]/i.test(xml)) {
      avisar(noEsGpx(xml), "error");
      return false;
    }
    const leido = gpx.parseGpx(xml);
    if (leido.points.length < 2) {
      avisar("Este GPX no tiene ningún track ni ruta que se pueda dibujar.", "error");
      return false;
    }
    let analisis;
    try {
      analisis = gpx.analizar(leido.points);
    } catch (e) {
      avisar("No se ha podido leer la ruta: " + e.message + ".", "error");
      return false;
    }
    estado.analisis = analisis;
    estado.loc = gpx.crearLocalizador(leido.points);
    estado.nombre = (leido.nombreGpx || nombre || "Ruta sin nombre").trim();
    estado.slug = null;
    estado.waypoints = puntosLib.puntosDelGpx(leido.waypoints, estado.loc);
    estado.plan = normalizarPlan(opciones.plan);
    estado.firmaPlan = opciones.firmaPlan || null;
    // se guarda la versión ligera (como la de descarga) para la próxima vez
    estado.xml = gpx.gpxLigero(leido.points, estado.nombre).xml;
    recordar();

    const sinAltitud = analisis.conAltitud ? "" : " Este GPX no trae altitud: no hay perfil ni subidas, y el horario va sin pendientes.";
    avisar(`Cargada «${estado.nombre}»: ${km(analisis.distancia)} km.${sinAltitud}`, sinAltitud ? "aviso" : "ok");
    estado.cerca = null;
    pintar();
    cercaGuardada();
    if (opciones.desplazar) $("plan-resultado").scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  }

  function recordar() {
    const ok = guardar(CLAVE_GPX, {
      nombre: estado.nombre,
      slug: estado.slug,
      xml: estado.slug ? "" : estado.xml,
      plan: estado.plan,
      firmaPlan: estado.firmaPlan,
    });
    $("plan-recordado").hidden = !ok;
    if (ok) $("plan-recordado-texto").textContent = `Este móvil recordará «${estado.nombre}» y su plan para la próxima vez.`;
  }

  async function cargarArchivo(archivo) {
    if (!archivo) return;
    if (archivo.size > MAX_BYTES) {
      avisar("El archivo pesa demasiado (más de 30 MB). ¿Seguro que es un GPX?", "error");
      return;
    }
    avisar("Leyendo el archivo…");
    try {
      const xml = await archivo.text();
      cargarXml(xml, archivo.name.replace(/\.gpx$/i, ""), { desplazar: true });
    } catch (e) {
      avisar("No se ha podido leer el archivo.", "error");
    }
  }

  async function cargarRuta(slug, desplazar, guardado) {
    const ruta = conf.rutas.find((r) => r.slug === slug);
    if (!ruta) return;
    avisar("Cargando «" + ruta.nombre + "»…");
    try {
      const r = await fetch(conf.base + "planificar/rutas/" + encodeURIComponent(slug) + ".json" + V);
      if (!r.ok) throw new Error("HTTP " + r.status);
      if (modelo.BICIS[ruta.bici]) ponerRadio("plan-bici", ruta.bici);
      cargarAnalizada(await r.json(), slug, Object.assign({ desplazar }, guardado || {}));
      $("plan-mis-rutas").value = slug;
    } catch (e) {
      avisar("No se ha podido cargar esa ruta. Prueba otra vez dentro de un rato.", "error");
    }
  }

  // ---------------------------------------------------------- el horario
  function calcular(conViento) {
    const a = estado.analisis;
    if (!a) return;
    const usar = conViento && estado.viento && estado.horas && estado.iSalida !== null;
    estado.ultimo = modelo.horario({
      perfil: a.perfil,
      ajustes: ajustes(),
      paradas: paradasDelPlan(),
      viento: usar ? estado.viento : null,
      horaSalida: usar ? estado.horas[estado.iSalida] : estado.salidaDeseada,
      horas: usar ? estado.horas : null,
    });
    estado.ultimo.salida = usar ? estado.horas[estado.iSalida] : estado.salidaDeseada;
    estado.ultimo.conViento = !!usar;
    return estado.ultimo;
  }

  /** Cambia la hora de salida en el viento (si ha cargado) o recalcula sin él. */
  function elegirSalida(ms) {
    estado.salidaDeseada = ms;
    const api = estado.api;
    if (api) {
      const i = Math.round((ms - api.horas[0]) / 3600000);
      const dentro = Math.max(api.inicio, Math.min(api.maximo, i));
      if (dentro !== i) {
        avisar(
          i > api.maximo
            ? `La previsión del viento llega hasta ${diaHora(api.horas[api.horas.length - 1])}: he puesto la última salida con la que te da tiempo a terminar dentro.`
            : "Esa hora ya ha pasado: he puesto la primera que queda.",
          "aviso"
        );
      }
      api.elegir(dentro);
    } else {
      calcular(false);
      pintarTiempos();
    }
  }

  function recalcular() {
    if (!estado.analisis) return;
    if (estado.api && estado.iSalida !== null) estado.api.elegir(estado.iSalida);
    else { calcular(false); pintarTiempos(); }
  }

  function indiceEn(metros) {
    const p = estado.analisis.perfil;
    let lo = 0, hi = p.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (p[mid][0] < metros) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  /** Hora de paso (ms) por un punto; en una parada, la de llegada a ella. */
  function horaEn(metros, minutosParada) {
    const u = estado.ultimo;
    if (!u) return null;
    return u.salida + u.segundos[indiceEn(metros)] * 1000 - (minutosParada || 0) * 60000;
  }

  /** Segundos en movimiento hasta cada punto del perfil (sin las paradas). */
  function enMovimiento() {
    const u = estado.ultimo, p = estado.analisis.perfil;
    const paradas = paradasDelPlan();
    return p.map((pt, i) => {
      let parado = 0;
      for (const pa of paradas) if (pa.metros <= pt[0]) parado += pa.minutos * 60;
      return u.segundos[i] - parado;
    });
  }

  // ----------------------------------------------------- los puntos
  /** Waypoints del GPX y puntos del plan, listos para el mapa y las listas. */
  function puntosDelPlan() {
    const deGpx = estado.waypoints.map((w) => Object.assign({}, w, {
      icono: (TP[w.tipo] || TP.otro).icono,
      grupo: "gpx",
    }));
    const propios = estado.plan.map((p) => {
      const t = TIPOS[p.tipo];
      const sitio = estado.loc.porDistancia(p.metros);
      const texto = [p.minutos ? `${p.minutos} min` : "", p.nota].filter(Boolean).join(" · ");
      return {
        id: p.id,
        tipo: p.tipo,
        grupo: t.grupo,
        auto: p.auto,
        etiqueta: t.etiqueta,
        texto,
        minutos: p.minutos,
        km: Math.round(p.metros / 100) / 10,
        metros: p.metros,
        lat: sitio.lat,
        lon: sitio.lon,
        aviso: !!t.aviso,
        icono: t.icono,
        clase: (t.grupo === "recordatorio" ? "es-recordatorio" + (p.auto ? " es-auto" : "") : t.grupo === "parada" ? "es-parada" : "") + " es-" + p.tipo,
      };
    });
    return deGpx.concat(propios).sort((a, b) => a.metros - b.metros);
  }

  // --------------------------------------------------- lo que se pinta
  function pintar(conservarVista) {
    const a = estado.analisis;
    // el mapa anterior fuera: cada vez se monta de nuevo, con los puntos al día
    let vista = null;
    if (window.GarajeMapa && window.GarajeMapa.mapa && window.GarajeMapa.tipo === "ruta") {
      if (conservarVista) {
        try { vista = { centro: window.GarajeMapa.mapa.getCenter(), zoom: window.GarajeMapa.mapa.getZoom() }; } catch (e) {}
      }
      try { window.GarajeMapa.mapa.remove(); } catch (e) {}
      window.GarajeMapa = null;
    }
    estado.api = null;
    estado.iSalida = null;
    estado.viento = null;
    estado.horas = null;

    const puntos = puntosDelPlan();
    const enPerfil = puntos.filter((p) => p.grupo !== "recordatorio");
    const listaPrincipal = puntos.filter((p) => p.grupo !== "recordatorio");
    const recordatorios = puntos.filter((p) => p.grupo === "recordatorio");
    const r = Object.assign({}, a, { nombre: estado.nombre });
    const fila = (pt) => `<li class="plan-punto${pt.auto ? " es-auto" : ""}">
        <button type="button" class="parada" data-metros="${Math.round(pt.metros)}">
          <span class="parada-km">km ${decimal(pt.km)}</span>
          <span class="parada-texto"><svg class="plan-icono${pt.tipo ? " es-" + pt.tipo : ""}" viewBox="0 0 24 24" aria-hidden="true">${pt.icono}</svg><b>${esc(pt.etiqueta)}</b>${pt.texto ? ` ${esc(pt.texto)}` : ""}${pt.auto ? ' <small class="plan-auto">auto</small>' : ""}</span>
        </button>
        ${pt.id ? `<button type="button" class="plan-editar" data-editar="${pt.id}" aria-label="Editar ${esc(pt.etiqueta)} del km ${decimal(pt.km)}">Editar</button>` : ""}
      </li>`;
    const res = $("plan-resultado");
    res.innerHTML = `
  <section class="panel c12 plan-cifras">
    <h2 class="plan-nombre">${esc(estado.nombre)}</h2>
    <div class="datos">
      ${render.dato(km(a.distancia), "km", "Distancia", { grande: true })}
      ${a.conAltitud ? render.dato(entero(a.desnivelPositivo), "m", "Desnivel positivo", { grande: true }) : ""}
      <div class="dato grande"><b id="plan-mov">…</b><span>En movimiento</span></div>
      <div class="dato grande"><b id="plan-llegada">…</b><span id="plan-llegada-etiqueta">Llegada</span></div>
      <div class="dato grande"><b id="plan-media">…</b><span>Media en movimiento</span></div>
    </div>
    <p class="plan-modelo" id="plan-modelo"></p>
    <div class="plan-descarga">
      <button type="button" class="plan-descargar" id="plan-descargar">
        Descargar GPX con tus puntos
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 20h16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <button type="button" class="plan-compartir" id="plan-compartir">${navigator.share ? "Compartir el plan" : "Copiar el plan"}</button>
      <p class="plan-ayuda" id="plan-descargar-pie"></p>
    </div>
  </section>

  <section class="panel ajustado c12 plan-mapa">
    <div id="mapa" class="mapa"></div>
    <p class="plan-pista-mapa">Toca la ruta, en el mapa o en el perfil, para añadir una parada, un recordatorio o un aviso.</p>
  </section>

  ${render.panelViento("Las flechas dan el viento a la hora elegida. Los colores de la ruta, el horario y la llegada usan el de la hora a la que pasarías por cada tramo con tu ritmo.")}

  <section class="panel c12 plan-tiempo">
    <h2 class="titulo-panel">Tiempo en ruta</h2>
    <div id="plan-tiempo"><p class="plan-ayuda">Cargando la previsión…</p></div>
  </section>

  ${a.conAltitud ? `<section class="panel ajustado c12">${render.silueta(a.perfil, { puntos: enPerfil, subidas: a.subidas || [], hero: true })}</section>` : ""}

  <section class="panel c5 columna-lateral">
    ${render.bloqueSubidas(r)}
    <div class="bloque-lateral">
      <h2 class="titulo-panel">Paradas y avisos</h2>
      ${listaPrincipal.length ? `<ul class="paradas">${listaPrincipal.map(fila).join("")}</ul>` : `<p class="plan-ayuda">Aún no hay ninguno. Toca la ruta para añadirlos.</p>`}
    </div>
    ${
      recordatorios.length
        ? `<details class="bloque-lateral plan-recordatorios">
      <summary><h2 class="titulo-panel">Comer y beber · ${recordatorios.length}</h2></summary>
      <ul class="paradas">${recordatorios.map(fila).join("")}</ul>
    </details>`
        : ""
    }
  </section>

  <section class="panel c7 plan-horario-panel">
    <h2 class="titulo-panel">Horario de paso</h2>
    <div class="tabla-scroll"><table class="plan-horario"><thead><tr><th>Km</th><th>Hora</th><th>Altitud</th><th>Tiempo</th><th>Viento</th></tr></thead><tbody id="plan-horario"></tbody></table></div>
  </section>`;
    res.hidden = false;

    // primero sin viento, para tener cifras al momento
    calcular(false);
    const vMedia = estado.ultimo.movimiento > 0 ? a.distancia / estado.ultimo.movimiento : 5;

    window.GarajeRuta.iniciar({
      trazado: a.trazado,
      perfil: a.perfil,
      inicio: a.inicio,
      fin: a.fin,
      distancia: a.distancia,
      velocidad: vMedia,
      puntos: puntos.map((pt) => ({
        id: pt.id, lat: pt.lat, lon: pt.lon, km: pt.km, etiqueta: pt.etiqueta, texto: pt.texto,
        aviso: pt.aviso, icono: pt.icono, clase: pt.clase || "",
      })),
      plan: {
        dias: DIAS,
        tiempo: true,
        duracionHoras: () => (estado.ultimo ? estado.ultimo.total / 3600 : 4),
        tiempoDePaso: (iSalida, viento, horas) => {
          estado.iSalida = iSalida;
          estado.viento = viento;
          estado.horas = horas;
          return calcular(true).segundos;
        },
        alActualizar: () => {
          // la primera vez la pone el viento en "ahora": no es la elegida
          if (!estado.api) return;
          estado.salidaDeseada = estado.horas[estado.iSalida];
          $("plan-salida").value = aInput(estado.salidaDeseada);
          pintarTiempos();
        },
        alCargar: (api) => {
          estado.api = api;
          estado.sol = api.sol || null;
          elegirSalida(estado.salidaDeseada);
        },
        alFallar: () => {
          estado.api = null;
          calcular(false);
          pintarTiempos();
        },
        globo: (metros) => {
          const u = estado.ultimo;
          if (!u) return "";
          const i = indiceEn(metros);
          let texto = "a las " + hora(u.salida + u.segundos[i] * 1000);
          const w = vientoEnPunto(i);
          if (w) texto += " · viento " + Math.round(w.vel) + " km/h " + w.relacion;
          const t = estado.tiempo;
          if (t && t.temp[i] !== null) texto += " · " + Math.round(t.temp[i]) + " °C" + (t.lluvia[i] !== null ? " · lluvia " + Math.round(t.lluvia[i]) + " %" : "") + (t.noche[i] ? " · de noche" : "");
          return texto;
        },
        alTocarRuta: (metros) => abrirAnadir(metros),
        alTocarPerfil: (metros) => abrirAnadir(metros),
        alTocarPunto: (id) => abrirEditar(id),
      },
    });
    if (vista && window.GarajeMapa && window.GarajeMapa.mapa) window.GarajeMapa.mapa.setView(vista.centro, vista.zoom, { animate: false });
    pintarCercaMapa();
    pintarTiempos();
  }

  /** El viento en un punto del perfil a la hora de paso, y cómo te pilla. */
  function vientoEnPunto(i) {
    const u = estado.ultimo;
    if (!u || !u.conViento || !estado.viento) return null;
    const p = estado.analisis.perfil;
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
    const h = Math.max(0, Math.min(estado.horas.length - 1, Math.round((u.salida + u.segundos[i] * 1000 - estado.horas[0]) / 3600000)));
    const w = estado.viento(p[i][3], p[i][4], h);
    const GV = window.GarajeViento;
    let relacion = "lateral", clase = "lateral";
    if (GV && (a[3] !== b[3] || a[4] !== b[4])) {
      const dif = GV.diferencia(GV.rumbo([a[3], a[4]], [b[3], b[4]]), w.dir);
      if (dif < GV.LIMITE_CARA) { relacion = "de cara"; clase = "cara"; }
      else if (dif > GV.LIMITE_FAVOR) { relacion = "a favor"; clase = "favor"; }
    }
    return { vel: w.vel, dir: w.dir, relacion, clase, de: GV ? GV.deDonde(w.dir) : "" };
  }

  /** ¿Es de noche a esa hora? Entre la puesta de un día y la salida del siguiente. */
  function esNoche(ms) {
    const sol = estado.sol;
    if (!sol) return false;
    return !sol.sale.some((sale, d) => ms >= sale && ms <= sol.pone[d]);
  }

  /** Temperatura, lluvia y luz en cada punto del perfil, a la hora de paso. */
  function tiempoEnRuta() {
    const u = estado.ultimo, a = estado.analisis;
    if (!u || !u.conViento || !estado.viento || !estado.horas) return null;
    const p = a.perfil;
    const temp = [], lluvia = [], noche = [];
    let hay = false;
    for (let i = 0; i < p.length; i++) {
      const ms = u.salida + u.segundos[i] * 1000;
      const h = Math.max(0, Math.min(estado.horas.length - 1, Math.round((ms - estado.horas[0]) / 3600000)));
      const w = estado.viento(p[i][3], p[i][4], h);
      temp.push(w.temp === undefined ? null : w.temp);
      lluvia.push(w.lluvia === undefined ? null : w.lluvia);
      noche.push(esNoche(ms));
      if (w.temp !== null && w.temp !== undefined) hay = true;
    }
    return hay ? { temp, lluvia, noche } : null;
  }

  function pintarTiempos() {
    const u = estado.ultimo;
    const a = estado.analisis;
    if (!u || !a || !$("plan-mov")) return;
    estado.tiempo = tiempoEnRuta();
    $("plan-mov").textContent = duracion(u.movimiento);
    $("plan-llegada").textContent = hora(u.salida + u.total * 1000);
    $("plan-llegada-etiqueta").textContent = "Llegada · " + F_DIA.format(new Date(u.salida + u.total * 1000)).replace(".", "") + (u.parado ? ` · ${duracion(u.parado)} parado` : "");
    $("plan-media").innerHTML = `${decimal((a.distancia / u.movimiento) * 3.6)}<small>km/h</small>`;

    // cómo se ha calculado
    const aj = ajustes();
    const BICI = { carretera: "carretera", gravel: "gravel", btt: "MTB" }[aj.bici] || aj.bici;
    let texto;
    if (u.conFtp) {
      texto = `Con una media de ${Math.round(u.vatios)} W en movimiento (el ${Math.round(aj.intensidad * 100)} % de tu FTP de ${Math.round(aj.ftp)} W), sin pedalear en las bajadas de más del 5 %, ${decimal(aj.peso)} kg en total y bici de ${BICI}`;
      texto += u.conViento ? ", con el viento de cada tramo a la hora a la que pasas." : ". Aún sin viento: está cargando la previsión o no ha podido cargarse.";
    } else if (aj.modo === "ftp") {
      texto = `Escribe tu FTP y tu peso para calcularlo con tu potencia y con el viento. Mientras, uso ${decimal(u.llano)} km/h de media en llano, sin viento.`;
    } else {
      texto = `Con ${decimal(u.llano)} km/h de media en llano, más lento al subir y más rápido al bajar. Este modo no tiene en cuenta el viento.`;
    }
    if (u.salida - Date.now() > 72 * 3600000) texto += " A más de 3 días vista la previsión del viento es orientativa.";
    $("plan-modelo").textContent = texto;

    // el horario: cada 10 km (cada 5 en rutas cortas), los puntos y la llegada
    const p = a.perfil;
    const total = p[p.length - 1][0];
    const paso = total < 40000 ? 5000 : 10000;
    const marcas = [];
    for (let m = 0; m < total - paso * 0.3; m += paso) marcas.push({ metros: m });
    puntosDelPlan().forEach((pt) => marcas.push({ metros: pt.metros, punto: pt }));
    marcas.push({ metros: total, llegada: true });
    marcas.sort((x, y) => x.metros - y.metros || (x.punto ? 1 : 0) - (y.punto ? 1 : 0));
    $("plan-horario").innerHTML = marcas
      .map((mk) => {
        const i = indiceEn(mk.metros);
        const pt = mk.punto;
        const t = horaEn(mk.metros, pt && pt.minutos);
        const w = vientoEnPunto(i);
        const viento = w
          ? `<span class="plan-viento"><i style="background:${window.GarajeViento ? window.GarajeViento.colorDe(w.vel) : "#888"}"></i>${Math.round(w.vel)} km/h del ${w.de}</span> <span class="plan-rel v-${w.clase}-texto">${w.relacion}</span>`
          : `<span class="plan-sin">—</span>`;
        let etiqueta = "";
        let clase = "";
        if (mk.llegada) { etiqueta = "Llegada"; clase = "es-llegada"; }
        else if (pt) {
          etiqueta = `<svg class="plan-icono es-${pt.tipo}" viewBox="0 0 24 24" aria-hidden="true">${pt.icono}</svg>${esc(pt.etiqueta)}${pt.texto ? " · " + esc(pt.texto) : ""}`;
          clase = pt.grupo === "recordatorio" ? "es-recordatorio" : pt.grupo === "parada" ? "es-parada" : "es-punto";
        }
        return `<tr${clase ? ` class="${clase}"` : ""}>
          <td>${decimal(mk.metros / 1000)}${etiqueta ? `<small>${etiqueta}</small>` : ""}</td>
          <td>${hora(t)}</td>
          <td>${p[i][1] === null ? "—" : entero(p[i][1]) + " m"}</td>
          <td>${celdaTiempo(i)}</td>
          <td>${mk.llegada || (pt && pt.grupo === "recordatorio") ? "" : viento}</td>
        </tr>`;
      })
      .join("");

    pintarTiempo();
    pintarResumenComida();
    pintarCerca();
    const n = puntosDelPlan().length;
    $("plan-descargar-pie").textContent = n
      ? `El track y ${n} ${n === 1 ? "punto" : "puntos"} (paradas, recordatorios, avisos y los que ya traía la ruta), cada uno con su kilómetro y la hora a la que pasas con la salida elegida.`
      : "Aún no hay puntos: toca la ruta para añadir paradas, recordatorios o avisos, o genera el plan de comida y bebida.";
  }

  // ------------------------------------------------------ tiempo en ruta
  function celdaTiempo(i) {
    const t = estado.tiempo;
    if (!t || t.temp[i] === null) return '<span class="plan-sin">—</span>';
    const calor = t.temp[i] >= CALOR ? " es-calor" : t.temp[i] <= FRIO ? " es-frio" : "";
    return `<span class="plan-temp${calor}">${Math.round(t.temp[i])} °C</span>` +
      (t.lluvia[i] !== null && t.lluvia[i] >= 10 ? ` <span class="plan-lluvia${t.lluvia[i] >= LLUVIA ? " es-alta" : ""}">${Math.round(t.lluvia[i])} %</span>` : "") +
      (t.noche[i] ? ' <span class="plan-noche">de noche</span>' : "");
  }

  /** Tramos seguidos (índices del perfil) que cumplen una condición. */
  function tramos(cumple) {
    const p = estado.analisis.perfil, res = [];
    let ini = null;
    for (let i = 0; i < p.length; i++) {
      if (cumple(i)) { if (ini === null) ini = i; }
      else if (ini !== null) { res.push([ini, i - 1]); ini = null; }
    }
    if (ini !== null) res.push([ini, p.length - 1]);
    return res;
  }

  /** Lo que hay que saber del tiempo: frases cortas, para la página y el texto. */
  function avisosTiempo() {
    const t = estado.tiempo, u = estado.ultimo, p = estado.analisis.perfil;
    if (!t) return [];
    const kmDe = (i) => decimal(p[i][0] / 1000);
    const horaDe = (i) => hora(u.salida + u.segundos[i] * 1000);
    const avisos = [];
    const temps = t.temp.filter((x) => x !== null);
    const iMax = t.temp.indexOf(Math.max(...temps)), iMin = t.temp.indexOf(Math.min(...temps));
    const calor = tramos((i) => t.temp[i] !== null && t.temp[i] >= CALOR);
    if (calor.length) avisos.push({ tipo: "calor", texto: `Calor: pasas de ${CALOR} °C desde el km ${kmDe(calor[0][0])} (${horaDe(calor[0][0])}), con ${Math.round(t.temp[iMax])} °C como máximo hacia el km ${kmDe(iMax)}.` });
    if (t.temp[iMin] <= FRIO) avisos.push({ tipo: "frio", texto: `Frío: ${Math.round(t.temp[iMin])} °C hacia el km ${kmDe(iMin)} (${horaDe(iMin)}).` });
    const lluvia = tramos((i) => t.lluvia[i] !== null && t.lluvia[i] >= LLUVIA);
    if (lluvia.length) {
      const pico = Math.max(...t.lluvia.filter((x) => x !== null));
      const tr = lluvia[0];
      avisos.push({ tipo: "lluvia", texto: `Lluvia: hasta un ${Math.round(pico)} % de probabilidad${lluvia.length === 1 ? ` entre el km ${kmDe(tr[0])} y el ${kmDe(tr[1])} (${horaDe(tr[0])}–${horaDe(tr[1])})` : ` en ${lluvia.length} tramos, el primero desde el km ${kmDe(tr[0])} (${horaDe(tr[0])})`}.` });
    }
    const noche = tramos((i) => t.noche[i]);
    if (noche.length) {
      const ultimo = p.length - 1;
      const partes = noche.map(([a, b]) =>
        a === 0 ? `sales de noche y amanece hacia el km ${kmDe(b)} (${horaDe(b)})` : b === ultimo ? `anochece hacia el km ${kmDe(a)} (${horaDe(a)}): los últimos ${km(p[ultimo][0] - p[a][0])} km van sin luz del día` : `de noche entre el km ${kmDe(a)} y el ${kmDe(b)}`
      );
      avisos.push({ tipo: "noche", texto: "Luz: " + partes.join("; ") + ". Lleva luces." });
    } else if (estado.sol) {
      avisos.push({ tipo: "luz", texto: "Luz: toda la ruta con luz del día." });
    }
    return avisos;
  }

  /** El panel "Tiempo en ruta": cifras, gráfica a lo largo de la ruta y avisos. */
  function pintarTiempo() {
    const caja = $("plan-tiempo");
    if (!caja) return;
    const t = estado.tiempo, u = estado.ultimo, p = estado.analisis.perfil;
    if (!t) {
      caja.innerHTML = `<p class="plan-ayuda">${u && u.conViento ? "La previsión no trae temperatura para esta zona." : estado.api === null && estado.viento === null ? "Cargando la previsión… Si no carga, el horario se calcula sin tiempo." : "Sin previsión del tiempo."}</p>`;
      return;
    }
    const temps = t.temp.filter((x) => x !== null), lluvias = t.lluvia.filter((x) => x !== null);
    const tMin = Math.min(...temps), tMax = Math.max(...temps), lMax = lluvias.length ? Math.max(...lluvias) : null;
    const llegada = u.salida + u.total * 1000;
    let luz = "";
    if (estado.sol) {
      const d = estado.sol.pone.findIndex((pone, k) => llegada <= pone || mismoDia(pone, llegada));
      if (d >= 0) luz = `anochece ${hora(estado.sol.pone[d])}`;
    }
    // la gráfica: temperatura (línea), lluvia (barras) y la noche (sombra), por kilómetro
    const W = 1000, H = 120, total = p[p.length - 1][0];
    const X = (m) => ((m / total) * W).toFixed(1);
    const bajo = Math.floor(tMin - 2), alto = Math.ceil(tMax + 2);
    const Y = (v) => (H - 8 - ((v - bajo) / (alto - bajo)) * (H - 30)).toFixed(1);
    const sombra = tramos((i) => t.noche[i]).map(([a, b]) => `<rect class="pt-noche" x="${X(p[a][0])}" y="0" width="${Math.max(2, X(p[b][0]) - X(p[a][0]))}" height="${H}"/>`).join("");
    const barras = p.map((q, i) => (t.lluvia[i] ? `<rect class="pt-lluvia" x="${X(q[0])}" y="${(H - (t.lluvia[i] / 100) * 50).toFixed(1)}" width="${Math.max(1.5, W / p.length).toFixed(1)}" height="${((t.lluvia[i] / 100) * 50).toFixed(1)}"/>` : "")).join("");
    const linea = p.map((q, i) => (t.temp[i] === null ? "" : `${X(q[0])},${Y(t.temp[i])}`)).filter(Boolean).join(" ");
    const marcasKm = [];
    const pasoKm = total > 80000 ? 20 : total > 40000 ? 10 : 5;
    for (let k = pasoKm; k * 1000 < total; k += pasoKm) marcasKm.push(`<span style="left:${((k * 1000) / total) * 100}%">${k}</span>`);
    const avisos = avisosTiempo();
    caja.innerHTML = `<div class="datos plan-tiempo-datos">
        ${render.dato(`${Math.round(tMin)}–${Math.round(tMax)}`, "°C", "Temperatura al pasar")}
        ${lMax !== null ? render.dato(Math.round(lMax), "%", "Lluvia, como mucho") : ""}
        ${luz ? render.dato(luz.replace("anochece ", ""), "", "Anochece") : ""}
      </div>
      <div class="plan-grafica">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Temperatura y probabilidad de lluvia a lo largo de la ruta, a la hora de paso">
          ${sombra}${barras}
          <polyline class="pt-temp" points="${linea}"/>
        </svg>
        <span class="pt-eje pt-max" style="top:${(Y(tMax) / H) * 100}%">${Math.round(tMax)} °C</span>
        <span class="pt-eje pt-min" style="top:${(Y(tMin) / H) * 100}%">${Math.round(tMin)} °C</span>
        <div class="pt-regla">${marcasKm.join("")}</div>
      </div>
      <div class="plan-tiempo-leyenda"><span><i class="pt-l-temp"></i>Temperatura</span><span><i class="pt-l-lluvia"></i>Probabilidad de lluvia</span>${t.noche.some(Boolean) ? '<span><i class="pt-l-noche"></i>De noche</span>' : ""}</div>
      ${avisos.length ? `<ul class="plan-tiempo-avisos">${avisos.map((a) => `<li class="es-${a.tipo}">${esc(a.texto)}</li>`).join("")}</ul>` : ""}
      <p class="plan-ayuda">Temperatura a 2 m del suelo y probabilidad de lluvia de Open-Meteo, en cada punto a la hora a la que pasarías. Salida y puesta del sol, las de la zona.</p>`;
  }
  function mismoDia(a, b) {
    const f = new Intl.DateTimeFormat("es-ES", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONA });
    return f.format(new Date(a)) === f.format(new Date(b));
  }

  // ------------------------------------------------------- descargar GPX
  const xmlEsc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  /** Altitud en un punto de la ruta, del perfil. */
  function altitudEn(metros) {
    const p = estado.analisis.perfil;
    const i = indiceEn(metros);
    return p[i] && p[i][1] !== null && p[i][1] !== undefined ? p[i][1] : null;
  }

  /**
   * El GPX con los puntos: el track (el mismo que se descarga de la ruta,
   * aligerado) y un <wpt> por cada parada, recordatorio y aviso, y por cada
   * punto que ya traía la ruta. El nombre es corto, para la pantalla del GPS;
   * la descripción lleva el kilómetro, la hora de paso y la nota.
   */
  async function gpxConPuntos() {
    let xml = estado.xml;
    if (!xml && estado.slug) {
      if (!estado.xmlRuta || estado.xmlRuta.slug !== estado.slug) {
        const r = await fetch(conf.base + "gpx/" + encodeURIComponent(estado.slug) + ".gpx" + V);
        if (!r.ok) throw new Error("HTTP " + r.status);
        estado.xmlRuta = { slug: estado.slug, xml: await r.text() };
      }
      xml = estado.xmlRuta.xml;
    }
    if (!xml) throw new Error("sin track");
    const u = estado.ultimo;
    const wpts = puntosDelPlan()
      .map((pt) => {
        const t = u ? horaEn(pt.metros, pt.minutos) : null;
        const nombre = (pt.etiqueta + (pt.grupo !== "gpx" && pt.texto ? " · " + pt.texto : "")).slice(0, 40);
        const ti = estado.tiempo ? indiceEn(pt.metros) : -1;
        const desc = [
          `km ${decimal(pt.km)}`,
          t ? `pasas a las ${hora(t)} (${F_DIA.format(new Date(t)).replace(".", "")})` : "",
          ti >= 0 && estado.tiempo.temp[ti] !== null ? `${Math.round(estado.tiempo.temp[ti])} °C` : "",
          pt.grupo === "gpx" ? pt.texto : "",
        ].filter(Boolean).join(" · ");
        const ele = altitudEn(pt.metros);
        return `  <wpt lat="${pt.lat.toFixed(6)}" lon="${pt.lon.toFixed(6)}">${ele !== null ? `\n    <ele>${ele.toFixed(1)}</ele>` : ""}
    <name>${xmlEsc(nombre)}</name>
    <desc>${xmlEsc(desc)}</desc>
    <type>${xmlEsc(pt.etiqueta)}</type>
  </wpt>`;
      })
      .join("\n");
    // los <wpt> van antes del track (es el orden del estándar GPX 1.1)
    let salida = xml.replace(/\s*<wpt\b[\s\S]*?<\/wpt>/gi, "");
    const corte = salida.search(/<trk\b/i);
    if (wpts) salida = corte >= 0 ? salida.slice(0, corte) + wpts.trim() + "\n " + salida.slice(corte) : salida.replace(/<\/gpx>\s*$/i, wpts + "\n</gpx>\n");
    return salida;
  }

  function nombreArchivo() {
    const base = (estado.slug || estado.nombre || "ruta")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "ruta";
    return base + "-plan.gpx";
  }

  async function descargarGpx() {
    const boton = $("plan-descargar");
    boton.disabled = true;
    try {
      const xml = await gpxConPuntos();
      const url = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = nombreArchivo();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      const n = puntosDelPlan().length;
      tostada(`Descargado ${a.download} con ${n} ${n === 1 ? "punto" : "puntos"}.`);
    } catch (e) {
      tostada("No se ha podido preparar el GPX. Prueba otra vez dentro de un rato.");
    } finally {
      boton.disabled = false;
    }
  }

  // ------------------------------------------- el plan, como texto
  /** El plan para mandarlo a la grupeta: texto plano, sin adornos. */
  function textoPlan() {
    const u = estado.ultimo, a = estado.analisis;
    const aj = ajustes(), cfg = comida();
    const L = [];
    L.push(`${estado.nombre} · ${km(a.distancia)} km${a.conAltitud ? ` · ${entero(a.desnivelPositivo)} m de desnivel` : ""}`);
    L.push(`Salida: ${diaHora(u.salida)} · Llegada: ${hora(u.salida + u.total * 1000)}`);
    L.push(`${duracion(u.movimiento)} en movimiento${u.parado ? ` y ${duracion(u.parado)} parado` : ""} · media de ${decimal((a.distancia / u.movimiento) * 3.6)} km/h`);
    if (u.conFtp) L.push(`Ritmo: ${Math.round(u.vatios)} W de media (el ${Math.round(aj.intensidad * 100)} % del FTP)`);
    const viento = $("viento-resumen");
    if (u.conViento && viento && viento.textContent.trim()) L.push(`Viento: ${viento.textContent.trim()}`);
    const t = estado.tiempo;
    if (t) {
      const temps = t.temp.filter((x) => x !== null), lluvias = t.lluvia.filter((x) => x !== null);
      L.push(`Tiempo: de ${Math.round(Math.min(...temps))} a ${Math.round(Math.max(...temps))} °C${lluvias.length ? ` · lluvia como mucho ${Math.round(Math.max(...lluvias))} %` : ""}`);
      avisosTiempo().filter((x) => x.tipo !== "luz").forEach((x) => L.push(`- ${x.texto}`));
    }
    const puntos = puntosDelPlan().filter((pt) => pt.grupo !== "recordatorio");
    if (puntos.length) {
      L.push("");
      L.push("Paradas y avisos:");
      puntos.forEach((pt) => {
        const h = horaEn(pt.metros, pt.minutos);
        L.push(`- km ${decimal(pt.km)}${h ? ` (${hora(h)})` : ""}: ${pt.etiqueta}${pt.texto ? ` · ${pt.texto}` : ""}`);
      });
    }
    const cuenta = (tipo) => estado.plan.filter((x) => x.tipo === tipo).length;
    const llevar = [];
    if (cuenta("gel")) llevar.push(`${cuenta("gel")} ${cuenta("gel") === 1 ? "gel" : "geles"}`);
    if (cuenta("barrita")) llevar.push(`${cuenta("barrita")} ${cuenta("barrita") === 1 ? "barrita" : "barritas"}`);
    if (cuenta("sales")) llevar.push(`sales (${cuenta("sales")})`);
    const agua = cuentaAgua(cfg, enMovimiento());
    llevar.push(`${litros(agua.total)} de agua${cfg.bidones ? ` (${cfg.bidones} × ${entero(cfg.bidonMl)} ml${agua.recargas ? `, rellenando ${agua.recargas} ${agua.recargas === 1 ? "vez" : "veces"}` : ""})` : ""}`);
    L.push("");
    L.push(`Llevar: ${llevar.join(", ")}`);
    if (agua.seco) L.push(`Ojo: sin más recargas, el agua se acaba hacia el km ${decimal(agua.seco.metros / 1000)}.`);
    // agua por el camino, de OpenStreetMap
    if (estado.cerca && estado.cerca.sitios.length) {
      const kms = (cats) => {
        const res = [];
        for (const x of puntosDeRecarga()) if (x.origen === "osm" && cats.includes(x.sitio.cat) && !res.some((m) => Math.abs(m - x.metros) < 1000)) res.push(x.metros);
        return res;
      };
      const lista = (ms) => ms.slice(0, 12).map((m) => decimal(m / 1000)).join(", ") + (ms.length > 12 ? ` y ${ms.length - 12} más` : "");
      const fuentes = kms(["agua"]), tiendas = kms(["tienda", "gasolinera", "bar"]);
      if (fuentes.length || tiendas.length) {
        L.push("");
        L.push("Agua por el camino (OpenStreetMap):");
        if (fuentes.length) L.push(`- Fuentes potables en el km ${lista(fuentes)}`);
        if (tiendas.length) L.push(`- Tiendas, gasolineras o bares en el km ${lista(tiendas)}`);
      }
      const largo = tramosSinAgua()[0];
      if (largo) L.push(`- Tramo más largo sin agua: del km ${decimal(largo.desde / 1000)} al ${decimal(largo.hasta / 1000)} (${duracion(largo.segundos)}${cfg.agua > 0 ? `, unos ${litros(largo.ml)}` : ""})`);
    }
    if (estado.slug) {
      L.push("");
      L.push(`Ruta y GPX: ${new URL(conf.base + "ruta/" + estado.slug + "/", location.href).href}`);
    }
    return L.join("\n");
  }

  async function compartirPlan() {
    if (!estado.ultimo) return;
    const texto = textoPlan();
    if (navigator.share) {
      try { await navigator.share({ title: estado.nombre, text: texto }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(texto);
      tostada("Plan copiado: pégalo en el grupo.");
    } catch (e) {
      // sin portapapeles: se enseña para copiarlo a mano
      enHoja = { modo: "texto" };
      hoja.querySelector(".plan-hoja-titulo").textContent = "El plan, para copiar";
      cuerpoHoja.innerHTML = `<textarea class="plan-texto" readonly rows="14">${esc(texto)}</textarea>`;
      hoja.hidden = false;
      cuerpoHoja.querySelector("textarea").select();
    }
  }

  // ------------------------------------------------ añadir y editar puntos
  const hoja = document.createElement("div");
  hoja.className = "plan-hoja";
  hoja.hidden = true;
  hoja.innerHTML = `<div class="plan-hoja-caja" role="dialog" aria-modal="false" aria-labelledby="plan-hoja-titulo">
    <div class="plan-hoja-cab"><p class="plan-hoja-titulo" id="plan-hoja-titulo"></p><button type="button" class="plan-hoja-x" aria-label="Cerrar">×</button></div>
    <div class="plan-hoja-cuerpo"></div>
  </div>`;
  document.body.appendChild(hoja);
  const cuerpoHoja = hoja.querySelector(".plan-hoja-cuerpo");
  let enHoja = null; // { modo: "anadir", metros } | { modo: "editar", id }

  function cerrarHoja() {
    hoja.hidden = true;
    enHoja = null;
  }
  hoja.querySelector(".plan-hoja-x").addEventListener("click", cerrarHoja);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !hoja.hidden) cerrarHoja(); });

  const tituloEn = (metros, extra) => {
    const t = horaEn(metros);
    return `${extra ? extra + " · " : ""}km ${decimal(metros / 1000)}${t ? " · " + hora(t) : ""}`;
  };

  function abrirAnadir(metros) {
    if (!estado.analisis) return;
    metros = Math.max(0, Math.min(estado.analisis.distancia, Math.round(metros)));
    enHoja = { modo: "anadir", metros };
    hoja.querySelector(".plan-hoja-titulo").textContent = "Añadir en el " + tituloEn(metros);
    cuerpoHoja.innerHTML = Object.keys(GRUPOS)
      .map(
        (g) => `<div class="plan-hoja-grupo"><span>${GRUPOS[g]}</span><div>${tiposDe(g)
          .map((t) => `<button type="button" data-tipo="${t}"><svg class="es-${t}" viewBox="0 0 24 24" aria-hidden="true">${TIPOS[t].icono}</svg>${TIPOS[t].etiqueta}${TIPOS[t].min ? ` <small>${TIPOS[t].min} min</small>` : ""}</button>`)
          .join("")}</div></div>`
      )
      .join("");
    hoja.hidden = false;
    const primero = cuerpoHoja.querySelector("button");
    if (primero) primero.focus({ preventScroll: true });
  }

  function abrirEditar(id) {
    const p = estado.plan.find((x) => x.id === id);
    if (!p) return;
    enHoja = { modo: "editar", id };
    hoja.querySelector(".plan-hoja-titulo").textContent = tituloEn(p.metros, TIPOS[p.tipo].etiqueta);
    cuerpoHoja.innerHTML = `<div class="plan-hoja-form">
      <label><span>Tipo</span><select id="plan-hoja-tipo">${opcionesTipo(p.tipo)}</select></label>
      <label id="plan-hoja-min-campo"><span>Minutos parado</span><input type="number" id="plan-hoja-min" min="1" max="600" step="1" inputmode="numeric" value="${p.minutos || TIPOS[p.tipo].min || 10}"></label>
      <label><span>Kilómetro</span><input type="number" id="plan-hoja-km" min="0" step="0.1" inputmode="decimal" value="${(p.metros / 1000).toFixed(1)}"></label>
      <label class="plan-hoja-nota"><span>Nota</span><input type="text" id="plan-hoja-nota" maxlength="80" placeholder="Fuente junto a la iglesia, cancela…" value="${esc(p.nota || "")}"></label>
      <div class="plan-hoja-botones">
        <button type="button" class="plan-boton-principal" data-accion="guardar">Guardar</button>
        <button type="button" data-accion="borrar">Borrar</button>
      </div>
    </div>`;
    const tipoSel = $("plan-hoja-tipo");
    const minCampo = $("plan-hoja-min-campo");
    const mostrarMin = () => { minCampo.hidden = TIPOS[tipoSel.value].grupo !== "parada"; };
    tipoSel.addEventListener("change", () => {
      if (TIPOS[tipoSel.value].grupo === "parada") $("plan-hoja-min").value = TIPOS[tipoSel.value].min;
      mostrarMin();
    });
    mostrarMin();
    hoja.hidden = false;
  }

  function opcionesTipo(elegido) {
    return Object.keys(GRUPOS)
      .map((g) => `<optgroup label="${GRUPOS[g]}">${tiposDe(g).map((t) => `<option value="${t}"${t === elegido ? " selected" : ""}>${TIPOS[t].etiqueta}</option>`).join("")}</optgroup>`)
      .join("");
  }

  function cambioPlan() {
    estado.plan.sort((a, b) => a.metros - b.metros);
    recordar();
    pintar(true);
  }

  function anadir(tipo, metros, nota, extra) {
    const p = { id: nuevoId(), metros: Math.round(metros), tipo, minutos: TIPOS[tipo].grupo === "parada" ? TIPOS[tipo].min : 0, nota: nota || "", auto: false };
    if (extra && extra.minutos && p.minutos) p.minutos = extra.minutos;
    if (extra && extra.osm) p.osm = extra.osm;
    estado.plan.push(p);
    cambioPlan();
    tostada(`Añadido: ${TIPOS[tipo].etiqueta} en el km ${decimal(metros / 1000)}.`, () => {
      estado.plan = estado.plan.filter((x) => x.id !== p.id);
      cambioPlan();
    });
    return p;
  }

  cuerpoHoja.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !enHoja) return;
    if (enHoja.modo === "sitio" && b.dataset.parar) {
      const s = sitioPorId(enHoja.id);
      cerrarHoja();
      if (s) anadirSitio(s, b.dataset.parar, parseInt(b.dataset.minutos, 10), parseInt(b.dataset.metros, 10), parseInt(b.dataset.desvio, 10));
      return;
    }
    if (enHoja.modo === "anadir" && b.dataset.tipo) {
      const metros = enHoja.metros;
      cerrarHoja();
      const p = anadir(b.dataset.tipo, metros);
      // una nota sin texto no dice nada: se abre para escribirla
      if (b.dataset.tipo === "nota") { abrirEditar(p.id); $("plan-hoja-nota").focus(); }
      return;
    }
    if (enHoja.modo === "editar") {
      const p = estado.plan.find((x) => x.id === enHoja.id);
      if (!p) return cerrarHoja();
      if (b.dataset.accion === "borrar") {
        const copia = Object.assign({}, p);
        estado.plan = estado.plan.filter((x) => x.id !== p.id);
        cerrarHoja();
        cambioPlan();
        tostada(`Borrado: ${TIPOS[copia.tipo].etiqueta} del km ${decimal(copia.metros / 1000)}.`, () => { estado.plan.push(copia); cambioPlan(); });
      } else if (b.dataset.accion === "guardar") {
        const tipo = $("plan-hoja-tipo").value;
        const kmN = parseFloat(String($("plan-hoja-km").value).replace(",", "."));
        p.tipo = tipo;
        p.minutos = TIPOS[tipo].grupo === "parada" ? Math.max(1, parseInt($("plan-hoja-min").value, 10) || TIPOS[tipo].min) : 0;
        if (Number.isFinite(kmN)) p.metros = Math.max(0, Math.min(estado.analisis.distancia, Math.round(kmN * 1000)));
        p.nota = $("plan-hoja-nota").value.trim();
        p.auto = false; // tocado a mano: ya no se borra al regenerar
        cerrarHoja();
        cambioPlan();
      }
    }
  });

  // aviso con "Deshacer"
  const aviso = document.createElement("div");
  aviso.className = "plan-tostada";
  aviso.hidden = true;
  aviso.innerHTML = `<span></span><button type="button">Deshacer</button>`;
  document.body.appendChild(aviso);
  let deshacer = null, temporizador = null;
  function tostada(texto, alDeshacer) {
    aviso.querySelector("span").textContent = texto;
    aviso.querySelector("button").hidden = !alDeshacer;
    deshacer = alDeshacer || null;
    aviso.hidden = false;
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { aviso.hidden = true; deshacer = null; }, 5000);
  }
  aviso.querySelector("button").addEventListener("click", () => {
    aviso.hidden = true;
    if (deshacer) { const f = deshacer; deshacer = null; f(); }
  });

  // editar desde la lista lateral
  $("plan-resultado").addEventListener("click", (e) => {
    const b = e.target.closest("[data-editar]");
    if (b) abrirEditar(b.dataset.editar);
    if (e.target.closest("#plan-descargar")) descargarGpx();
    if (e.target.closest("#plan-compartir")) compartirPlan();
  });

  // añadir por kilómetro desde el formulario
  $("plan-parada-tipo").innerHTML = opcionesTipo("avituallamiento");
  $("plan-anadir-parada").addEventListener("click", () => {
    if (!estado.analisis) { avisar("Primero carga una ruta.", "aviso"); return; }
    const kmP = numero("plan-parada-km");
    if (!Number.isFinite(kmP) || kmP < 0) { avisar("Pon el kilómetro donde quieres el punto.", "aviso"); return; }
    if (kmP * 1000 > estado.analisis.distancia) { avisar(`Esta ruta solo tiene ${km(estado.analisis.distancia)} km.`, "aviso"); return; }
    $("plan-parada-km").value = "";
    anadir($("plan-parada-tipo").value, kmP * 1000);
  });

  // ---------------------------------------------- agua y comida en el camino
  // Fuentes, tiendas, gasolineras y bares de OpenStreetMap cerca de la ruta
  // (cerca.js), cada tipo con su casilla y su distancia (guardadas en el
  // navegador). En las rutas de la web vienen ya descargados (src/osm-rutas.mjs,
  // cada semana) y solo se filtran aquí; en un GPX propio se buscan solos al
  // cargarlo o cambiar los ajustes, solo lo que no esté ya guardado, y se ven
  // según llegan. Se pintan en la lista, el mapa y la hoja.
  const CLAVE_CERCA = "garaje-plan-cerca-ajustes";
  const ICONO_GASOLINERA = trazo("M5 20.5V5a1.5 1.5 0 0 1 1.5-1.5h6A1.5 1.5 0 0 1 14 5v15.5M3.5 20.5h12M5 10h9M14 8.5l3 2.5v6.5a1.5 1.5 0 0 0 3 0V9l-2.5-2.5");
  const ICONOS_CERCA = { agua: TP.fuente.icono, dudosa: TP.fuente.icono, tienda: TP.tienda.icono, gasolinera: ICONO_GASOLINERA, bar: TP.desayuno.icono };
  const svgCerca = (cat, tam) => `<svg class="cerca-icono es-${cat}" viewBox="0 0 24 24"${tam ? ` width="${tam}" height="${tam}"` : ""} aria-hidden="true">${ICONOS_CERCA[cat]}</svg>`;
  const nombreSitio = (s) => s.nombre || s.generico;
  const sitioPorId = (id) => (estado.cerca ? estado.cerca.sitios.find((s) => s.id === id) : null);
  const enElPlan = (s) => estado.plan.some((p) => p.osm === s.id);
  const desvioTexto = (s) => (s.desvio < 30 ? "junto al camino" : `a ${entero(s.desvio)} m del camino`);
  const pasosDe = (s) => (s.pasos && s.pasos.length ? s.pasos : [{ metros: s.metros, desvio: s.desvio }]);
  /** «también en el km 97,8» si la ruta pasa más de una vez cerca. */
  const otrasPasadas = (s) => {
    const otras = pasosDe(s).slice(1).map((q) => decimal(q.metros / 1000));
    return otras.length ? `también en el km ${otras.join(" y ")}` : "";
  };
  const distanciaTexto = (m) => (m < 1000 ? `${m} m` : `${decimal(m / 1000)} km`);
  const listaY = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " y " + xs[xs.length - 1]);

  /**
   * Si un sitio está abierto cuando pasas por él (en ese km), con su horario
   * de OpenStreetMap. null en las fuentes sin horario (están siempre) o si
   * aún no hay horario de paso.
   */
  function horarioEn(s, metros) {
    if ((s.cat === "agua" || s.cat === "dudosa") && !s.horario) return null;
    const t = horaEn(metros);
    if (!t) return null;
    return cerca.abiertoA(s.horario, t);
  }
  /** «abierto a tu hora», «cerrado a tu hora (abre a las 17:00)»… En corto, el desconocido no se dice. */
  const textoHorario = (h, corto) =>
    !h ? "" : h.estado === "abierto" ? "abierto a tu hora" : h.estado === "cerrado" ? `cerrado a tu hora${h.abre ? ` (abre a las ${h.abre})` : ""}` : corto ? "" : "horario desconocido";
  const spanHorario = (h, corto) => (textoHorario(h, corto) ? `<span class="plan-cerca-horario es-${h.estado}">${textoHorario(h, corto)}</span>` : "");

  /**
   * Dónde se puede rellenar, en orden por la ruta: tus paradas con agua, los
   * puntos de la ruta con agua y, de OpenStreetMap, fuentes potables,
   * tiendas, gasolineras y bares (los que estés buscando), en cada pasada.
   * Sin fuentes sin confirmar ni sitios cerrados a tu hora.
   */
  function puntosDeRecarga() {
    const res = [];
    for (const x of estado.plan) if (TIPOS[x.tipo].recarga) res.push({ metros: x.metros, nombre: x.nota || TIPOS[x.tipo].etiqueta, origen: "plan" });
    for (const w of estado.waypoints) if (CON_AGUA.includes(w.tipo) && Number.isFinite(w.metros)) res.push({ metros: w.metros, nombre: w.texto || w.etiqueta, etiqueta: w.etiqueta, origen: "ruta" });
    for (const s of estado.cerca ? estado.cerca.sitios : []) {
      if (s.cat === "dudosa") continue;
      for (const q of pasosDe(s)) {
        const h = horarioEn(s, q.metros);
        if (h && h.estado === "cerrado") continue;
        res.push({ metros: q.metros, nombre: nombreSitio(s), origen: "osm", sitio: s, desvio: q.desvio, horario: h });
      }
    }
    return res.sort((a, b) => a.metros - b.metros);
  }

  /**
   * Los huecos entre sitios para rellenar (y la salida y la llegada): lo que
   * tardas en cada uno y el agua que gastas, con el calor de cada tramo a tu
   * hora de paso (la misma cuenta que el plan de agua). De más agua a menos.
   */
  function tramosSinAgua() {
    const u = estado.ultimo, a = estado.analisis;
    if (!u || !a) return [];
    const p = a.perfil, cfg = comida(), mov = enMovimiento(), tiempo = estado.tiempo;
    const cortes = [0, ...puntosDeRecarga().map((x) => x.metros), a.distancia].sort((x, y) => x - y);
    const res = [];
    for (let k = 1; k < cortes.length; k++) {
      const desde = cortes[k - 1], hasta = cortes[k];
      if (hasta - desde < 2000) continue;
      const i0 = indiceEn(desde), i1 = indiceEn(hasta);
      let ml = 0, tMax = null;
      for (let i = i0 + 1; i <= i1; i++) {
        const t = tiempo ? tiempo.temp[i] : null;
        if (t !== null && t !== undefined && (tMax === null || t > tMax)) tMax = t;
        ml += (cfg.agua * factorCalor(t) * (mov[i] - mov[i - 1])) / 3600;
      }
      res.push({ desde, hasta, segundos: Math.max(0, mov[i1] - mov[i0]), ml, tMax });
    }
    return res.sort((x, y) => y.ml - x.ml || y.segundos - x.segundos);
  }

  function htmlTramosAgua() {
    if (!estado.ultimo || !estado.cerca || buscandoCerca) return "";
    const cfg = comida(), capacidad = cfg.bidones * cfg.bidonMl;
    const tramos = tramosSinAgua();
    const usados = ["fuentes potables", ...pedidosActivos().filter((q) => q.tipo !== "agua").map((q) => cerca.BUSQUEDAS[q.tipo].etiqueta.toLowerCase()), "tus paradas para rellenar"];
    const pie = `<p class="plan-ayuda">Contando ${listaY(usados)}; sin las fuentes sin confirmar ni lo que esté cerrado a tu hora. El agua, con tus ml/h y el calor de cada tramo.</p>`;
    if (!tramos.length) return `<div class="plan-tramos-agua"><p class="plan-tramos-titulo">Agua cada poco</p><p>No hay ningún tramo de más de 2 km sin dónde rellenar.</p>${pie}</div>`;
    const filas = tramos.slice(0, 3).map((t) => {
      const mucho = capacidad > 0 && cfg.agua > 0 && t.ml > capacidad;
      return `<li class="${mucho ? "es-mucho" : ""}"><b>km ${decimal(t.desde / 1000)} → ${decimal(t.hasta / 1000)}</b> <span>(${decimal((t.hasta - t.desde) / 1000)} km)</span> · ${duracion(t.segundos)}${t.tMax !== null ? ` · hasta ${Math.round(t.tMax)} °C` : ""}${cfg.agua > 0 ? ` · <b>unos ${litros(t.ml)}</b>` : ""}${mucho ? ` <span class="plan-tramos-aviso">más de lo que llevas (${litros(capacidad)})</span>` : ""}</li>`;
    });
    return `<div class="plan-tramos-agua"><p class="plan-tramos-titulo">${tramos.length === 1 ? "Tramo sin agua" : "Tramos más largos sin agua"}</p><ul>${filas.join("")}</ul>${pie}</div>`;
  }

  /** Qué buscar y a qué distancia: lo guardado o lo de por defecto. */
  function leerAjustesCerca() {
    const g = leer(CLAVE_CERCA) || {};
    const res = {};
    for (const [k, b] of Object.entries(cerca.BUSQUEDAS)) {
      const x = g[k] || {};
      res[k] = { activo: typeof x.activo === "boolean" ? x.activo : b.activo, radio: cerca.RADIOS.includes(x.radio) ? x.radio : b.radio };
    }
    return res;
  }
  let ajustesCerca = leerAjustesCerca();
  const pedidosActivos = () => Object.entries(ajustesCerca).filter(([, a]) => a.activo).map(([tipo, a]) => ({ tipo, radio: a.radio }));
  const rutaCerca = () => cerca.huella(estado.analisis.trazado, estado.analisis.distancia);
  const claveTipo = (q) => cerca.claveDe(rutaCerca(), q.tipo, q.radio);

  let buscandoCerca = null; // { clave, control, paso, pasos, pedidos } de la búsqueda en marcha
  const cercaAutomatica = new Set(); // lo ya buscado solo en esta visita: no se repite en bucle si falla
  let errorCerca = "";

  /** Lo descargado para las rutas de la web, filtrado por tipo y distancia (null si no hay). */
  function dePrecalculo(q) {
    const a = estado.analisis, osm = a && a.osm;
    if (!osm || !Array.isArray(osm.elementos) || q.radio > (osm.radio || 0)) return null;
    a.osmFiltrado = a.osmFiltrado || {};
    const k = q.tipo + "@" + q.radio;
    if (!a.osmFiltrado[k]) {
      const yaEnRuta = estado.waypoints.filter((w) => CON_AGUA.includes(w.tipo));
      a.osmFiltrado[k] = { sitios: cerca.deElementos(osm.elementos, a.trazado, a.distancia, [q], yaEnRuta), fecha: Date.parse(osm.fecha) || 0 };
    }
    return a.osmFiltrado[k];
  }

  /**
   * Junta lo de cada tipo activo: lo recién buscado ("nuevo") o, si no, lo
   * más reciente entre lo guardado en el navegador y lo que trae la ruta de
   * la web. Los tipos sin nada quedan en "pendientes".
   */
  function combinarCerca(nuevo) {
    const sitios = [], pendientes = [];
    let fecha = Infinity;
    for (const q of pedidosActivos()) {
      if (nuevo && nuevo.pedidos.some((x) => x.tipo === q.tipo && x.radio === q.radio)) {
        sitios.push(...nuevo.sitios.filter((s) => cerca.BUSQUEDA_DE[s.cat] === q.tipo));
        fecha = Math.min(fecha, nuevo.fecha);
        continue;
      }
      const guardado = cerca.deCache(claveTipo(q));
      const precalculo = dePrecalculo(q);
      const c = guardado && (!precalculo || guardado.fecha > precalculo.fecha) ? guardado : precalculo;
      if (c) { sitios.push(...c.sitios); fecha = Math.min(fecha, c.fecha); }
      else pendientes.push(q);
    }
    sitios.sort((a, b) => a.metros - b.metros);
    return { sitios, fecha: Number.isFinite(fecha) ? fecha : null, pendientes, fallos: nuevo ? nuevo.fallos : [] };
  }

  /**
   * Al cargar una ruta o cambiar los ajustes: lo guardado y, si falta algún
   * tipo, se busca solo ese (una vez por ruta y ajustes en esta visita).
   */
  function cercaGuardada() {
    if (!estado.analisis) return;
    const c = combinarCerca(estado.cerca && estado.cerca.recien);
    estado.cerca = c;
    const clave = rutaCerca() + JSON.stringify(c.pendientes);
    if (buscandoCerca && buscandoCerca.clave !== clave) { buscandoCerca.control.abort(); buscandoCerca = null; }
    errorCerca = "";
    pintarCerca();
    pintarCercaMapa();
    if (c.pendientes.length && !cercaAutomatica.has(clave)) {
      cercaAutomatica.add(clave);
      buscarCerca(c.pendientes);
    }
  }

  async function buscarCerca(pedidos) {
    const a = estado.analisis;
    if (!a) return;
    pedidos = pedidos || pedidosActivos();
    if (!pedidos.length) return;
    const clave = rutaCerca() + JSON.stringify(pedidos);
    if (buscandoCerca && buscandoCerca.clave === clave) return;
    if (buscandoCerca) buscandoCerca.control.abort();
    const yo = { clave, control: new AbortController(), paso: 0, pasos: 0, pedidos };
    buscandoCerca = yo;
    errorCerca = "";
    pintarCerca();
    const ruta = rutaCerca();
    try {
      const { sitios, fallos } = await cerca.buscar({
        trazado: a.trazado,
        distancia: a.distancia,
        pedidos,
        yaEnRuta: estado.waypoints.filter((w) => CON_AGUA.includes(w.tipo)),
        senal: yo.control.signal,
        alAvanzar: (i, n) => { yo.paso = i; yo.pasos = n; if (buscandoCerca === yo) pintarCerca(); },
        // lo que va llegando se enseña ya, sin esperar al resto de la ruta
        alParcial: (parcial) => {
          if (buscandoCerca !== yo || !estado.analisis || rutaCerca() !== ruta) return;
          estado.cerca = combinarCerca({ sitios: parcial, pedidos, fallos: [], fecha: Date.now() });
          pintarCerca();
          pintarCercaMapa();
        },
      });
      // cada tipo por su lado (también los vacíos); a medias no se guarda
      if (!fallos.length) for (const q of pedidos) cerca.aCache(cerca.claveDe(ruta, q.tipo, q.radio), sitios.filter((s) => cerca.BUSQUEDA_DE[s.cat] === q.tipo));
      if (buscandoCerca !== yo) return;
      buscandoCerca = null;
      if (estado.analisis && rutaCerca() === ruta) {
        const nuevo = { sitios, pedidos, fallos, fecha: Date.now() };
        estado.cerca = Object.assign(combinarCerca(nuevo), { recien: fallos.length ? nuevo : null });
      }
      pintarCerca();
      pintarCercaMapa();
    } catch (e) {
      if (buscandoCerca !== yo) return;
      buscandoCerca = null;
      if (e.motivo !== "cancelado") { errorCerca = cerca.textoError(e); pintarCerca(); }
    }
  }

  function cuandoSeBusco(ms) {
    const d = new Date(ms), hoy = new Date();
    if (mismoDia(d.getTime(), hoy.getTime())) return "hoy a las " + hora(ms);
    return "el " + F_DIA.format(d).replace(".", "") + " a las " + hora(ms);
  }

  /** Las casillas y distancias de cada tipo. */
  function pintarTiposCerca() {
    const caja = $("plan-cerca-tipos");
    caja.innerHTML = Object.entries(cerca.BUSQUEDAS)
      .map(([k, b]) => {
        const a = ajustesCerca[k];
        const cat = b.cats[0];
        return `<div class="plan-cerca-tipo${a.activo ? "" : " es-apagado"}">
        <label class="plan-cerca-activo"><input type="checkbox" data-cerca-activo="${k}"${a.activo ? " checked" : ""}>${svgCerca(cat)}<span>${b.etiqueta}</span><span class="plan-cerca-n" data-cerca-n="${k}"></span></label>
        <select data-cerca-radio="${k}" aria-label="Distancia a la ruta para ${b.etiqueta.toLowerCase()}"${a.activo ? "" : " disabled"}>${cerca.RADIOS.map((r) => `<option value="${r}"${r === a.radio ? " selected" : ""}>a ${distanciaTexto(r)}</option>`).join("")}</select>
      </div>`;
      })
      .join("");
  }

  function pintarCerca() {
    const caja = $("plan-cerca-resultado");
    const boton = $("plan-cerca-boton");
    if (!caja || !boton) return;
    const activos = pedidosActivos();
    const c = estado.cerca;
    // cuántos de cada tipo, al lado de su casilla
    document.querySelectorAll("[data-cerca-n]").forEach((el) => {
      const k = el.dataset.cercaN;
      const hay = c && ajustesCerca[k].activo && !c.pendientes.some((q) => q.tipo === k);
      const buscando = buscandoCerca && buscandoCerca.pedidos.some((q) => q.tipo === k);
      el.textContent = buscando ? "…" : hay ? String(c.sitios.filter((s) => cerca.BUSQUEDA_DE[s.cat] === k).length) : "";
    });
    boton.disabled = !estado.analisis || !!buscandoCerca || !activos.length;
    boton.hidden = !estado.analisis || !activos.length || (!buscandoCerca && !errorCerca && (!c || c.pendientes.length === activos.length));
    boton.textContent = buscandoCerca ? "Buscando…" : "Buscar otra vez";
    if (!estado.analisis) { caja.innerHTML = ""; return; }
    if (!activos.length) { caja.innerHTML = `<p class="plan-ayuda">Marca al menos un tipo para buscarlo cerca de la ruta.</p>`; return; }
    let cabeza = "";
    if (buscandoCerca) {
      const n = buscandoCerca.pasos;
      const que = listaY(buscandoCerca.pedidos.map((q) => cerca.BUSQUEDAS[q.tipo].etiqueta.toLowerCase()));
      cabeza = `<p class="plan-ayuda plan-cerca-buscando">Buscando ${que} en OpenStreetMap…${n > 1 ? ` (${buscandoCerca.paso} de ${n} tramos)` : ""}</p>`;
    } else if (errorCerca) {
      cabeza = `<p class="plan-alerta">${esc(errorCerca)}</p>`;
    }
    if (!c || !c.fecha) { caja.innerHTML = cabeza; return; }
    const fallos = (c.fallos || []).length
      ? `<p class="plan-alerta">No se ha podido buscar ${c.fallos.map((f) => `del km ${decimal(f.desde / 1000)} al ${decimal(f.hasta / 1000)}`).join(", ")}: los servidores de OpenStreetMap no han contestado. Pulsa «Buscar otra vez» dentro de un rato.</p>`
      : "";
    const pie = buscandoCerca ? "" : `${fallos}<p class="plan-cerca-pie">Datos de OpenStreetMap ${cuandoSeBusco(c.fecha)} · © colaboradores de OpenStreetMap</p>`;
    const buscados = activos.filter((q) => !c.pendientes.some((x) => x.tipo === q.tipo));
    // buscando y aún sin nada: solo el «Buscando…», no un «no hay» que aún no se sabe
    if (!c.sitios.length && buscandoCerca) { caja.innerHTML = cabeza; return; }
    if (!c.sitios.length) {
      const nada = listaY(buscados.map((q) => `${cerca.BUSQUEDAS[q.tipo].etiqueta.toLowerCase()} a menos de ${distanciaTexto(q.radio)}`));
      caja.innerHTML = `${cabeza}<p>OpenStreetMap no tiene ${nada} de la ruta.${buscados.some((q) => q.radio < 1000) ? " Prueba con más distancia." : ""}</p>${htmlTramosAgua()}${pie}`;
      return;
    }
    const resumen = buscados
      .map((q) => {
        const b = cerca.BUSQUEDAS[q.tipo];
        const n = c.sitios.filter((s) => cerca.BUSQUEDA_DE[s.cat] === q.tipo).length;
        const pl = cerca.CATEGORIAS[b.cats[0]].plural;
        const dudosas = q.tipo === "agua" ? c.sitios.filter((s) => s.cat === "dudosa").length : 0;
        return `<span>${svgCerca(b.cats[0])}<b>${n}</b> ${n === 1 ? pl[0] : pl[1]}${dudosas ? ` (${dudosas} sin confirmar)` : ""} <small>a ${distanciaTexto(q.radio)}</small></span>`;
      })
      .join("");
    const fila = (s) => {
      const t = horaEn(s.metros);
      const h = spanHorario(horarioEn(s, s.metros), true);
      return `<li><button type="button" class="plan-cerca-sitio" data-sitio="${esc(s.id)}">
        ${svgCerca(s.cat)}
        <span class="plan-cerca-texto"><b>${esc(nombreSitio(s))}</b>${s.nombre ? ` <small>${esc(s.generico)}</small>` : ""}${s.cat === "dudosa" ? ' <small class="plan-cerca-dudosa">sin confirmar</small>' : ""}
          <span class="plan-cerca-meta">km ${decimal(s.metros / 1000)} · ${desvioTexto(s)}${t ? ` · pasas a las ${hora(t)}` : ""}${h ? ` · ${h}` : ""}${otrasPasadas(s) ? ` · ${otrasPasadas(s)}` : ""}</span></span>
        ${enElPlan(s) ? '<span class="plan-cerca-en-plan">En el plan</span>' : ""}
      </button></li>`;
    };
    caja.innerHTML = `${cabeza}<p class="plan-cerca-resumen">${resumen}</p>
      ${htmlTramosAgua()}
      <ul class="plan-cerca-lista">${c.sitios.map(fila).join("")}</ul>
      ${pie}`;
  }

  function pintarCercaMapa() {
    const GM = window.GarajeMapa;
    if (estado.capaCerca) { try { estado.capaCerca.remove(); } catch (e) {} estado.capaCerca = null; }
    if (!GM || GM.tipo !== "ruta" || !GM.mapa || !estado.cerca || !estado.cerca.sitios.length || !window.L) return;
    const capa = L.layerGroup();
    estado.cerca.sitios.forEach((s) => {
      const icono = L.divIcon({ className: "", html: `<div class="cerca-mapa es-${s.cat}">${svgCerca(s.cat, 11)}</div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
      L.marker([s.lat, s.lon], { icon: icono, zIndexOffset: 300, keyboard: false })
        .addTo(capa)
        .bindTooltip(`<b>${esc(nombreSitio(s))}</b>${s.nombre ? " · " + esc(s.generico) : ""}${s.cat === "dudosa" ? " · sin confirmar" : ""}<br>km ${decimal(s.metros / 1000)} · ${desvioTexto(s)}${textoHorario(horarioEn(s, s.metros), true) ? "<br>" + textoHorario(horarioEn(s, s.metros), true) : ""}${otrasPasadas(s) ? "<br>" + otrasPasadas(s) : ""}`)
        .on("click", (ev) => { L.DomEvent.stopPropagation(ev); abrirSitio(s.id); });
    });
    capa.addTo(GM.mapa);
    estado.capaCerca = capa;
  }

  function abrirSitio(id) {
    const s = sitioPorId(id);
    if (!s) return;
    const C = cerca.CATEGORIAS[s.cat];
    const pasos = pasosDe(s);
    const varios = pasos.length > 1;
    enHoja = { modo: "sitio", id };
    hoja.querySelector(".plan-hoja-titulo").textContent = nombreSitio(s);
    const linea = (q) => {
      const t = horaEn(q.metros);
      const h = spanHorario(horarioEn(s, q.metros), false);
      return `km ${decimal(q.metros / 1000)} · ${desvioTexto(q)}${q.desvio >= 30 ? ` (${entero(q.desvio * 2)} m ida y vuelta)` : ""}${t ? ` · pasas a las ${hora(t)}` : ""}${h ? ` · ${h}` : ""}`;
    };
    const enKm = (q) => (varios ? ` · km ${decimal(q.metros / 1000)}` : "");
    const botones = [];
    pasos.forEach((q) => {
      botones.push(`<button type="button" data-parar="${C.parada}" data-minutos="${C.minutos}" data-metros="${q.metros}" data-desvio="${q.desvio}">${svgCerca(s.cat)}${C.accion}${enKm(q)} <small>${C.minutos} min</small></button>`);
      if (s.cat === "bar") botones.push(`<button type="button" data-parar="desayuno" data-minutos="30" data-metros="${q.metros}" data-desvio="${q.desvio}"><svg viewBox="0 0 24 24" aria-hidden="true">${TIPOS.desayuno.icono}</svg>Desayuno o comida${enKm(q)} <small>30 min</small></button>`);
    });
    const notas = s.notas.slice();
    if (s.cat === "dudosa") notas.unshift("OpenStreetMap no dice si el agua es potable (puede ser una fuente de adorno o un manantial): confírmalo antes de contar con ella");
    cuerpoHoja.innerHTML = `<div class="plan-sitio">
      <p class="plan-sitio-tipo">${svgCerca(s.cat)}${esc(C.etiqueta)}${s.nombre ? " · " + esc(s.generico) : ""}</p>
      ${varios ? `<p>La ruta pasa ${pasos.length === 2 ? "dos veces" : pasos.length + " veces"} cerca:</p><ul class="plan-sitio-pasos">${pasos.map((q) => `<li>${linea(q)}</li>`).join("")}</ul>` : `<p>${linea(pasos[0])}</p>`}
      ${notas.length ? `<p class="plan-sitio-nota">${notas.map((n) => esc(n.charAt(0).toUpperCase() + n.slice(1))).join(". ")}.</p>` : ""}
      ${s.horario ? `<p class="plan-sitio-horario">Horario en OpenStreetMap: <code>${esc(s.horario)}</code></p>` : ""}
      <p><a href="https://www.openstreetmap.org/${esc(s.id)}" target="_blank" rel="noopener">Ver en OpenStreetMap</a></p>
    </div>
    <div class="plan-hoja-grupo"><span>${enElPlan(s) ? "Ya está en el plan. Añadir otra vez como" : "Añadir al plan"}</span><div>${botones.join("")}</div></div>`;
    hoja.hidden = false;
  }

  function anadirSitio(s, tipo, minutos, metros, desvio) {
    if (!Number.isFinite(metros)) { metros = s.metros; desvio = s.desvio; }
    const nota = nombreSitio(s) + (s.cat === "dudosa" ? " (agua sin confirmar)" : "") + (desvio >= 30 ? ` · a ${entero(desvio)} m` : "");
    anadir(TIPOS[tipo] ? tipo : "avituallamiento", metros, nota, { minutos, osm: s.id });
  }

  pintarTiposCerca();
  // varios cambios seguidos (marcar dos tipos) van en una sola búsqueda
  let esperaCerca = null;
  $("plan-cerca-tipos").addEventListener("change", (e) => {
    const t = e.target;
    const k = t.dataset.cercaActivo || t.dataset.cercaRadio;
    if (!k || !ajustesCerca[k]) return;
    if (t.dataset.cercaActivo) ajustesCerca[k].activo = t.checked;
    else ajustesCerca[k].radio = parseInt(t.value, 10);
    guardar(CLAVE_CERCA, ajustesCerca);
    const fila = t.closest(".plan-cerca-tipo");
    fila.classList.toggle("es-apagado", !ajustesCerca[k].activo);
    fila.querySelector("select").disabled = !ajustesCerca[k].activo;
    if (estado.cerca) estado.cerca.recien = null;
    // al quitar un tipo se ve al momento; al añadir o cambiar distancia, se busca
    const c = estado.analisis ? combinarCerca() : null;
    if (c) { estado.cerca = Object.assign(c, { fallos: [] }); pintarCerca(); pintarCercaMapa(); }
    clearTimeout(esperaCerca);
    esperaCerca = setTimeout(cercaGuardada, 600);
  });
  $("plan-cerca-boton").addEventListener("click", () => {
    const pedidos = pedidosActivos();
    cercaAutomatica.add(rutaCerca() + JSON.stringify(pedidos));
    buscarCerca(pedidos);
  });
  $("plan-cerca-resultado").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sitio]");
    if (b) abrirSitio(b.dataset.sitio);
  });

  // ----------------------------------------- plan automático de comida y bebida
  /** Lo que, si cambia, deja anticuado el plan generado. */
  function firma() {
    const u = estado.ultimo;
    return JSON.stringify({
      salida: u ? u.salida : null,
      a: ajustes(),
      c: comida(),
      paradas: paradasDelPlan(),
      manuales: estado.plan.filter((p) => !p.auto && TIPOS[p.tipo].grupo === "recordatorio").map((p) => [p.tipo, p.metros]),
    });
  }

  /**
   * Coloca los recordatorios por tiempo en movimiento con el horario de paso:
   * carbohidratos según los g/h (gel, o barrita en la primera mitad si se
   * quiere), reiniciando la cuenta en las paradas para comer, y beber cada N
   * minutos. Ninguno en los últimos minutos, ninguno pegado a uno puesto a
   * mano, y si cae en una bajada de más del 5 % o una subida de más del 8 %
   * se mueve al tramo tranquilo más cercano (hasta 10 minutos).
   */
  function generarPlan() {
    const u = estado.ultimo, a = estado.analisis;
    if (!u || !a) { avisar("Primero carga una ruta.", "aviso"); return; }
    const cfg = comida();
    const p = a.perfil;
    estado.plan = estado.plan.filter((x) => !x.auto);
    const mov = enMovimiento();
    const totalMov = u.movimiento;
    const movEn = (metros) => mov[indiceEn(metros)];
    const comidas = estado.plan.filter((x) => TIPOS[x.tipo].come).map((x) => movEn(x.metros)).sort((x, y) => x - y);
    const manuales = estado.plan.filter((x) => TIPOS[x.tipo].grupo === "recordatorio");
    const cerca = (tipos, t, margen) => manuales.some((x) => tipos.includes(x.tipo) && Math.abs(movEn(x.metros) - t) < margen);

    function colocar(t) {
      let lo = 0, hi = mov.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (mov[mid] < t) lo = mid + 1; else hi = mid; }
      const tranquilo = (i) => { const g = p[i][2] || 0; return g > -5 && g < 8; };
      if (tranquilo(lo)) return lo;
      let mejor = null;
      for (let d = 1; d < mov.length; d++) {
        for (const j of [lo - d, lo + d]) {
          if (j < 0 || j >= mov.length || Math.abs(mov[j] - t) > 600) continue;
          if (tranquilo(j) && (mejor === null || Math.abs(mov[j] - t) < Math.abs(mov[mejor] - t))) mejor = j;
        }
        if (mejor !== null) break;
        if ((lo - d < 0 || Math.abs(mov[lo - d] - t) > 600) && (lo + d >= mov.length || Math.abs(mov[lo + d] - t) > 600)) break;
      }
      return mejor === null ? lo : mejor;
    }
    const nuevos = [];
    const poner = (tipo, t) => nuevos.push({ id: nuevoId(), metros: Math.round(p[colocar(t)][0]), tipo, minutos: 0, nota: "", auto: true });

    // carbohidratos
    if (cfg.carbs > 0) {
      let t = 0;
      for (let vueltas = 0; vueltas < 500; vueltas++) {
        const barrita = cfg.barritas && t + (cfg.gBarrita / cfg.carbs) * 3600 < totalMov / 2;
        const gramos = barrita ? cfg.gBarrita : cfg.gGel;
        const siguiente = t + (gramos / cfg.carbs) * 3600;
        const parada = comidas.find((c) => c > t && c < siguiente);
        if (parada !== undefined) { t = parada; continue; }
        if (siguiente > totalMov - 15 * 60) break;
        if (!cerca(["gel", "barrita"], siguiente, 10 * 60)) poner(barrita ? "barrita" : "gel", siguiente);
        t = siguiente;
      }
    }
    // beber cada N minutos, que con calor pasan más deprisa: la misma regla
    // que el agua (a 30 °C, un 50 % más a menudo)
    if (cfg.beber > 0) {
      const tiempo = estado.tiempo;
      const necesidad = [0];
      for (let i = 1; i < mov.length; i++) necesidad.push(necesidad[i - 1] + (mov[i] - mov[i - 1]) * factorCalor(tiempo ? tiempo.temp[i] : null));
      let i = 0;
      for (let k = 1; k < 1000; k++) {
        const objetivo = k * cfg.beber * 60;
        while (i < necesidad.length && necesidad[i] < objetivo) i++;
        if (i >= necesidad.length) break;
        const t = mov[i];
        if (t > totalMov - 10 * 60) break;
        if (!cerca(["beber"], t, 5 * 60)) poner("beber", t);
      }
    }
    estado.plan = estado.plan.concat(nuevos);
    estado.firmaPlan = null; // se pone tras recalcular, con el horario nuevo
    cambioPlan();
    estado.firmaPlan = firma();
    recordar();
    pintarResumenComida();
    tostada(`Plan generado: ${nuevos.filter((x) => x.tipo !== "beber").length} para comer y ${nuevos.filter((x) => x.tipo === "beber").length} para beber.`);
  }

  function quitarAutomaticos() {
    const antes = estado.plan.length;
    estado.plan = estado.plan.filter((x) => !x.auto);
    estado.firmaPlan = null;
    if (estado.analisis && estado.plan.length !== antes) cambioPlan();
  }

  /**
   * El agua, tramo a tramo: los ml/h de cada uno, subidos con el calor de ese
   * tramo a la hora de paso, y dónde se acaba con los bidones y las recargas
   * del plan (las paradas de desayuno y avituallamiento rellenan).
   */
  function cuentaAgua(cfg, mov) {
    const capacidad = cfg.bidones * cfg.bidonMl;
    const u = estado.ultimo, a = estado.analisis, p = a.perfil;
    const tiempo = estado.tiempo;
    const recargas = new Set(estado.plan.filter((x) => TIPOS[x.tipo].recarga).map((x) => indiceEn(x.metros)));
    let total = 0, gastado = 0, desde = { metros: 0 }, seco = null, maxFactor = 1;
    for (let i = 1; i < p.length; i++) {
      const f = factorCalor(tiempo ? tiempo.temp[i] : null);
      if (f > maxFactor) maxFactor = f;
      const ml = (cfg.agua * f * (mov[i] - mov[i - 1])) / 3600;
      total += ml;
      gastado += ml;
      if (!seco && capacidad > 0 && cfg.agua > 0 && gastado > capacidad) seco = { metros: p[i][0], hora: u.salida + u.segundos[i] * 1000, desde: desde };
      if (recargas.has(i)) { gastado = 0; desde = { metros: p[i][0] }; }
    }
    const res = { total, capacidad, recargas: recargas.size, maxFactor, conCalor: !!tiempo };
    if (seco) {
      // dónde rellenar: un sitio con agua antes de quedarse seco (de la ruta o
      // de OpenStreetMap), de los últimos 10 km antes de ese punto el mejor:
      // agua confirmada o punto de la ruta, abierto a tu hora y poco desvío
      const sitios = puntosDeRecarga().filter((x) => x.origen !== "plan" && x.metros > seco.desde.metros + 500).map(aSugerencia);
      const antes = sitios.filter((x) => x.metros <= seco.metros);
      const cerca10 = antes.filter((x) => x.metros >= seco.metros - 10000);
      const nota = (x) => (x.origen === "ruta" || (x.sitio && x.sitio.cat === "agua") ? 2 : 0) + (x.horario && x.horario.estado === "abierto" ? 1 : 0) - (x.desvio || 0) / 300;
      res.seco = seco;
      res.antes = cerca10.length ? cerca10.slice().sort((x, y) => nota(y) - nota(x) || y.metros - x.metros)[0] : antes.pop();
      res.despues = sitios.find((x) => x.metros > seco.metros);
    }
    return res;
  }

  /** Un punto de recarga como sugerencia de «Rellenar ahí»: qué es, dónde y con qué nota se añade. */
  function aSugerencia(x) {
    const km = Math.round(x.metros / 100) / 10;
    if (x.origen !== "osm") return Object.assign({}, x, { km, etiqueta: x.etiqueta || "Punto con agua", texto: x.nombre, minutos: 10 });
    const s = x.sitio, C = cerca.CATEGORIAS[s.cat];
    // en la sugerencia sí se dice si el horario no se sabe: no es lo mismo que abierto
    const detalles = [s.nombre ? s.generico : "", x.desvio >= 30 ? `a ${entero(x.desvio)} m del camino` : "", textoHorario(x.horario, false)].filter(Boolean).join(", ");
    return Object.assign({}, x, {
      km,
      etiqueta: C.etiqueta,
      texto: nombreSitio(s) + (detalles ? `, ${detalles}` : ""),
      nota: nombreSitio(s) + (x.desvio >= 30 ? ` · a ${entero(x.desvio)} m` : ""),
      minutos: C.minutos,
      osm: s.id,
    });
  }

  function pintarResumenComida() {
    const caja = $("plan-comida-resumen");
    const u = estado.ultimo, a = estado.analisis;
    if (!u || !a) { caja.innerHTML = "Carga una ruta para generar el plan."; return; }
    const cfg = comida();
    const mov = enMovimiento();
    const cuenta = (t) => estado.plan.filter((x) => x.tipo === t).length;
    const geles = cuenta("gel"), barritas = cuenta("barrita"), beber = cuenta("beber"), sales = cuenta("sales");
    const gramos = geles * cfg.gGel + barritas * cfg.gBarrita;
    const horas = u.movimiento / 3600;
    const partes = [];
    if (geles) partes.push(`<b>${geles} ${geles === 1 ? "gel" : "geles"}</b>`);
    if (barritas) partes.push(`<b>${barritas} ${barritas === 1 ? "barrita" : "barritas"}</b>`);
    if (sales) partes.push(`<b>${sales}</b> de sales`);
    if (beber) partes.push(`<b>${beber}</b> avisos de beber`);
    const agua = cuentaAgua(cfg, mov);
    const calor = !agua.conCalor
      ? ` (a ${entero(cfg.agua)} ml/h: sin previsión de temperatura todavía)`
      : agua.maxFactor > 1.02
        ? ` (con el calor, hasta un ${Math.round((agua.maxFactor - 1) * 100)} % más en las horas más calurosas)`
        : " (sin calor que la suba)";
    let html = partes.length
      ? `<p>Llevas ${partes.join(", ")} para ${duracion(u.movimiento)} en movimiento${gramos ? `: ${entero(gramos)} g de carbohidratos, <b>${entero(gramos / horas)} g por hora</b>${estado.plan.some((x) => TIPOS[x.tipo].come) ? " sin contar lo que comas en las paradas" : ""}` : ""}. Agua: <b>${litros(agua.total)}</b> en total${calor}.</p>`
      : `<p>Pulsa «Generar plan de avituallamiento» y te coloco los recordatorios de comer y beber según tu horario. Agua para esta ruta: <b>${litros(agua.total)}</b>${calor}.</p>`;

    if (agua.capacidad > 0 && cfg.agua > 0) {
      if (agua.seco) {
        let sugerencia;
        if (agua.antes) {
          const x = agua.antes;
          sugerencia = `Antes tienes ${esc(x.etiqueta.toLowerCase())}${x.texto ? ` (${esc(x.texto)})` : ""} en el km ${decimal(x.km)}. <button type="button" class="plan-boton-pequeno" data-avituallar="${Math.round(x.metros)}" data-nota="${esc(x.nota || x.texto || x.etiqueta)}" data-minutos="${x.minutos || 10}"${x.osm ? ` data-osm="${esc(x.osm)}"` : ""}>Rellenar ahí</button>`;
        } else if (agua.despues) {
          sugerencia = `El primer sitio con agua está más adelante, en el km ${decimal(agua.despues.km)} (${esc(agua.despues.texto || agua.despues.etiqueta)}). Toca la ruta donde sepas que hay agua y añade un avituallamiento, o lleva más.`;
        } else {
          sugerencia = "No hay fuentes ni tiendas en la ruta ni cerca de ella (mira «Agua y comida en el camino»): toca la ruta donde sepas que hay agua y añade un avituallamiento.";
        }
        html += `<p class="plan-alerta">Con ${cfg.bidones} × ${entero(cfg.bidonMl)} ml <b>te quedas sin agua hacia el km ${decimal(agua.seco.metros / 1000)}</b> (${hora(agua.seco.hora)}). ${sugerencia}</p>`;
      } else {
        html += `<p class="plan-bien">El agua llega: ${cfg.bidones} × ${entero(cfg.bidonMl)} ml${agua.recargas ? ` y ${agua.recargas} ${agua.recargas === 1 ? "recarga" : "recargas"}` : ""}.</p>`;
      }
    }
    const hayAuto = estado.plan.some((x) => x.auto);
    if (hayAuto && estado.firmaPlan && estado.firmaPlan !== firma()) {
      html += `<p class="plan-alerta">Has cambiado la salida, el ritmo o las paradas desde que se generó el plan. <button type="button" class="plan-boton-pequeno" data-regenerar>Volver a generarlo</button></p>`;
    }
    caja.innerHTML = html;
  }

  // los botones del bloque de comida viven fuera de #plan-resultado
  $("plan-comida-resumen").addEventListener("click", (e) => {
    const r = e.target.closest("[data-avituallar]");
    if (r) anadir("avituallamiento", parseInt(r.dataset.avituallar, 10), r.dataset.nota || "", { minutos: parseInt(r.dataset.minutos, 10) || 10, osm: r.dataset.osm || undefined });
    if (e.target.closest("[data-regenerar]")) generarPlan();
  });
  $("plan-generar").addEventListener("click", generarPlan);
  $("plan-quitar-auto").addEventListener("click", quitarAutomaticos);
  ["plan-carbs", "plan-g-gel", "plan-beber", "plan-bidones", "plan-bidon-ml", "plan-agua", "plan-g-barrita"].forEach((id) =>
    $(id).addEventListener("input", () => { guardar(CLAVE_COMIDA, comida()); pintarResumenComida(); })
  );
  $("plan-barritas").addEventListener("change", () => { mostrarModo(); guardar(CLAVE_COMIDA, comida()); pintarResumenComida(); });

  // ------------------------------------------------------------- eventos
  $("plan-gpx").addEventListener("change", (e) => {
    $("plan-mis-rutas").value = "";
    cargarArchivo(e.target.files[0]);
    e.target.value = "";
  });
  const zona = $("plan-soltar");
  ["dragenter", "dragover"].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add("encima"); }));
  ["dragleave", "drop"].forEach((t) => zona.addEventListener(t, () => zona.classList.remove("encima")));
  zona.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) { $("plan-mis-rutas").value = ""; cargarArchivo(f); }
  });
  $("plan-mis-rutas").addEventListener("change", (e) => {
    if (!e.target.value) return;
    cargarRuta(e.target.value, true);
  });
  $("plan-olvidar").addEventListener("click", () => {
    borrar(CLAVE_GPX);
    cerca.olvidar();
    $("plan-recordado").hidden = true;
    avisar("Olvidado. Este móvil ya no guarda ningún GPX ni plan del planificador.", "ok");
  });

  const salida = $("plan-salida");
  const ahora = new Date();
  ahora.setMinutes(0, 0, 0);
  salida.min = aInput(ahora.getTime());
  salida.max = aInput(ahora.getTime() + DIAS * 24 * 3600000);
  salida.value = aInput(estado.salidaDeseada);
  salida.addEventListener("change", () => {
    const ms = deInput(salida.value);
    if (ms !== null) elegirSalida(ms);
  });

  function alCambiarAjustes() {
    mostrarModo();
    guardar(CLAVE_AJUSTES, ajustes());
    recalcular();
  }
  ["plan-ftp", "plan-peso", "plan-kmh"].forEach((id) => $(id).addEventListener("input", alCambiarAjustes));
  document.querySelectorAll('input[name="plan-intensidad"], input[name="plan-bici"]').forEach((r) => r.addEventListener("change", alCambiarAjustes));
  $("plan-sin-ftp").addEventListener("change", alCambiarAjustes);

  // ------------------------------------------------------------- arranque
  cargarAjustes();
  mostrarModo();
  const pedida = new URLSearchParams(location.search).get("ruta");
  const recordado = leer(CLAVE_GPX);
  // lo guardado por la versión anterior tenía "paradas" en vez de "plan"
  const guardado = recordado ? { plan: recordado.plan || recordado.paradas || [], firmaPlan: recordado.firmaPlan || null } : null;
  if (pedida && conf.rutas.some((r) => r.slug === pedida)) {
    cargarRuta(pedida, false, recordado && recordado.slug === pedida ? guardado : null);
  } else if (recordado && recordado.slug && conf.rutas.some((r) => r.slug === recordado.slug)) {
    cargarRuta(recordado.slug, false, guardado);
  } else if (recordado && recordado.xml) {
    cargarXml(recordado.xml, recordado.nombre, guardado);
  }
}
