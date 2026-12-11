// El Garaje - el planificador.
//
// Carga un GPX (un archivo del móvil o una de las rutas de la web), lo
// analiza en el navegador con el mismo código que las rutas al generar la
// web (assets/lib/*.mjs) y pinta lo mismo que una ficha de ruta: mapa, viento,
// perfil y subidas. Además calcula el horario de paso con el FTP o con una
// media en llano (assets/plan-modelo.mjs), con las paradas que se añadan.
//
// Nada sale del móvil: el archivo se lee aquí y se guarda, si se puede, en
// el almacenamiento del navegador para recuperarlo la próxima vez. A
// Open-Meteo solo van las coordenadas de la malla del viento (viento.js).

const nodo = document.getElementById("datos-planificar");
if (nodo) iniciar(JSON.parse(nodo.textContent));

async function iniciar(conf) {
  const V = "?v=" + conf.ver;
  const lib = (n) => import(conf.base + "assets/lib/" + n + V);
  const [gpx, puntosLib, render, formato, content, modelo] = await Promise.all([
    lib("gpx.mjs"),
    lib("puntos.mjs"),
    lib("render.mjs"),
    lib("formato.mjs"),
    lib("content.mjs"),
    import(conf.base + "assets/plan-modelo.mjs" + V),
  ]);
  const { esc } = content;
  const { km, entero, decimal } = formato;

  const $ = (id) => document.getElementById(id);
  const CLAVE_AJUSTES = "garaje-plan-ajustes";
  const CLAVE_GPX = "garaje-plan-gpx";
  const ZONA = "Europe/Madrid";
  const DIAS = 7;
  const MAX_BYTES = 30 * 1024 * 1024;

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
      ftp: parseFloat($("plan-ftp").value) || 0,
      peso: parseFloat($("plan-peso").value) || 0,
      intensidad: parseFloat(radio("plan-intensidad")) || 0.7,
      bici: radio("plan-bici") || "gravel",
      llanoKmh: parseFloat($("plan-kmh").value) || 0,
    };
  }
  function cargarAjustes() {
    const a = leer(CLAVE_AJUSTES);
    if (!a) return;
    if (a.ftp) $("plan-ftp").value = a.ftp;
    if (a.peso) $("plan-peso").value = a.peso;
    if (a.llanoKmh) $("plan-kmh").value = a.llanoKmh;
    if (a.intensidad) ponerRadio("plan-intensidad", String(a.intensidad));
    if (a.bici) ponerRadio("plan-bici", a.bici);
    $("plan-sin-ftp").checked = a.modo === "media";
  }
  function mostrarModo() {
    const sin = $("plan-sin-ftp").checked;
    $("plan-con-ftp").hidden = sin;
    $("plan-sin-ftp-campos").hidden = !sin;
  }

  // ---------------------------------------------------------------- estado
  const estado = {
    analisis: null,
    loc: null,
    nombre: "",
    slug: null,
    xml: "",
    waypoints: [],
    paradas: [],
    salidaDeseada: proximaHora(),
    api: null, // el viento, cuando ha cargado: { elegir, horas, inicio, maximo, viento }
    iSalida: null,
    viento: null,
    horas: null,
    ultimo: null, // el último horario calculado
  };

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

  /** Una ruta de la web: sus datos ya analizados, los mismos que su ficha. */
  function cargarAnalizada(datos, slug, opciones = {}) {
    estado.analisis = datos;
    estado.loc = localizadorDePerfil(datos.perfil);
    estado.nombre = datos.nombre;
    estado.slug = slug;
    estado.xml = "";
    estado.waypoints = (datos.puntos || []).map((pt) => Object.assign({}, pt));
    estado.paradas = (opciones.paradas || []).filter((p) => p.metros >= 0 && p.minutos > 0);
    recordar();
    avisar(`Cargada «${estado.nombre}»: ${km(datos.distancia)} km.`, "ok");
    pintar();
    if (opciones.desplazar) $("plan-resultado").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ------------------------------------------------------------ cargar GPX
  function cargarXml(xml, nombre, opciones = {}) {
    if (!/<gpx[\s>]/i.test(xml)) {
      avisar("Este archivo no es un GPX.", "error");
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
    estado.slug = opciones.slug || null;
    estado.waypoints = puntosLib.puntosDelGpx(leido.waypoints, estado.loc);
    estado.paradas = (opciones.paradas || []).filter((p) => p.metros >= 0 && p.minutos > 0);
    // se guarda la versión ligera (como la de descarga) para la próxima vez
    estado.xml = gpx.gpxLigero(leido.points, estado.nombre).xml;
    recordar();

    const sinAltitud = analisis.conAltitud ? "" : " Este GPX no trae altitud: no hay perfil ni subidas, y el horario va sin pendientes.";
    avisar(`Cargada «${estado.nombre}»: ${km(analisis.distancia)} km.${sinAltitud}`, sinAltitud ? "aviso" : "ok");
    pintar();
    if (opciones.desplazar) $("plan-resultado").scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  }

  function recordar() {
    const ok = guardar(CLAVE_GPX, { nombre: estado.nombre, slug: estado.slug, xml: estado.slug ? "" : estado.xml, paradas: estado.paradas });
    $("plan-recordado").hidden = !ok;
    if (ok) $("plan-recordado-texto").textContent = `Este móvil recordará «${estado.nombre}» para la próxima vez.`;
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

  async function cargarRuta(slug, desplazar, paradas) {
    const ruta = conf.rutas.find((r) => r.slug === slug);
    if (!ruta) return;
    avisar("Cargando «" + ruta.nombre + "»…");
    try {
      const r = await fetch(conf.base + "planificar/rutas/" + encodeURIComponent(slug) + ".json" + V);
      if (!r.ok) throw new Error("HTTP " + r.status);
      if (modelo.BICIS[ruta.bici]) ponerRadio("plan-bici", ruta.bici);
      cargarAnalizada(await r.json(), slug, { desplazar, paradas });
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
      paradas: estado.paradas,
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

  // --------------------------------------------------- lo que se pinta
  function puntosDelPlan() {
    const paradas = estado.paradas.map((p) => {
      const sitio = estado.loc.porDistancia(p.metros);
      return {
        tipo: "otro",
        etiqueta: "Parada",
        texto: `${p.minutos} min`,
        km: Math.round(p.metros / 100) / 10,
        metros: p.metros,
        lat: sitio.lat,
        lon: sitio.lon,
      };
    });
    return estado.waypoints.concat(paradas).sort((a, b) => a.metros - b.metros);
  }

  function pintar() {
    const a = estado.analisis;
    // el mapa anterior fuera: cada GPX monta el suyo
    if (window.GarajeMapa && window.GarajeMapa.mapa && window.GarajeMapa.tipo === "ruta") {
      try { window.GarajeMapa.mapa.remove(); } catch (e) {}
      window.GarajeMapa = null;
    }
    estado.api = null;
    estado.iSalida = null;
    estado.viento = null;
    estado.horas = null;

    const puntos = puntosDelPlan();
    const r = Object.assign({}, a, { nombre: estado.nombre });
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
  </section>

  <section class="panel ajustado c12"><div id="mapa" class="mapa"></div></section>

  ${render.panelViento("Las flechas dan el viento a la hora elegida. Los colores de la ruta, el horario y la llegada usan el de la hora a la que pasarías por cada tramo con tu ritmo.")}

  ${a.conAltitud ? `<section class="panel ajustado c12">${render.silueta(a.perfil, { puntos, subidas: a.subidas || [], hero: true })}</section>` : ""}

  <section class="panel c5 columna-lateral">
    ${render.bloqueSubidas(r)}
    ${
      puntos.length
        ? `<h2 class="titulo-panel">Paradas y puntos</h2>
    <ul class="paradas">${puntos
      .map(
        (pt) => `<li><button type="button" class="parada" data-metros="${Math.round(pt.metros)}">
        <span class="parada-km">km ${decimal(pt.km)}</span>
        <span class="parada-texto"><b>${esc(pt.etiqueta)}</b>${pt.texto ? ` ${esc(pt.texto)}` : ""}</span>
      </button></li>`
      )
      .join("")}</ul>`
        : ""
    }
  </section>

  <section class="panel c7 plan-horario-panel">
    <h2 class="titulo-panel">Horario de paso</h2>
    <div class="tabla-scroll"><table class="plan-horario"><thead><tr><th>Km</th><th>Hora</th><th>Altitud</th><th>Viento</th></tr></thead><tbody id="plan-horario"></tbody></table></div>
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
        lat: pt.lat, lon: pt.lon, km: pt.km, etiqueta: pt.etiqueta, texto: pt.texto,
        aviso: pt.aviso, icono: (puntosLib.TIPOS_PUNTO[pt.tipo] || puntosLib.TIPOS_PUNTO.otro).icono,
      })),
      plan: {
        dias: DIAS,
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
          return texto;
        },
      },
    });
    pintarTiempos();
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

  function pintarTiempos() {
    const u = estado.ultimo;
    const a = estado.analisis;
    if (!u || !a || !$("plan-mov")) return;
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

    // el horario: cada 10 km (cada 5 en rutas cortas), las paradas y la llegada
    const p = a.perfil;
    const total = p[p.length - 1][0];
    const paso = total < 40000 ? 5000 : 10000;
    const marcas = [];
    for (let m = 0; m < total - paso * 0.3; m += paso) marcas.push({ metros: m });
    estado.paradas.forEach((pa) => marcas.push({ metros: pa.metros, parada: pa.minutos }));
    marcas.push({ metros: total, llegada: true });
    marcas.sort((x, y) => x.metros - y.metros);
    $("plan-horario").innerHTML = marcas
      .map((mk) => {
        const i = indiceEn(mk.metros);
        let t = u.salida + u.segundos[i] * 1000;
        // en una parada, la hora a la que se llega (antes de descansar)
        if (mk.parada) t -= mk.parada * 60 * 1000;
        const w = vientoEnPunto(i);
        const viento = w
          ? `<span class="plan-viento"><i style="background:${window.GarajeViento ? window.GarajeViento.colorDe(w.vel) : "#888"}"></i>${Math.round(w.vel)} km/h del ${w.de}</span> <span class="plan-rel v-${w.clase}-texto">${w.relacion}</span>`
          : `<span class="plan-sin">—</span>`;
        const etiqueta = mk.llegada ? "Llegada" : mk.parada ? `Parada · ${mk.parada} min` : "";
        return `<tr${mk.parada ? ' class="es-parada"' : mk.llegada ? ' class="es-llegada"' : ""}>
          <td>${decimal(mk.metros / 1000)}${etiqueta ? `<small>${etiqueta}</small>` : ""}</td>
          <td>${hora(t)}</td>
          <td>${p[i][1] === null ? "—" : entero(p[i][1]) + " m"}</td>
          <td>${mk.llegada ? "" : viento}</td>
        </tr>`;
      })
      .join("");
  }

  // --------------------------------------------------------------- paradas
  function pintarParadas() {
    $("plan-lista-paradas").innerHTML = estado.paradas
      .map((p, i) => `<li><span>km ${decimal(p.metros / 1000)} · ${p.minutos} min</span> <button type="button" data-quitar="${i}">Quitar</button></li>`)
      .join("");
  }
  $("plan-lista-paradas").addEventListener("click", (e) => {
    const b = e.target.closest("[data-quitar]");
    if (!b) return;
    estado.paradas.splice(parseInt(b.dataset.quitar, 10), 1);
    pintarParadas();
    if (estado.analisis) { recordar(); pintar(); }
  });
  $("plan-anadir-parada").addEventListener("click", () => {
    const kmP = parseFloat(String($("plan-parada-km").value).replace(",", "."));
    const min = parseInt($("plan-parada-min").value, 10);
    if (!Number.isFinite(kmP) || kmP < 0 || !(min > 0)) {
      avisar("Para añadir una parada pon el kilómetro y los minutos.", "aviso");
      return;
    }
    if (estado.analisis && kmP * 1000 > estado.analisis.distancia) {
      avisar(`Esta ruta solo tiene ${km(estado.analisis.distancia)} km.`, "aviso");
      return;
    }
    estado.paradas.push({ metros: Math.round(kmP * 1000), minutos: min });
    estado.paradas.sort((x, y) => x.metros - y.metros);
    $("plan-parada-km").value = "";
    $("plan-parada-min").value = "";
    pintarParadas();
    if (estado.analisis) { recordar(); pintar(); }
  });

  // ------------------------------------------------------------- eventos
  $("plan-gpx").addEventListener("change", (e) => {
    $("plan-mis-rutas").value = "";
    estado.paradas = [];
    pintarParadas();
    cargarArchivo(e.target.files[0]);
    e.target.value = "";
  });
  const zona = $("plan-soltar");
  ["dragenter", "dragover"].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add("encima"); }));
  ["dragleave", "drop"].forEach((t) => zona.addEventListener(t, () => zona.classList.remove("encima")));
  zona.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) { $("plan-mis-rutas").value = ""; estado.paradas = []; pintarParadas(); cargarArchivo(f); }
  });
  $("plan-mis-rutas").addEventListener("change", (e) => {
    if (!e.target.value) return;
    estado.paradas = [];
    pintarParadas();
    cargarRuta(e.target.value, true);
  });
  $("plan-olvidar").addEventListener("click", () => {
    borrar(CLAVE_GPX);
    $("plan-recordado").hidden = true;
    avisar("Olvidado. Este móvil ya no guarda ningún GPX del planificador.", "ok");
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
  if (pedida && conf.rutas.some((r) => r.slug === pedida)) {
    cargarRuta(pedida, false);
  } else if (recordado && recordado.slug && conf.rutas.some((r) => r.slug === recordado.slug)) {
    estado.paradas = recordado.paradas || [];
    pintarParadas();
    cargarRuta(recordado.slug, false, recordado.paradas);
  } else if (recordado && recordado.xml) {
    estado.paradas = recordado.paradas || [];
    pintarParadas();
    cargarXml(recordado.xml, recordado.nombre, { paradas: recordado.paradas });
  }
}
