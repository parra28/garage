// El Garaje - el viento en los mapas.
//
// Previsión por horas de Open-Meteo (gratuita, sin cuenta) para los próximos
// tres días. Se pide una sola vez al abrir la página, para una malla de
// puntos sobre la zona, y se guarda media hora en la sesión del navegador.
//
// Los dos mapas (el de rutas y el de cada ruta) funcionan igual:
//   - un campo de flechas que llena el mapa, una cada ~45 px, interpolado
//     entre los puntos de la malla; se rehace al mover o acercar el mapa. La
//     flecha apunta hacia donde sopla y su tamaño dice la fuerza;
//   - un control en la esquina con la hora, "ver en el mapa" y el viento en
//     el centro del mapa.
// En la ficha de ruta, además, la línea se pinta según cómo pilla el viento
// en cada tramo (de cara, lateral o a favor), a la hora a la que pasarías por
// él, y bajo el mapa va el resumen con su propio deslizador, sincronizado.
//
// Los mapas los montan ruta.js y explorar.js; este script los recoge del
// evento "garaje:mapa" (o de window.GarajeMapa si ya estaban montados).
(function () {
  if (typeof L === "undefined" || !window.fetch) return;

  var API = "https://api.open-meteo.com/v1/forecast";
  var ZONA = "Europe/Madrid";
  var MEDIA_HORA = 30 * 60 * 1000;
  var LIMITE_CARA = 45; // grados: el viento viene de menos de 45° de tu rumbo
  var LIMITE_FAVOR = 135; // grados: viene de más de 135°, o sea, por detrás
  var PASO_PX = 45; // separación entre flechas en pantalla
  var MAX_PUNTOS = 64; // puntos reales que se piden a Open-Meteo, como mucho
  var FLECHA = '<path d="M12 2.5 18 11h-4v10.5h-4V11H6z"/>';
  // la fuerza del viento por colores: un solo tono, de gris a azul oscuro,
  // para no confundirse con el rojo y el verde de "de cara" y "a favor"
  var TRAMOS = [
    { hasta: 10, color: "#a4abb1", texto: "0–10" },
    { hasta: 20, color: "#6b8aa3", texto: "10–20" },
    { hasta: 30, color: "#34566e", texto: "20–30" },
    { hasta: Infinity, color: "#14283a", texto: "+30" },
  ];
  function colorDe(vel) {
    for (var i = 0; i < TRAMOS.length; i++) if (vel < TRAMOS[i].hasta) return TRAMOS[i].color;
    return TRAMOS[TRAMOS.length - 1].color;
  }

  // ------------------------------------------------------------ utilidades
  function rad(g) { return (g * Math.PI) / 180; }
  function grados(r) { return (r * 180) / Math.PI; }

  /** Rumbo en grados (0 = norte, 90 = este) de a hacia b. */
  function rumbo(a, b) {
    var f1 = rad(a[0]), f2 = rad(b[0]), dl = rad(b[1] - a[1]);
    var y = Math.sin(dl) * Math.cos(f2);
    var x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (grados(Math.atan2(y, x)) + 360) % 360;
  }

  /** Diferencia entre dos ángulos, de 0 a 180. */
  function diferencia(a, b) {
    var d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  }

  var NOMBRES = ["norte", "nordeste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];
  function deDonde(g) { return NOMBRES[Math.round(g / 45) % 8]; }
  function kmh(n) { return Math.round(n); }

  var FORMATO_DIA = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", timeZone: ZONA });
  var FORMATO_HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });
  var FORMATO_FECHA = new Intl.DateTimeFormat("es-ES", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONA });
  function mismoDia(a, b) { return FORMATO_FECHA.format(a) === FORMATO_FECHA.format(b); }
  function etiquetaHora(ms, esAhora) {
    var d = new Date(ms);
    if (esAhora) return "ahora (" + FORMATO_HORA.format(d) + ")";
    var hoy = new Date(), manana = new Date(Date.now() + 864e5);
    var dia = mismoDia(d, hoy) ? "hoy" : mismoDia(d, manana) ? "mañana" : FORMATO_DIA.format(d).replace(".", "");
    return dia + ", " + FORMATO_HORA.format(d);
  }

  // ------------------------------------------------------ malla y previsión
  /**
   * Malla de puntos reales sobre una zona: como mucho MAX_PUNTOS, con la
   * misma separación en kilómetros en horizontal y en vertical.
   */
  function malla(limites) {
    var s = limites.getSouth(), n = limites.getNorth(), o = limites.getWest(), e = limites.getEast();
    var ancho = (e - o) * Math.cos(rad((s + n) / 2));
    var alto = n - s;
    var columnas = Math.max(2, Math.round(Math.sqrt(MAX_PUNTOS * (ancho / alto))));
    var filas = Math.max(2, Math.floor(MAX_PUNTOS / columnas));
    var lats = [], lons = [];
    for (var f = 0; f < filas; f++) lats.push(s + (f / (filas - 1)) * alto);
    for (var c = 0; c < columnas; c++) lons.push(o + (c / (columnas - 1)) * (e - o));
    var puntos = [];
    lats.forEach(function (la) { lons.forEach(function (lo) { puntos.push([la, lo]); }); });
    return { lats: lats, lons: lons, puntos: puntos, limites: limites };
  }

  /**
   * Pide la previsión de todos los puntos en una sola consulta. Devuelve las
   * horas y, para cada punto, { vel: [...], dir: [...], rachas: [...] }.
   */
  function prevision(puntos, dias, conTiempo, listo) {
    var lat = puntos.map(function (p) { return p[0].toFixed(3); }).join(",");
    var lon = puntos.map(function (p) { return p[1].toFixed(3); }).join(",");
    var clave = "garaje-viento:" + dias + (conTiempo ? ":tiempo" : "") + ":" + lat + ":" + lon;
    try {
      var guardado = JSON.parse(sessionStorage.getItem(clave) || "null");
      if (guardado && Date.now() - guardado.cuando < MEDIA_HORA) return listo(null, guardado.datos);
    } catch (e) {}

    var url =
      API + "?latitude=" + lat + "&longitude=" + lon +
      "&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
      // el planificador pide también temperatura, lluvia y la luz del día
      (conTiempo ? ",temperature_2m,precipitation_probability&daily=sunrise,sunset" : "") +
      "&wind_speed_unit=kmh&timeformat=unixtime&forecast_days=" + dias + "&timezone=" + encodeURIComponent(ZONA);
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        // con un punto la respuesta es un objeto; con varios, una lista
        var lista = Array.isArray(json) ? json : [json];
        var horas = ((lista[0] && lista[0].hourly && lista[0].hourly.time) || []).map(function (t) { return t * 1000; });
        if (!horas.length || lista.length !== puntos.length) throw new Error("respuesta incompleta");
        var datos = {
          horas: horas,
          puntos: lista.map(function (p) {
            var h = p.hourly || {};
            return {
              vel: h.wind_speed_10m || [], dir: h.wind_direction_10m || [], rachas: h.wind_gusts_10m || [],
              temp: h.temperature_2m || [], lluvia: h.precipitation_probability || [],
            };
          }),
        };
        // salida y puesta del sol de cada día, del primer punto de la malla
        var diario = lista[0] && lista[0].daily;
        if (diario && diario.sunrise && diario.sunset) {
          datos.sol = {
            sale: diario.sunrise.map(function (t) { return t * 1000; }),
            pone: diario.sunset.map(function (t) { return t * 1000; }),
          };
        }
        try { sessionStorage.setItem(clave, JSON.stringify({ cuando: Date.now(), datos: datos })); } catch (e) {}
        listo(null, datos);
      })
      .catch(function (e) { listo(e); });
  }

  /**
   * Viento en cualquier punto de la malla, interpolando entre sus cuatro
   * puntos reales más cercanos. Se interpolan las componentes este-oeste y
   * norte-sur, no el ángulo, para que un viento de 350° y otro de 10° den
   * norte y no sur.
   */
  function interpolador(m, datos) {
    var columnas = m.lons.length;
    function indice(valores, x) {
      var n = valores.length;
      var t = ((x - valores[0]) / (valores[n - 1] - valores[0])) * (n - 1);
      t = Math.max(0, Math.min(n - 1, t));
      var i = Math.min(n - 2, Math.floor(t));
      return { i: i, f: t - i };
    }
    return function (lat, lon, h) {
      var a = indice(m.lats, lat), b = indice(m.lons, lon);
      var u = 0, v = 0, rachas = 0, temp = 0, lluvia = 0, hayTemp = false, hayLluvia = false;
      [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(function (d) {
        var peso = (d[0] ? a.f : 1 - a.f) * (d[1] ? b.f : 1 - b.f);
        if (!peso) return;
        var p = datos.puntos[(a.i + d[0]) * columnas + (b.i + d[1])];
        var vel = p.vel[h] || 0, dir = rad(p.dir[h] || 0);
        u += peso * -vel * Math.sin(dir);
        v += peso * -vel * Math.cos(dir);
        rachas += peso * (p.rachas[h] || 0);
        if (p.temp && p.temp[h] !== undefined && p.temp[h] !== null) { temp += peso * p.temp[h]; hayTemp = true; }
        if (p.lluvia && p.lluvia[h] !== undefined && p.lluvia[h] !== null) { lluvia += peso * p.lluvia[h]; hayLluvia = true; }
      });
      return {
        vel: Math.sqrt(u * u + v * v), dir: (grados(Math.atan2(-u, -v)) + 360) % 360, rachas: rachas,
        temp: hayTemp ? temp : null, lluvia: hayLluvia ? lluvia : null,
      };
    };
  }

  /** Índice de la primera hora que aún no ha pasado. */
  function horaActual(horas) {
    var ahora = Date.now() - 30 * 60 * 1000;
    for (var i = 0; i < horas.length; i++) if (horas[i] >= ahora) return i;
    return 0;
  }

  // ------------------------------------------------------ campo de flechas
  /**
   * Llena la parte visible del mapa (dentro de la malla) con flechas cada
   * PASO_PX píxeles. Se rehace al mover o acercar el mapa; al cambiar de
   * hora solo se giran y se escalan las que ya hay.
   */
  function campoDeFlechas(mapa, m, viento) {
    var capa = L.layerGroup();
    var marcas = [];
    var hora = 0;

    function dibujarUna(marca) {
      var el = marca.marker.getElement();
      if (!el) return;
      var w = viento(marca.lat, marca.lon, hora);
      var svg = el.querySelector("svg");
      // el color dice los km/h y el tamaño lo refuerza: de 13 a 21 px
      var tam = 13 + Math.min(w.vel, 40) * 0.2;
      svg.style.width = svg.style.height = tam.toFixed(1) + "px";
      svg.style.transform = "rotate(" + ((w.dir + 180) % 360).toFixed(0) + "deg)";
      svg.style.fill = colorDe(w.vel);
    }

    function rehacer() {
      capa.clearLayers();
      marcas = [];
      var visible = mapa.getBounds();
      var tam = mapa.getSize();
      for (var y = PASO_PX / 2; y < tam.y; y += PASO_PX) {
        for (var x = PASO_PX / 2; x < tam.x; x += PASO_PX) {
          var ll = mapa.containerPointToLatLng([x, y]);
          if (!m.limites.contains(ll) || !visible.contains(ll)) continue;
          var marker = L.marker(ll, {
            icon: L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="flecha-viento"><svg viewBox="0 0 24 24" aria-hidden="true">' + FLECHA + "</svg></div>" }),
            interactive: false,
            keyboard: false,
          }).addTo(capa);
          marcas.push({ marker: marker, lat: ll.lat, lon: ll.lng });
        }
      }
      marcas.forEach(dibujarUna);
    }

    mapa.on("moveend zoomend resize", function () { if (mapa.hasLayer(capa)) rehacer(); });
    return {
      hora: function (h) { hora = h; marcas.forEach(dibujarUna); },
      mostrar: function (si) {
        if (si && !mapa.hasLayer(capa)) { capa.addTo(mapa); rehacer(); }
        if (!si && mapa.hasLayer(capa)) mapa.removeLayer(capa);
      },
    };
  }

  /** true en pantallas táctiles sin ratón: el viento se ve al tocar. */
  function tocar() {
    return !!(window.matchMedia && window.matchMedia("(hover: none)").matches);
  }

  // ------------------------------------------------------ control del mapa
  /** El mismo control en los dos mapas, plegable en el móvil. */
  function controlDelMapa(mapa) {
    var control = L.control({ position: "bottomright" });
    var div;
    control.onAdd = function () {
      div = L.DomUtil.create("details", "control-viento");
      if (!window.matchMedia || !window.matchMedia("(max-width: 620px)").matches) div.open = true;
      div.innerHTML =
        '<summary class="control-viento-cab"><span>Viento</span><output class="cv-hora">cargando…</output></summary>' +
        '<input type="range" class="cv-rango" aria-label="Hora de la previsión del viento" disabled>' +
        '<p class="control-viento-dato cv-dato"></p>' +
        '<div class="control-viento-escala" aria-hidden="true">' +
        TRAMOS.map(function (t) { return '<span><i style="background:' + t.color + '"></i>' + t.texto + "</span>"; }).join("") +
        "<small>km/h</small></div>" +
        '<p class="control-viento-pista">' + (tocar() ? "Toca el mapa para ver el viento en ese punto." : "Pasa el ratón por el mapa para ver el viento en cada punto.") + "</p>" +
        '<label class="control-viento-ver"><input type="checkbox" class="cv-ver" checked> Ver en el mapa</label>';
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    };
    control.addTo(mapa);
    mapa.attributionControl.addAttribution('Viento: <a href="https://open-meteo.com/">Open-Meteo</a>');
    return {
      rango: div.querySelector(".cv-rango"),
      hora: div.querySelector(".cv-hora"),
      dato: div.querySelector(".cv-dato"),
      ver: div.querySelector(".cv-ver"),
      sinDatos: function () {
        div.querySelector(".cv-hora").textContent = "sin datos";
        div.querySelector(".cv-dato").textContent = "No se ha podido cargar la previsión.";
      },
    };
  }

  /**
   * Monta el viento sobre un mapa: malla, consulta, campo de flechas y
   * control. opciones.alCambiar(hora, viento, horas) se llama cada vez que
   * cambia la hora elegida.
   */
  function vientoEnMapa(mapa, limites, opciones) {
    // la malla cubre la zona pedida y todo lo que se ve al abrir el mapa
    mapa.whenReady(function () { montar(L.latLngBounds(limites.getSouthWest(), limites.getNorthEast()).extend(mapa.getBounds().pad(0.15)), mapa, opciones); });
  }

  function montar(limites, mapa, opciones) {
    var m = malla(limites);
    var ctl = controlDelMapa(mapa);
    var deslizadores = [ctl.rango].concat(opciones.deslizadores || []);
    var etiquetas = [ctl.hora].concat(opciones.etiquetas || []);

    prevision(m.puntos, opciones.dias || 3, !!opciones.tiempo, function (error, datos) {
      if (error) {
        ctl.sinDatos();
        if (opciones.alFallar) opciones.alFallar(error);
        return;
      }
      var viento = interpolador(m, datos);
      var campo = campoDeFlechas(mapa, m, viento);
      var horas = datos.horas;
      var inicio = horaActual(horas);
      var maximo = Math.max(inicio, horas.length - 1 - (opciones.horasDeMargen || 0));
      var actual = inicio;

      function datoCentro(h) {
        var c = mapa.getCenter();
        if (!m.limites.contains(c)) { ctl.dato.textContent = ""; return; }
        var w = viento(c.lat, c.lng, h);
        ctl.dato.innerHTML = "En el centro del mapa: del <b>" + deDonde(w.dir) + "</b>, <b>" + kmh(w.vel) + " km/h</b>";
      }

      // el viento en un punto: al tocar el mapa (móvil) o al pasar el ratón
      var globo = L.tooltip({ direction: "top", offset: [0, -12], className: "globo-viento", opacity: 1 });
      var donde = null;
      // el globo sale hacia donde hay sitio: cerca de un borde, hacia dentro
      var LADOS = { top: [0, -12], bottom: [0, 12], right: [12, 0], left: [-12, 0] };
      function orientar(ll) {
        var c = mapa.latLngToContainerPoint(ll), t = mapa.getSize();
        var lado = c.x < 130 ? "right" : c.x > t.x - 130 ? "left" : c.y < 110 ? "bottom" : "top";
        if (globo.options.direction !== lado) {
          globo.options.direction = lado;
          globo.options.offset = L.point(LADOS[lado]);
          if (mapa.hasLayer(globo)) mapa.closeTooltip(globo);
        }
      }
      function ensenar(ll) {
        if (!ll) { quitar(); return; }
        // sobre la línea de la ruta: kilómetro, pendiente y el viento al pasar
        var enRuta = opciones.globoRuta ? opciones.globoRuta(ll, ctl.ver.checked) : null;
        if (enRuta) {
          donde = ll;
          orientar(enRuta.ll);
          globo.setLatLng(enRuta.ll).setContent(enRuta.html);
          if (!mapa.hasLayer(globo)) mapa.openTooltip(globo);
          return;
        }
        if (!ctl.ver.checked || !m.limites.contains(ll)) { quitar(); return; }
        donde = ll;
        orientar(ll);
        var w = viento(ll.lat, ll.lng, actual);
        globo
          .setLatLng(ll)
          .setContent(
            '<span class="gv-punto" style="background:' + colorDe(w.vel) + '"></span>' +
            "<b>" + kmh(w.vel) + " km/h</b> del " + deDonde(w.dir) +
            (w.rachas ? '<span class="gv-rachas">rachas de ' + kmh(w.rachas) + " km/h</span>" : "")
          );
        if (!mapa.hasLayer(globo)) mapa.openTooltip(globo);
      }
      function quitar() {
        donde = null;
        if (mapa.hasLayer(globo)) mapa.closeTooltip(globo);
      }
      // tocar una ruta en el mapa de rutas abre su ficha: ahí no sale el globo
      function sobreUnaRuta(e) {
        var t = e.originalEvent && e.originalEvent.target;
        return !!(t && t.classList && t.classList.contains("leaflet-interactive"));
      }
      if (tocar()) {
        mapa.on("click", function (e) { if (opciones.saltarRutas && sobreUnaRuta(e)) quitar(); else ensenar(e.latlng); });
      } else {
        mapa.on("mousemove", function (e) { ensenar(e.latlng); });
        mapa.on("mouseout", quitar);
      }

      function elegir(h) {
        actual = h;
        deslizadores.forEach(function (d) { d.value = h; });
        etiquetas.forEach(function (e) { e.textContent = etiquetaHora(horas[h], h === inicio); });
        campo.hora(h);
        datoCentro(h);
        if (donde) ensenar(donde);
        if (opciones.alCambiar) opciones.alCambiar(h, viento, horas);
      }

      deslizadores.forEach(function (d) {
        d.min = inicio;
        d.max = maximo;
        d.step = 1;
        d.disabled = false;
        d.addEventListener("input", function () { elegir(parseInt(d.value, 10)); });
      });
      ctl.ver.addEventListener("change", function () {
        campo.mostrar(ctl.ver.checked);
        if (!ctl.ver.checked) quitar();
        if (opciones.alVer) opciones.alVer(ctl.ver.checked);
      });
      mapa.on("moveend", function () { datoCentro(actual); });

      campo.mostrar(true);
      elegir(inicio);
      if (opciones.alCargar) opciones.alCargar({ elegir: elegir, horas: horas, inicio: inicio, maximo: maximo, viento: viento, sol: datos.sol || null });
    });
  }

  // ------------------------------------------------------- ficha de ruta
  function montarRuta(r) {
    var panel = document.getElementById("viento");
    var perfil = r.perfil || [];
    if (!panel || perfil.length < 2 || !r.mapa || !r.linea) return;
    var resumen = document.getElementById("viento-resumen");
    var barra = document.getElementById("viento-barra");
    var total = perfil[perfil.length - 1][0] || 1;
    var vel = r.velocidad > 0 ? r.velocidad : 5; // m/s
    panel.hidden = false;

    var css = getComputedStyle(document.documentElement);
    var COLOR = {
      cara: css.getPropertyValue("--viento-cara").trim() || "#b3261e",
      lateral: css.getPropertyValue("--viento-lateral").trim() || "#8f8a80",
      favor: css.getPropertyValue("--viento-favor").trim() || "#2f6f4f",
    };
    var lineas = L.layerGroup();
    var verLineas = true;
    // lo último calculado, para el globo al pasar por la ruta
    var ultimo = null; // { iSalida, segundos, horas, viento }
    // el planificador pone su propio horario de paso (modelo de potencia y
    // paradas) y 7 días de previsión; la ficha de ruta, una media fija
    var plan = r.plan || {};

    /**
     * Si el cursor (o el dedo) está sobre la ruta, a menos de 16 px de la
     * línea: el kilómetro, la pendiente y la altitud de ese punto y, con el
     * viento a la vista, el que habrá al pasar por ahí y cómo te pilla.
     */
    function globoDeRuta(ll, conViento) {
      var mapa = r.mapa;
      var c = mapa.latLngToContainerPoint(ll);
      var mejor = -1, mejorD = Infinity;
      for (var i = 0; i < perfil.length; i++) {
        var q = mapa.latLngToContainerPoint([perfil[i][3], perfil[i][4]]);
        var d = (q.x - c.x) * (q.x - c.x) + (q.y - c.y) * (q.y - c.y);
        if (d < mejorD) { mejorD = d; mejor = i; }
      }
      if (mejor < 0 || mejorD > 16 * 16) return null;
      var p = perfil[mejor];
      var coma = function (n, dec) { return n.toFixed(dec).replace(".", ","); };
      var pend = p[2] || 0;
      var html =
        '<span class="gv-ruta"><b>km ' + coma(p[0] / 1000, 1) + "</b> · <b>" + (pend > 0 ? "+" : pend < 0 ? "−" : "") + coma(Math.abs(pend), 1) + " %</b>" +
        (p[1] !== null && p[1] !== undefined ? " · " + Math.round(p[1]) + " m" : "") + "</span>";
      if (conViento && ultimo) {
        var s = ultimo.segundos ? ultimo.segundos[mejor] : p[0] / vel;
        var h = Math.min(ultimo.horas.length - 1, ultimo.iSalida + Math.floor(s / 3600 + 0.5));
        var w = ultimo.viento(p[3], p[4], h);
        var a = perfil[Math.max(0, mejor - 1)], b = perfil[Math.min(perfil.length - 1, mejor + 1)];
        var rel = "lateral";
        if (a[3] !== b[3] || a[4] !== b[4]) {
          var dif = diferencia(rumbo([a[3], a[4]], [b[3], b[4]]), w.dir);
          rel = dif < LIMITE_CARA ? "de cara" : dif > LIMITE_FAVOR ? "a favor" : "lateral";
        }
        var claseRel = rel === "de cara" ? "cara" : rel === "a favor" ? "favor" : "lateral";
        var paso = ultimo.horas[ultimo.iSalida] + s * 1000;
        html +=
          '<span class="gv-linea"><span class="gv-punto" style="background:' + colorDe(w.vel) + '"></span>' +
          "<b>" + kmh(w.vel) + " km/h</b> del " + deDonde(w.dir) + ' · <span class="gv-rel gv-' + claseRel + '">' + rel + "</span></span>" +
          (w.temp !== null && w.temp !== undefined
            ? '<span class="gv-linea">' + Math.round(w.temp) + " °C" + (w.lluvia !== null && w.lluvia !== undefined ? " · lluvia " + Math.round(w.lluvia) + " %" : "") + "</span>"
            : "") +
          '<span class="gv-rachas">' + (w.rachas ? "rachas de " + kmh(w.rachas) + " km/h · " : "") + "pasas a las " + FORMATO_HORA.format(new Date(paso)) + "</span>";
      }
      return { ll: L.latLng(p[3], p[4]), html: html };
    }

    vientoEnMapa(r.mapa, r.linea.getBounds().pad(0.35), {
      dias: plan.dias || 3,
      tiempo: !!plan.tiempo,
      deslizadores: [document.getElementById("viento-hora")],
      etiquetas: [document.getElementById("viento-hora-texto")],
      horasDeMargen: plan.duracionHoras ? Math.ceil(plan.duracionHoras()) : Math.ceil(total / vel / 3600),
      alCargar: plan.alCargar,
      alFallar: function (e) {
        resumen.textContent = "No se ha podido cargar la previsión del viento. Prueba a recargar la página dentro de un rato.";
        panel.classList.add("sin-datos");
        if (plan.alFallar) plan.alFallar(e);
      },
      alVer: function (si) {
        verLineas = si;
        if (si) lineas.addTo(r.mapa);
        else r.mapa.removeLayer(lineas);
      },
      globoRuta: function (ll, conViento) {
        return globoDeRuta(ll, conViento);
      },
      alCambiar: function (iSalida, viento, horas) {
        // segundos desde la salida hasta cada punto del perfil, si los da el plan
        var segundos = plan.tiempoDePaso ? plan.tiempoDePaso(iSalida, viento, horas) : null;
        ultimo = { iSalida: iSalida, segundos: segundos, horas: horas, viento: viento };
        // el viento de cada tramo, a la hora a la que pasarías por él
        function vientoEn(p, metros, i) {
          var s = segundos ? segundos[i] : metros / vel;
          var h = Math.min(horas.length - 1, iSalida + Math.floor(s / 3600 + 0.5));
          return viento(p[3], p[4], h);
        }
        lineas.clearLayers();
        var metros = { cara: 0, lateral: 0, favor: 0 };
        var actual = null, tramos = [];
        var largoCara = { desde: 0, hasta: 0 }, rachaCara = null;
        var sumaVel = 0;
        for (var i = 1; i < perfil.length; i++) {
          var a = perfil[i - 1], b = perfil[i];
          var largo = b[0] - a[0];
          if (largo <= 0) continue;
          var w = vientoEn(b, (a[0] + b[0]) / 2, i);
          var clase = actual ? actual.clase : "lateral";
          if (a[3] !== b[3] || a[4] !== b[4]) {
            var dif = diferencia(rumbo([a[3], a[4]], [b[3], b[4]]), w.dir);
            clase = dif < LIMITE_CARA ? "cara" : dif > LIMITE_FAVOR ? "favor" : "lateral";
          }
          metros[clase] += largo;
          sumaVel += w.vel * largo;
          if (!actual || actual.clase !== clase) {
            actual = { clase: clase, puntos: [[a[3], a[4]]] };
            tramos.push(actual);
          }
          actual.puntos.push([b[3], b[4]]);
          // el tramo seguido más largo con el viento de cara
          if (clase === "cara") {
            if (!rachaCara) rachaCara = { desde: a[0], hasta: b[0] };
            else rachaCara.hasta = b[0];
            if (rachaCara.hasta - rachaCara.desde > largoCara.hasta - largoCara.desde) largoCara = { desde: rachaCara.desde, hasta: rachaCara.hasta };
          } else {
            rachaCara = null;
          }
        }
        tramos.forEach(function (t) {
          L.polyline(t.puntos, { color: COLOR[t.clase], weight: 5, opacity: 0.95, lineJoin: "round", lineCap: "round", interactive: false }).addTo(lineas);
        });
        if (verLineas && !r.mapa.hasLayer(lineas)) lineas.addTo(r.mapa);

        var suma = metros.cara + metros.lateral + metros.favor || 1;
        var pc = { cara: Math.round((metros.cara / suma) * 100), favor: Math.round((metros.favor / suma) * 100) };
        pc.lateral = 100 - pc.cara - pc.favor;
        var w0 = vientoEn(perfil[0], 0, 0);
        var media = sumaVel / suma;
        var texto =
          "En la salida, viento del <b>" + deDonde(w0.dir) + "</b> a <b>" + kmh(w0.vel) + " km/h</b>" +
          (w0.rachas ? " (rachas de " + kmh(w0.rachas) + ")" : "") + ". " +
          "Lo llevarías <b>de cara el " + pc.cara + " %</b> de la ruta, lateral el " + pc.lateral + " % y <b>a favor el " + pc.favor + " %</b>.";
        if (media < 8) texto += " Es flojo: apenas se va a notar.";
        else if (largoCara.hasta - largoCara.desde >= 3000)
          texto += " El tramo más largo de cara va del km " + (largoCara.desde / 1000).toFixed(1).replace(".", ",") + " al " + (largoCara.hasta / 1000).toFixed(1).replace(".", ",") + ".";
        resumen.innerHTML = texto;
        barra.innerHTML = ["cara", "lateral", "favor"]
          .map(function (c) { return pc[c] > 0 ? '<i class="v-' + c + '" style="width:' + pc[c] + '%"></i>' : ""; })
          .join("");
        if (plan.alActualizar) plan.alActualizar(iSalida, viento, horas, segundos);
      },
    });
  }

  // ------------------------------------------------------- mapa de rutas
  function montarExplorar(r) {
    if (!r.mapa || !r.limites || !r.limites.isValid()) return;
    vientoEnMapa(r.mapa, r.limites.pad(0.08), { saltarRutas: true });
  }

  // ------------------------------------------------------------ arranque
  // una vez por mapa: el planificador monta uno nuevo con cada GPX
  function arrancar(r) {
    if (!r || !r.mapa || r.mapa._garajeViento) return;
    r.mapa._garajeViento = true;
    if (r.tipo === "ruta") montarRuta(r);
    else if (r.tipo === "explorar") montarExplorar(r);
  }
  // utilidades que comparte el planificador
  window.GarajeViento = { rumbo: rumbo, diferencia: diferencia, deDonde: deDonde, colorDe: colorDe, LIMITE_CARA: LIMITE_CARA, LIMITE_FAVOR: LIMITE_FAVOR };
  if (window.GarajeMapa) arrancar(window.GarajeMapa);
  document.addEventListener("garaje:mapa", function (e) { arrancar(e.detail); });
})();
