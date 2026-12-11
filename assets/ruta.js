// El Garaje - mapa y perfil de una ruta, sincronizados.
//
// En la ficha de ruta se monta solo con los datos de #datos-ruta. El
// planificador lo monta con GarajeRuta.iniciar(datos) cada vez que se carga un
// GPX, después de pintar el mismo HTML que la ficha.
(function () {
  function iniciar(d) {
  var perfil = d.perfil || []; // [distancia_m, altitud_m, pendiente_%, lat, lon]

  var mapa = null;
  var linea = null;
  var cursor = null;
  var cursorVisible = false;

  // ------------------------------------------------------------------ mapa
  function montarMapa() {
    var divMapa = document.getElementById("mapa");
    if (!divMapa || typeof L === "undefined") return;

    var capas = {
      "CyclOSM": L.tileLayer("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png", {
        maxZoom: 18, subdomains: "abc",
        attribution: '<a href="https://www.cyclosm.org/">CyclOSM</a> | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }),
      "OpenStreetMap": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }),
      "Topográfico": L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxZoom: 17, subdomains: "abc",
        attribution: 'Mapa: <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA) | Datos: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }),
      "IGN topográfico": L.tileLayer(
        "https://www.ign.es/wmts/mapa-raster?layer=MTN&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image/jpeg&TileMatrix={z}&TileCol={x}&TileRow={y}",
        { maxZoom: 18, attribution: '&copy; <a href="https://www.ign.es/">IGN</a> de España' }
      ),
      "Satélite (PNOA)": L.tileLayer(
        "https://www.ign.es/wmts/pnoa-ma?layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image/jpeg&TileMatrix={z}&TileCol={x}&TileRow={y}",
        { maxZoom: 19, attribution: 'Ortofoto PNOA &copy; <a href="https://www.ign.es/">IGN</a> de España' }
      ),
    };

    mapa = L.map(divMapa, { layers: [capas["CyclOSM"]], scrollWheelZoom: false, zoomSnap: 0.25 });
    mapa.on("click", function () { mapa.scrollWheelZoom.enable(); });
    mapa.on("mouseout", function () { mapa.scrollWheelZoom.disable(); });

    var estilos = getComputedStyle(document.documentElement);
    var papel = estilos.getPropertyValue("--panel").trim() || "#f8f8f6";
    var tinta = estilos.getPropertyValue("--tinta").trim() || "#0c0c0c";

    var puntos = d.trazado || [];
    L.polyline(puntos, { color: papel, weight: 7, opacity: 0.85, lineJoin: "round" }).addTo(mapa);
    linea = L.polyline(puntos, { color: tinta, weight: 3, lineJoin: "round" }).addTo(mapa);
    function encuadrar() {
      // el planificador puede haber quitado este mapa para montar otro
      if (!document.body.contains(divMapa)) return;
      mapa.invalidateSize({ animate: false });
      mapa.fitBounds(linea.getBounds(), { padding: [20, 20] });
    }
    encuadrar();
    // por si las fuentes o las imagenes cambian la altura despues de cargar
    window.addEventListener("load", encuadrar);
    window.addEventListener("resize", encuadrar);

    function icono(clase, html, tam) {
      return L.divIcon({
        className: "",
        html: '<div class="' + clase + '">' + (html || "") + "</div>",
        iconSize: tam || [12, 12],
        iconAnchor: [(tam ? tam[0] : 12) / 2, (tam ? tam[1] : 12) / 2],
      });
    }

    if (d.inicio) L.marker([d.inicio.lat, d.inicio.lon], { icon: icono("marca-mapa marca-inicio"), zIndexOffset: 500 }).addTo(mapa).bindTooltip("Salida");
    if (d.fin) L.marker([d.fin.lat, d.fin.lon], { icon: icono("marca-mapa marca-fin"), zIndexOffset: 500 }).addTo(mapa).bindTooltip("Llegada");

    var totalKm = (d.distancia || 0) / 1000;
    var pasoKm = totalKm > 80 ? 20 : totalKm > 40 ? 10 : totalKm > 15 ? 5 : 2;
    var capaKm = L.layerGroup();
    for (var k = pasoKm; k < totalKm; k += pasoKm) {
      var p = puntoEnKm(k * 1000);
      if (p) L.marker([p[3], p[4]], { icon: icono("km-mapa", k, [24, 16]), interactive: false, keyboard: false }).addTo(capaKm);
    }
    capaKm.addTo(mapa);

    var capaPuntos = null;
    if (d.puntos && d.puntos.length) {
      capaPuntos = L.layerGroup();
      d.puntos.forEach(function (pt) {
        var pequeno = /es-recordatorio/.test(pt.clase || "");
        var marca = icono(
          "punto-mapa" + (pt.aviso ? " es-aviso" : "") + (pt.clase ? " " + pt.clase : ""),
          '<svg viewBox="0 0 24 24" width="' + (pequeno ? 11 : 14) + '" height="' + (pequeno ? 11 : 14) + '">' + pt.icono + "</svg>",
          pequeno ? [20, 20] : [24, 24]
        );
        var marcador = L.marker([pt.lat, pt.lon], { icon: marca, zIndexOffset: pequeno ? 650 : 700 })
          .addTo(capaPuntos)
          .bindTooltip("<b>" + pt.etiqueta + "</b>" + (pt.texto ? " · " + pt.texto : "") + "<br>km " + String(pt.km).replace(".", ","));
        // en el planificador, tocar un punto propio lo abre para editarlo
        if (pt.id && d.plan && d.plan.alTocarPunto) {
          marcador.on("click", function (ev) {
            L.DomEvent.stopPropagation(ev);
            d.plan.alTocarPunto(pt.id);
          });
        }
      });
      capaPuntos.addTo(mapa);
    }

    var superpuestas = { "Marcas kilométricas": capaKm };
    if (capaPuntos) superpuestas["Paradas"] = capaPuntos;
    L.control.layers(capas, superpuestas, { position: "topright" }).addTo(mapa);
    L.control.scale({ imperial: false, position: "bottomleft" }).addTo(mapa);

    cursor = L.marker([0, 0], { icon: icono("cursor-mapa", "", [14, 14]), zIndexOffset: 900, interactive: false });

    // el mapa queda a mano para viento.js
    window.GarajeMapa = { tipo: "ruta", mapa: mapa, linea: linea, perfil: perfil, velocidad: d.velocidad || 0, plan: d.plan || null };
    document.dispatchEvent(new CustomEvent("garaje:mapa", { detail: window.GarajeMapa }));

    linea.on("mouseover mousemove", function (ev) {
      var mejor = 0, mejorD = Infinity;
      for (var i = 0; i < perfil.length; i++) {
        var dist = Math.abs(perfil[i][3] - ev.latlng.lat) + Math.abs(perfil[i][4] - ev.latlng.lng);
        if (dist < mejorD) { mejorD = dist; mejor = i; }
      }
      mostrar(perfil[mejor][0]);
    });
    linea.on("mouseout", ocultar);

    // En el planificador, tocar la ruta añade un punto. Una línea invisible y
    // ancha encima de la de verdad, para que el dedo no tenga que acertar en
    // tres píxeles.
    if (d.plan && d.plan.alTocarRuta) {
      var tactil = L.polyline(puntos, { color: "#000", opacity: 0, weight: 24, lineJoin: "round", className: "ruta-tactil" }).addTo(mapa);
      var masCerca = function (ll) {
        var mejor = 0, mejorD = Infinity;
        for (var i = 0; i < perfil.length; i++) {
          var dist = Math.abs(perfil[i][3] - ll.lat) + Math.abs(perfil[i][4] - ll.lng);
          if (dist < mejorD) { mejorD = dist; mejor = i; }
        }
        return perfil[mejor];
      };
      tactil.on("mouseover mousemove", function (ev) { mostrar(masCerca(ev.latlng)[0]); });
      tactil.on("mouseout", ocultar);
      tactil.on("click", function (ev) {
        L.DomEvent.stopPropagation(ev);
        d.plan.alTocarRuta(masCerca(ev.latlng)[0]);
      });
    }
  }

  function puntoEnKm(metros) {
    if (perfil.length === 0) return null;
    var lo = 0, hi = perfil.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (perfil[mid][0] < metros) lo = mid + 1;
      else hi = mid;
    }
    return perfil[lo];
  }

  // --------------------------------------------------------------- paradas
  // pulsar una parada la centra en el mapa y la marca en el perfil
  function irAParada(metros) {
    var p = puntoEnKm(metros);
    if (!p) return;
    var divMapa = document.getElementById("mapa");
    if (mapa && divMapa) {
      var r = divMapa.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) divMapa.scrollIntoView({ behavior: "smooth", block: "center" });
      mapa.setView([p[3], p[4]], Math.max(mapa.getZoom(), 14));
    }
    if (document.getElementById("perfil")) {
      mostrar(metros);
    } else if (mapa && cursor) {
      if (!cursorVisible) { cursor.addTo(mapa); cursorVisible = true; }
      cursor.setLatLng([p[3], p[4]]);
    }
  }
  Array.prototype.forEach.call(document.querySelectorAll(".parada[data-metros], .salida-punto[data-metros]"), function (b) {
    b.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".parada.activa"), function (x) { x.classList.remove("activa"); });
      b.classList.add("activa");
      irAParada(parseFloat(b.dataset.metros));
    });
  });

  // ------------------------------------------- barra del GPX en el movil
  // aparece cuando el boton grande de descarga ya no se ve
  var botonGpx = document.getElementById("descarga-gpx");
  var barraGpx = document.getElementById("barra-gpx");
  if (botonGpx && barraGpx && "IntersectionObserver" in window) {
    new IntersectionObserver(function (e) {
      var fuera = !e[0].isIntersecting && e[0].boundingClientRect.top < 0;
      barraGpx.classList.toggle("visible", fuera);
      barraGpx.setAttribute("aria-hidden", fuera ? "false" : "true");
      var enlace = barraGpx.querySelector("a");
      if (enlace) enlace.tabIndex = fuera ? 0 : -1;
    }).observe(botonGpx);
  }

  // ---------------------------------------------------------------- perfil
  var svg = document.getElementById("perfil");
  if (!svg) { montarMapa(); return; }

  var caja = svg.closest(".perfil-caja");
  var cruz = document.getElementById("perfil-cruz");
  var punto = document.getElementById("perfil-punto");
  var globo = document.getElementById("perfil-globo");

  var W = parseFloat(svg.dataset.w);
  var H = parseFloat(svg.dataset.h);
  var dTotal = parseFloat(svg.dataset.dtotal);
  var base = parseFloat(svg.dataset.base);
  var techo = parseFloat(svg.dataset.alto);

  function X(m) { return (m / dTotal) * W; }
  function Y(e) { return H - ((e - base) / (techo - base)) * H; }

  function formatea(n, dec) {
    return Number(n).toLocaleString("es-ES", { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 });
  }

  function mostrar(metros) {
    if (!svg) return;
    var p = puntoEnKm(metros);
    if (!p) return;
    var x = X(p[0]), y = Y(p[1]);

    cruz.setAttribute("x1", x);
    cruz.setAttribute("x2", x);
    cruz.removeAttribute("hidden");
    punto.setAttribute("cx", x);
    punto.setAttribute("cy", y);
    punto.removeAttribute("hidden");

    var rs = svg.getBoundingClientRect();
    var rc = caja.getBoundingClientRect();
    globo.innerHTML =
      "km " + formatea(p[0] / 1000, 1) + "  ·  " + formatea(p[1]) + " m  ·  " +
      (p[2] > 0 ? "+" : "") + formatea(p[2], 1) + "%";
    // el planificador añade la hora de paso y el viento en ese punto
    if (d.plan && d.plan.globo) {
      var extra = d.plan.globo(p[0]);
      if (extra) globo.innerHTML += "<br>" + extra;
    }
    globo.style.top = rs.top - rc.top + (y / H) * rs.height + "px";
    globo.hidden = false;
    // que el globo no se salga por los bordes al principio o al final
    var mitad = globo.offsetWidth / 2 + 4;
    var izq = rs.left - rc.left + (x / W) * rs.width;
    globo.style.left = Math.max(mitad, Math.min(rc.width - mitad, izq)) + "px";

    if (mapa && cursor) {
      if (!cursorVisible) { cursor.addTo(mapa); cursorVisible = true; }
      cursor.setLatLng([p[3], p[4]]);
    }
  }

  function ocultar() {
    if (!svg) return;
    cruz.setAttribute("hidden", "");
    punto.setAttribute("hidden", "");
    globo.hidden = true;
    if (mapa && cursorVisible) { mapa.removeLayer(cursor); cursorVisible = false; }
  }

  function metrosDesdeX(clientX) {
    var rect = svg.getBoundingClientRect();
    var t = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(1, t)) * dTotal;
  }

  svg.addEventListener("mousemove", function (ev) { mostrar(metrosDesdeX(ev.clientX)); });
  svg.addEventListener("mouseleave", ocultar);
  svg.addEventListener("touchstart", function (ev) { if (ev.touches[0]) mostrar(metrosDesdeX(ev.touches[0].clientX)); }, { passive: true });
  svg.addEventListener("touchmove", function (ev) { if (ev.touches[0]) mostrar(metrosDesdeX(ev.touches[0].clientX)); }, { passive: true });
  svg.addEventListener("touchend", ocultar);
  // en el planificador, tocar el perfil también añade un punto ahí
  if (d.plan && d.plan.alTocarPerfil) {
    svg.addEventListener("click", function (ev) { d.plan.alTocarPerfil(metrosDesdeX(ev.clientX)); });
    svg.style.cursor = "pointer";
  }

  svg.setAttribute("tabindex", "0");
  var pos = 0;
  svg.addEventListener("keydown", function (ev) {
    var paso = dTotal / 100;
    if (ev.key === "ArrowRight") pos = Math.min(dTotal, pos + paso);
    else if (ev.key === "ArrowLeft") pos = Math.max(0, pos - paso);
    else if (ev.key === "Home") pos = 0;
    else if (ev.key === "End") pos = dTotal;
    else return;
    ev.preventDefault();
    mostrar(pos);
  });
  svg.addEventListener("blur", ocultar);

  // --------------------------------------------------------------- subidas
  // Una subida se pulsa en la lista o en la franja bajo el perfil: las dos se
  // marcan a la vez, el tramo se pinta en el perfil y en el mapa, y el mapa
  // se encuadra en ella. Pulsarla otra vez la quita y vuelve a la ruta entera.
  var marcoSubida = document.getElementById("perfil-subida");
  var capaSubida = null;
  var claveActiva = null;
  var mandos = Array.prototype.slice.call(document.querySelectorAll(".subida[data-inicio], .subida-tramo[data-inicio]"));
  function clave(el) { return el.dataset.inicio + "-" + el.dataset.fin; }

  function marcar(k) {
    mandos.forEach(function (el) {
      var si = k !== null && clave(el) === k;
      el.classList.toggle("activa", si);
      el.setAttribute("aria-pressed", si ? "true" : "false");
    });
  }

  function quitarSubida() {
    if (marcoSubida) marcoSubida.setAttribute("hidden", "");
    if (mapa && capaSubida) { mapa.removeLayer(capaSubida); capaSubida = null; }
    claveActiva = null;
    marcar(null);
  }

  function verSubida(el) {
    var k = clave(el);
    if (claveActiva === k) {
      quitarSubida();
      if (mapa && linea) mapa.fitBounds(linea.getBounds(), { padding: [20, 20] });
      return;
    }
    quitarSubida();
    claveActiva = k;
    marcar(k);
    var ini = parseFloat(el.dataset.inicio);
    var fin = parseFloat(el.dataset.fin);

    if (marcoSubida) {
      marcoSubida.setAttribute("x", X(ini));
      marcoSubida.setAttribute("width", Math.max(2, X(fin) - X(ini)));
      marcoSubida.removeAttribute("hidden");
    }

    if (!mapa) return;
    var tramo = [];
    var a = puntoEnKm(ini), b = puntoEnKm(fin);
    if (a) tramo.push([a[3], a[4]]);
    for (var i = 0; i < perfil.length; i++) {
      if (perfil[i][0] > ini && perfil[i][0] < fin) tramo.push([perfil[i][3], perfil[i][4]]);
    }
    if (b) tramo.push([b[3], b[4]]);
    if (tramo.length < 2) return;
    var estilos = getComputedStyle(document.documentElement);
    var chispa = estilos.getPropertyValue("--chispa").trim() || "#a8460f";
    var papel = estilos.getPropertyValue("--panel").trim() || "#fdfcf8";
    capaSubida = L.layerGroup([
      L.polyline(tramo, { color: papel, weight: 10, opacity: 0.9, lineJoin: "round", interactive: false }),
      L.polyline(tramo, { color: chispa, weight: 6, lineJoin: "round", lineCap: "round", interactive: false }),
    ]).addTo(mapa);

    var divMapa = document.getElementById("mapa");
    var r = divMapa.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) divMapa.scrollIntoView({ behavior: "smooth", block: "start" });
    mapa.fitBounds(L.latLngBounds(tramo), { padding: [40, 40], maxZoom: 15 });
  }

  mandos.forEach(function (el) {
    el.setAttribute("aria-pressed", "false");
    el.addEventListener("click", function () { verSubida(el); });
  });

  // Los numeros de la franja se escalonan en filas solo cuando de verdad no
  // caben uno al lado del otro: depende del ancho de la pantalla, asi que se
  // recolocan al cargar y al cambiar de tamaño.
  var franja = document.querySelector(".hero-subidas");
  function colocarFranja() {
    if (!franja || !franja.clientWidth) return;
    var tramos = franja.querySelectorAll(".subida-tramo");
    var ultimo = [-Infinity, -Infinity, -Infinity];
    var usadas = 1;
    for (var i = 0; i < tramos.length; i++) {
      var t = tramos[i];
      var centro = t.offsetLeft + t.offsetWidth / 2;
      var fila = -1;
      for (var f = 0; f < ultimo.length; f++) if (centro - ultimo[f] >= 26) { fila = f; break; }
      if (fila < 0) fila = ultimo.indexOf(Math.min.apply(null, ultimo));
      ultimo[fila] = centro;
      if (fila + 1 > usadas) usadas = fila + 1;
      t.classList.remove("fila-0", "fila-1", "fila-2");
      t.classList.add("fila-" + fila);
    }
    franja.classList.remove("filas-1", "filas-2", "filas-3");
    franja.classList.add("filas-" + usadas);
  }
  colocarFranja();
  window.addEventListener("resize", colocarFranja);

  montarMapa();
  }

  window.GarajeRuta = { iniciar: iniciar };
  var nodo = document.getElementById("datos-ruta");
  if (nodo) iniciar(JSON.parse(nodo.textContent));
})();
