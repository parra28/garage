// El Garaje - el viento en los mapas.
//
// Previsión por horas de Open-Meteo (gratuita, sin cuenta) para los próximos
// tres días. Se pide una sola vez al abrir la página, para unos pocos puntos,
// y se guarda media hora en la sesión del navegador.
//
//   - Ficha de ruta: la línea se pinta según cómo te pilla el viento en cada
//     tramo (de cara, lateral o a favor), a la hora a la que pasarías por él
//     saliendo a la hora elegida y a tu media en esa ruta. Encima, flechas con
//     la dirección y la fuerza en varios puntos de la ruta.
//   - Mapa de rutas: una malla de flechas sobre la zona de todas las rutas.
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

  // ------------------------------------------------------------ utilidades
  function rad(g) { return (g * Math.PI) / 180; }

  /** Rumbo en grados (0 = norte, 90 = este) de a hacia b. */
  function rumbo(a, b) {
    var f1 = rad(a[0]), f2 = rad(b[0]), dl = rad(b[1] - a[1]);
    var y = Math.sin(dl) * Math.cos(f2);
    var x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  /** Diferencia entre dos ángulos, de 0 a 180. */
  function diferencia(a, b) {
    var d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  }

  var NOMBRES = ["norte", "nordeste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];
  function deDonde(grados) { return NOMBRES[Math.round(grados / 45) % 8]; }

  function kmh(n) { return Math.round(n); }

  var FORMATO_DIA = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", timeZone: ZONA });
  var FORMATO_HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });
  var FORMATO_FECHA = new Intl.DateTimeFormat("es-ES", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONA });
  function mismoDia(a, b) { return FORMATO_FECHA.format(a) === FORMATO_FECHA.format(b); }
  function etiquetaHora(ms) {
    var d = new Date(ms), hoy = new Date(), manana = new Date(Date.now() + 864e5);
    var dia = mismoDia(d, hoy) ? "hoy" : mismoDia(d, manana) ? "mañana" : FORMATO_DIA.format(d).replace(".", "");
    return dia + ", " + FORMATO_HORA.format(d);
  }

  /** Flecha que apunta hacia donde va el viento, con su velocidad. */
  function iconoFlecha(desde, velocidad, clase, ancla) {
    var hacia = (desde + 180) % 360;
    return L.divIcon({
      className: "",
      iconSize: [30, 30],
      iconAnchor: ancla || [15, 15],
      html:
        '<div class="flecha-viento ' + (clase || "") + '" title="Viento del ' + deDonde(desde) + ", " + kmh(velocidad) + ' km/h">' +
        '<svg viewBox="0 0 24 24" style="transform:rotate(' + hacia.toFixed(0) + 'deg)" aria-hidden="true">' +
        '<path d="M12 2.5 18 11h-4v10.5h-4V11H6z"/></svg>' +
        "<b>" + kmh(velocidad) + "</b></div>",
    });
  }

  // --------------------------------------------------------- la previsión
  /**
   * Pide la previsión de varios puntos a la vez. Devuelve, para cada punto,
   * { horas: [ms...], vel: [...], dir: [...], rachas: [...] }.
   */
  function prevision(puntos, listo) {
    var lat = puntos.map(function (p) { return p[0].toFixed(3); }).join(",");
    var lon = puntos.map(function (p) { return p[1].toFixed(3); }).join(",");
    var clave = "garaje-viento:" + lat + ":" + lon;
    try {
      var guardado = JSON.parse(sessionStorage.getItem(clave) || "null");
      if (guardado && Date.now() - guardado.cuando < MEDIA_HORA) return listo(null, guardado.datos);
    } catch (e) {}

    var url =
      API + "?latitude=" + lat + "&longitude=" + lon +
      "&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
      "&wind_speed_unit=kmh&timeformat=unixtime&forecast_days=3&timezone=" + encodeURIComponent(ZONA);
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        // con un punto la respuesta es un objeto; con varios, una lista
        var lista = Array.isArray(json) ? json : [json];
        var datos = lista.map(function (p) {
          var h = p.hourly || {};
          return {
            horas: (h.time || []).map(function (t) { return t * 1000; }),
            vel: h.wind_speed_10m || [],
            dir: h.wind_direction_10m || [],
            rachas: h.wind_gusts_10m || [],
          };
        });
        if (!datos.length || !datos[0].horas.length) throw new Error("respuesta vacía");
        try { sessionStorage.setItem(clave, JSON.stringify({ cuando: Date.now(), datos: datos })); } catch (e) {}
        listo(null, datos);
      })
      .catch(function (e) { listo(e); });
  }

  /** Índice de la primera hora que aún no ha pasado. */
  function horaActual(horas) {
    var ahora = Date.now() - 30 * 60 * 1000;
    for (var i = 0; i < horas.length; i++) if (horas[i] >= ahora) return i;
    return 0;
  }

  /** El selector de hora: un deslizador por horas con su etiqueta. */
  function deslizador(input, salida, horas, maximo, alCambiar) {
    var inicio = horaActual(horas);
    input.min = inicio;
    input.max = Math.max(inicio, maximo);
    input.step = 1;
    input.value = inicio;
    function pintar() {
      var i = parseInt(input.value, 10);
      salida.textContent = i === inicio ? "ahora (" + FORMATO_HORA.format(new Date(horas[i])) + ")" : etiquetaHora(horas[i]);
      alCambiar(i);
    }
    input.addEventListener("input", pintar);
    pintar();
  }

  // ------------------------------------------------------- ficha de ruta
  function montarRuta(m) {
    var panel = document.getElementById("viento");
    var perfil = m.perfil || [];
    if (!panel || perfil.length < 2) return;
    var resumen = document.getElementById("viento-resumen");
    var input = document.getElementById("viento-hora");
    var salida = document.getElementById("viento-hora-texto");
    var barra = document.getElementById("viento-barra");
    var casilla = document.getElementById("viento-en-mapa");
    var total = perfil[perfil.length - 1][0] || 1;
    var vel = m.velocidad > 0 ? m.velocidad : 5; // m/s
    panel.hidden = false;

    // puntos donde se pide el viento: uno cada ~10 km, entre 3 y 12
    var n = Math.max(3, Math.min(12, Math.round(total / 10000) + 1));
    var muestras = [];
    for (var k = 0; k < n; k++) {
      var objetivo = (total * k) / (n - 1);
      var mejor = perfil[0];
      for (var i = 0; i < perfil.length; i++) if (Math.abs(perfil[i][0] - objetivo) < Math.abs(mejor[0] - objetivo)) mejor = perfil[i];
      muestras.push(mejor);
    }

    var css = getComputedStyle(document.documentElement);
    var COLOR = {
      cara: css.getPropertyValue("--viento-cara").trim() || "#b3261e",
      lateral: css.getPropertyValue("--viento-lateral").trim() || "#8f8a80",
      favor: css.getPropertyValue("--viento-favor").trim() || "#2f6f4f",
    };
    var capa = L.layerGroup();
    var visible = !casilla || casilla.checked;

    prevision(
      muestras.map(function (p) { return [p[3], p[4]]; }),
      function (error, datos) {
        if (error) {
          resumen.textContent = "No se ha podido cargar la previsión del viento. Prueba a recargar la página dentro de un rato.";
          panel.classList.add("sin-datos");
          return;
        }
        var horas = datos[0].horas;
        var duracionH = Math.ceil(total / vel / 3600);
        deslizador(input, salida, horas, horas.length - 1 - duracionH, function (iSalida) { pintar(iSalida); });

        function vientoEn(metros, iSalida) {
          var j = Math.round((metros / total) * (n - 1));
          var h = Math.min(horas.length - 1, iSalida + Math.floor(metros / vel / 3600 + 0.5));
          var p = datos[Math.min(j, datos.length - 1)];
          return { vel: p.vel[h], dir: p.dir[h], rachas: p.rachas[h], hora: h };
        }

        function pintar(iSalida) {
          capa.clearLayers();
          var metros = { cara: 0, lateral: 0, favor: 0 };
          var tramos = [];
          var actual = null;
          var largoCara = { desde: 0, hasta: 0 }, rachaCara = null;
          var sumaVel = 0;
          for (var i = 1; i < perfil.length; i++) {
            var a = perfil[i - 1], b = perfil[i];
            var largo = b[0] - a[0];
            if (largo <= 0) continue;
            var w = vientoEn((a[0] + b[0]) / 2, iSalida);
            var clase = "lateral";
            if (a[3] !== b[3] || a[4] !== b[4]) {
              var dif = diferencia(rumbo([a[3], a[4]], [b[3], b[4]]), w.dir);
              clase = dif < LIMITE_CARA ? "cara" : dif > LIMITE_FAVOR ? "favor" : "lateral";
            } else if (actual) {
              clase = actual.clase;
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
            L.polyline(t.puntos, { color: COLOR[t.clase], weight: 5, opacity: 0.95, lineJoin: "round", lineCap: "round", interactive: false }).addTo(capa);
          });
          muestras.forEach(function (p) {
            var w = vientoEn(p[0], iSalida);
            // a un lado del trazado, para no tapar la linea ni las marcas de km
            L.marker([p[3], p[4]], { icon: iconoFlecha(w.dir, w.vel, "", [-4, 22]), interactive: false, keyboard: false, zIndexOffset: 400 }).addTo(capa);
          });
          if (visible && m.mapa && !m.mapa.hasLayer(capa)) capa.addTo(m.mapa);

          // el resumen
          var suma = metros.cara + metros.lateral + metros.favor || 1;
          var pc = {
            cara: Math.round((metros.cara / suma) * 100),
            favor: Math.round((metros.favor / suma) * 100),
          };
          pc.lateral = 100 - pc.cara - pc.favor;
          var w0 = vientoEn(0, iSalida);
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
        }
      }
    );

    if (casilla) {
      casilla.addEventListener("change", function () {
        visible = casilla.checked;
        if (!m.mapa) return;
        if (visible) capa.addTo(m.mapa);
        else m.mapa.removeLayer(capa);
      });
    }
  }

  // ------------------------------------------------------- mapa de rutas
  function montarExplorar(m) {
    if (!m.mapa || !m.limites || !m.limites.isValid()) return;
    var b = m.limites.pad(0.08);
    // unas 48 flechas, repartidas segun la forma de la zona para que queden
    // a distancias parecidas en horizontal y en vertical
    var ancho = (b.getEast() - b.getWest()) * Math.cos((b.getCenter().lat * Math.PI) / 180);
    var alto = b.getNorth() - b.getSouth();
    var columnas = Math.max(3, Math.round(Math.sqrt(48 * (ancho / alto))));
    var filas = Math.max(3, Math.round(48 / columnas));
    var puntos = [];
    for (var f = 0; f < filas; f++) {
      for (var c = 0; c < columnas; c++) {
        puntos.push([
          b.getSouth() + ((f + 0.5) / filas) * (b.getNorth() - b.getSouth()),
          b.getWest() + ((c + 0.5) / columnas) * (b.getEast() - b.getWest()),
        ]);
      }
    }
    var capa = L.layerGroup().addTo(m.mapa);

    var control = L.control({ position: "bottomright" });
    control.onAdd = function () {
      // plegable: en el movil el mapa es pequeño y empieza cerrado
      var div = L.DomUtil.create("details", "control-viento");
      if (!window.matchMedia || !window.matchMedia("(max-width: 620px)").matches) div.open = true;
      div.innerHTML =
        '<summary class="control-viento-cab"><span>Viento</span><output id="viento-mapa-hora">cargando…</output></summary>' +
        '<input type="range" id="viento-mapa-rango" aria-label="Hora de la previsión del viento">' +
        '<label class="control-viento-ver"><input type="checkbox" id="viento-mapa-ver" checked> Ver en el mapa</label>';
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    };
    control.addTo(m.mapa);
    m.mapa.attributionControl.addAttribution('Viento: <a href="https://open-meteo.com/">Open-Meteo</a>');

    var rango = document.getElementById("viento-mapa-rango");
    var hora = document.getElementById("viento-mapa-hora");
    var ver = document.getElementById("viento-mapa-ver");
    ver.addEventListener("change", function () {
      if (ver.checked) capa.addTo(m.mapa);
      else m.mapa.removeLayer(capa);
    });

    prevision(puntos, function (error, datos) {
      if (error) {
        hora.textContent = "sin datos";
        rango.disabled = true;
        return;
      }
      deslizador(rango, hora, datos[0].horas, datos[0].horas.length - 1, function (i) {
        capa.clearLayers();
        datos.forEach(function (p, k) {
          if (p.vel[i] === undefined || p.vel[i] === null) return;
          L.marker(puntos[k], { icon: iconoFlecha(p.dir[i], p.vel[i]), interactive: false, keyboard: false }).addTo(capa);
        });
      });
    });
  }

  // ------------------------------------------------------------ arranque
  var hecho = false;
  function arrancar(m) {
    if (hecho || !m) return;
    hecho = true;
    if (m.tipo === "ruta") montarRuta(m);
    else if (m.tipo === "explorar") montarExplorar(m);
  }
  if (window.GarajeMapa) arrancar(window.GarajeMapa);
  else document.addEventListener("garaje:mapa", function (e) { arrancar(e.detail); });
})();
