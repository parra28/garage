#!/usr/bin/env node
// El Garaje - generador del sitio.
//
//   node src/build.mjs            -> genera dist/ para https://parra28.github.io/garage/
//   node src/build.mjs --local    -> genera dist/ para abrirlo en local (base "/")
//   BASE=/otra/ node src/build.mjs -> cualquier otra base
//
// Lee cada .gpx de rutas/ junto a su .md del mismo nombre, calcula las
// metricas y escribe el sitio completo en dist/.

import { readdir, readFile, writeFile, mkdir, cp, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import { parseGpx, analizar, gpxLigero, crearLocalizador, recortarExtremos } from "./lib/gpx.mjs";
import { resolverPuntos, puntosDelGpx } from "./lib/puntos.mjs";
import { parseFicha, markdown, slugify, esc } from "./lib/content.mjs";
import {
  paginaIndice,
  paginaRuta,
  paginaGimnasio,
  paginaRutina,
  pagina404,
  paginaPlanificar,
} from "./lib/render.mjs";
import { paginaPortada } from "./lib/portada.mjs";
import { primerFotograma } from "./lib/gif.mjs";
import { cargarRutinas } from "./lib/gimnasio.mjs";
import { TIPOS_BICI, ALIAS_BICI, km, entero } from "./lib/formato.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const DIR_RUTAS = path.join(RAIZ, "rutas");
const DIR_GIMNASIO = path.join(RAIZ, "gimnasio");
const DIR_SALIDA = path.join(RAIZ, "dist");
const BASE = process.argv.includes("--local") ? "/" : process.env.BASE || "/garage/";

const avisos = [];
const errores = [];

function aviso(msg) {
  avisos.push(msg);
  console.warn(`  ! ${msg}`);
}

const EXT_FOTO = [".jpg", ".jpeg", ".png", ".webp", ".avif"];
const PESO_AVISO = 1_500_000; // 1,5 MB por foto

/**
 * Busca las fotos de una ruta en rutas/<nombre-base>/.
 * El orden es alfabetico, asi que conviene numerarlas: 01-..., 02-...
 * Si el nombre lleva " - ", lo que va detras se usa como pie de foto.
 */
async function cargarFotos(nombreBase) {
  const carpeta = path.join(DIR_RUTAS, nombreBase);
  if (!existsSync(carpeta)) return [];
  const entradas = (await readdir(carpeta))
    .filter((f) => EXT_FOTO.includes(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, "es", { numeric: true }));

  const fotos = [];
  for (const archivo of entradas) {
    const info = await stat(path.join(carpeta, archivo));
    if (info.size > PESO_AVISO) {
      aviso(
        `${nombreBase}/${archivo} pesa ${pesoLegible(info.size)}: reducela antes de publicarla ` +
          `(1600 px de ancho basta de sobra para la web)`
      );
    }
    const sinExt = archivo.slice(0, -path.extname(archivo).length);
    const guion = sinExt.indexOf(" - ");
    // la copia de 640 px para el movil (src/reducir-fotos.mjs), si existe
    const pequena = path.join(carpeta, "640", `${sinExt}.webp`);
    const rutaPrevia = path.join(carpeta, "640", `${sinExt}.previa.webp`);
    const previa = existsSync(rutaPrevia)
      ? `data:image/webp;base64,${(await readFile(rutaPrevia)).toString("base64")}`
      : "";
    if (!existsSync(pequena)) {
      aviso(`${nombreBase}/${archivo} no tiene copia pequena: ejecuta node src/reducir-fotos.mjs`);
    }
    fotos.push({
      archivo,
      origen: path.join(carpeta, archivo),
      pie: guion > -1 ? sinExt.slice(guion + 3).trim() : "",
      peso: info.size,
      pequena: existsSync(pequena) ? { archivo: `${sinExt}.webp`, origen: pequena } : null,
      previa,
    });
  }
  return fotos;
}

function pesoLegible(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ------------------------------------------------------------------ recopilar

async function cargarRutas() {
  if (!existsSync(DIR_RUTAS)) {
    throw new Error(`no existe la carpeta ${DIR_RUTAS}`);
  }
  const ficheros = (await readdir(DIR_RUTAS))
    .filter((f) => f.toLowerCase().endsWith(".gpx"))
    .sort();

  if (ficheros.length === 0) {
    aviso("no hay ningun .gpx en rutas/: el sitio se generara vacio");
  }

  const rutas = [];
  for (const fichero of ficheros) {
    const nombreBase = fichero.replace(/\.gpx$/i, "");
    const rutaGpx = path.join(DIR_RUTAS, fichero);
    try {
      const xml = await readFile(rutaGpx, "utf8");
      const { nombreGpx, points, waypoints } = parseGpx(xml);

      const rutaMd = path.join(DIR_RUTAS, `${nombreBase}.md`);
      let meta = {};
      let cuerpo = "";
      if (existsSync(rutaMd)) {
        const ficha = parseFicha(await readFile(rutaMd, "utf8"));
        meta = ficha.meta;
        cuerpo = ficha.cuerpo;
      } else {
        aviso(`${fichero} no tiene ficha ${nombreBase}.md: se usan solo los datos del GPX`);
      }

      let bici = String(meta.bici || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      if (ALIAS_BICI[bici]) bici = ALIAS_BICI[bici];
      if (bici && !TIPOS_BICI[bici]) {
        aviso(`${nombreBase}: tipo de bici desconocido "${bici}" (validos: ${Object.keys(TIPOS_BICI).join(", ")})`);
      }

      const metricas = analizar(points, { bici });
      const original = await stat(rutaGpx);

      // El desnivel se puede forzar desde la ficha cuando se conoce el valor
      // bueno (el del ciclocomputador, por ejemplo).
      let desnivelDeclarado = null;
      if (meta.desnivel !== undefined && meta.desnivel !== "") {
        const v = Number(meta.desnivel);
        if (!Number.isFinite(v) || v <= 0) {
          aviso(`${nombreBase}: "desnivel: ${meta.desnivel}" no es un número de metros, se ignora`);
        } else {
          desnivelDeclarado = Math.round(v);
          const calc = metricas.desnivelPositivo;
          const dif = Math.abs(calc - desnivelDeclarado) / desnivelDeclarado;
          if (dif > 0.1) {
            aviso(
              `${nombreBase}: el desnivel declarado (${desnivelDeclarado} m) se aleja un ` +
                `${Math.round(dif * 100)}% del calculado (${calc} m); revisa cuál es el bueno`
            );
          }
        }
      }

      const nombre = String(meta.nombre || nombreGpx || nombreBase).trim();
      const slug = slugify(meta.slug || nombre || nombreBase);

      let dificultad = Number(meta.dificultad) || 0;
      if (dificultad && (dificultad < 1 || dificultad > 5)) {
        aviso(`${nombreBase}: dificultad "${meta.dificultad}" fuera de 1-5, se ignora`);
        dificultad = 0;
      }

      // Privacidad: "privacidad: 500" en la ficha quita los primeros y los
      // ultimos 500 m del trazado que se publica, para las rutas que salen
      // de casa. Las cifras (distancia, desnivel, tiempos) no cambian:
      // siguen siendo las del track completo.
      let privacidad = 0;
      if (meta.privacidad !== undefined && meta.privacidad !== "") {
        const v = Number(meta.privacidad);
        if (!Number.isFinite(v) || v < 0) {
          aviso(`${nombreBase}: "privacidad: ${meta.privacidad}" no es un número de metros, se ignora`);
        } else {
          privacidad = Math.round(v);
        }
      }

      let publicos = points;
      if (privacidad) {
        publicos = recortarExtremos(points, privacidad);
        if (publicos === points) {
          aviso(`${nombreBase}: la ruta es demasiado corta para recortarle ${privacidad} m por cada punta`);
          privacidad = 0;
        } else {
          const recortadas = analizar(publicos, { bici });
          metricas.trazado = recortadas.trazado;
          metricas.inicio = recortadas.inicio;
          metricas.fin = recortadas.fin;
          metricas.bbox = recortadas.bbox;
          // el perfil conserva distancias y altitudes reales, pero las
          // coordenadas de las puntas se pegan al nuevo inicio y final
          const r5 = (x) => Math.round(x * 1e5) / 1e5;
          const ini = publicos[0];
          const fin = publicos[publicos.length - 1];
          const total = metricas.distancia;
          metricas.perfil = metricas.perfil.map(([d, e, g, la, lo]) => {
            if (d < privacidad) return [d, e, g, r5(ini.lat), r5(ini.lon)];
            if (d > total - privacidad) return [d, e, g, r5(fin.lat), r5(fin.lon)];
            return [d, e, g, la, lo];
          });
        }
      }

      const ligero = gpxLigero(publicos, nombre);
      const fotos = await cargarFotos(nombreBase);

      // puntos de interes: los de la ficha, mas los waypoints del propio GPX
      const localizador = crearLocalizador(points);
      const puntos = resolverPuntos(meta.puntos, localizador, (m) =>
        aviso(`${nombreBase}: ${m}`)
      ).concat(puntosDelGpx(waypoints, localizador));
      puntos.sort((a, b) => a.metros - b.metros);

      rutas.push({
        ...metricas,
        desnivelPositivo: desnivelDeclarado !== null ? desnivelDeclarado : metricas.desnivelPositivo,
        desnivelCalculado: metricas.desnivelPositivo,
        desnivelDeclarado: desnivelDeclarado !== null,
        numPuntos: ligero.puntos,
        puntosOriginales: metricas.numPuntos,
        slug,
        nombre,
        ficheroGpx: fichero,
        zona: meta.zona || "",
        provincia: meta.provincia || "",
        bici: TIPOS_BICI[bici] ? bici : "",
        dificultad,
        tags: Array.isArray(meta.tags) ? meta.tags : meta.tags ? [meta.tags] : [],
        parking: meta.parking || "",
        epoca: meta.epoca || "",
        superficie: meta.superficie || "",
        agua: meta.agua || "",
        fecha: meta.fecha || "",
        videos: []
          .concat(meta.videos || [], meta.video || [])
          .map((x) => String(x).trim())
          .filter(Boolean),
        avisos: meta.avisos || "",
        tipoRecorrido: meta.recorrido || metricas.tipoRecorrido,
        descripcionHtml: markdown(cuerpo),
        waypoints,
        puntos,
        fotos,
        pesoGpx: pesoLegible(Buffer.byteLength(ligero.xml)),
        pesoOriginal: pesoLegible(original.size),
        gpxLigero: ligero.xml,
      });
      console.log(
        `  + ${nombre}  ${km(metricas.distancia)} km / ${entero(metricas.desnivelPositivo)} m D+  ` +
          `${desnivelDeclarado !== null ? `[declarado ${entero(desnivelDeclarado)} m] ` : ""}` +
          `(GPX ${pesoLegible(original.size)} -> ${pesoLegible(Buffer.byteLength(ligero.xml))}, ` +
          `${entero(metricas.numPuntos)} -> ${entero(ligero.puntos)} puntos)  -> /ruta/${slug}/`
      );
    } catch (e) {
      errores.push(`${fichero}: ${e.message}`);
      console.error(`  x ${fichero}: ${e.message}`);
    }
  }

  // slugs repetidos
  const vistos = new Map();
  for (const r of rutas) {
    if (vistos.has(r.slug)) {
      const n = vistos.get(r.slug) + 1;
      vistos.set(r.slug, n);
      aviso(`slug repetido "${r.slug}": se renombra a "${r.slug}-${n}"`);
      r.slug = `${r.slug}-${n}`;
    } else {
      vistos.set(r.slug, 1);
    }
  }

  // orden por defecto: fecha descendente, luego nombre
  rutas.sort((a, b) => {
    if (a.fecha && b.fecha && a.fecha !== b.fecha) return a.fecha < b.fecha ? 1 : -1;
    if (a.fecha && !b.fecha) return -1;
    if (!a.fecha && b.fecha) return 1;
    return a.nombre.localeCompare(b.nombre, "es");
  });
  rutas.forEach((r, i) => (r.orden = i));

  return rutas;
}

// -------------------------------------------------------------------- escribir

async function escribir(ruta, contenido) {
  await mkdir(path.dirname(ruta), { recursive: true });
  await writeFile(ruta, contenido);
}

/**
 * Huella del contenido de assets/. Se cuelga de las URL como ?v=... para que
 * al publicar un cambio nadie se quede con el CSS viejo en la cache mientras
 * recibe el HTML nuevo, que es justo lo que deja la pagina rota.
 */
async function versionAssets() {
  const dir = path.join(RAIZ, "assets");
  const huella = createHash("sha256");
  // recursivo: assets/kit tiene subcarpetas
  const ficheros = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath || e.path, e.name))
    .sort();
  for (const f of ficheros) {
    huella.update(path.relative(dir, f));
    huella.update(await readFile(f));
  }
  // los modulos que tambien usa el navegador (el planificador)
  for (const f of LIB_NAVEGADOR) {
    huella.update(f);
    huella.update(await readFile(path.join(RAIZ, "src", "lib", f)));
  }
  return huella.digest("hex").slice(0, 8);
}

/**
 * Modulos de src/lib que el planificador usa en el navegador: el mismo codigo
 * que analiza las rutas al generar la web. No dependen de nada de Node.
 */
const LIB_NAVEGADOR = ["gpx.mjs", "puntos.mjs", "render.mjs", "content.mjs", "formato.mjs", "video.mjs"];

/**
 * Lo que hay cerca de una ruta en OpenStreetMap (datos/osm/<slug>.json, de
 * src/osm-rutas.mjs), o null si aún no se ha descargado.
 */
async function leerOsm(slug) {
  try {
    const d = JSON.parse(await readFile(path.join(RAIZ, "datos", "osm", slug + ".json"), "utf8"));
    return d && Array.isArray(d.elementos) ? { fecha: d.fecha, radio: d.radio, elementos: d.elementos } : null;
  } catch (e) {
    return null;
  }
}

/** Copia esos modulos a dist/assets/lib, con ?v= en sus import para la cache. */
async function copiarLibNavegador(ver) {
  const destino = path.join(DIR_SALIDA, "assets", "lib");
  await mkdir(destino, { recursive: true });
  for (const f of LIB_NAVEGADOR) {
    const codigo = await readFile(path.join(RAIZ, "src", "lib", f), "utf8");
    await writeFile(
      path.join(destino, f),
      codigo.replace(/(from\s+"\.\/[\w-]+\.mjs)"/g, `$1?v=${ver}"`)
    );
  }
}

async function generar() {
  console.log(`\nEl Garaje - generando el sitio (base "${BASE}")\n`);

  const rutas = await cargarRutas();
  const ver = await versionAssets();

  await rm(DIR_SALIDA, { recursive: true, force: true });
  await mkdir(DIR_SALIDA, { recursive: true });

  const zonas = [...new Set(rutas.map((r) => r.zona).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "es")
  );

  // indice
  const rutinas = await cargarRutinas(DIR_GIMNASIO, aviso);
  for (const r of rutinas) {
    console.log(
      `  + ${r.nombre}  ${r.ejercicios} ejercicios / ${r.series} series / ${r.duracion} min  ` +
        `(${r.gifs.length} animaciones)  -> /gimnasio/${r.slug}/`
    );
  }

  // portada de cada seccion (la del sitio, despues de las rutinas: usa sus fotogramas quietos)
  await escribir(
    path.join(DIR_SALIDA, "rutas", "index.html"),
    paginaIndice({ base: BASE, rutas, zonas, ver })
  );
  await escribir(
    path.join(DIR_SALIDA, "gimnasio", "index.html"),
    paginaGimnasio({ base: BASE, rutinas, ver })
  );

  // una pagina por rutina, con sus animaciones al lado
  for (const r of rutinas) {
    await escribir(
      path.join(DIR_SALIDA, "gimnasio", r.slug, "index.html"),
      paginaRutina({ base: BASE, r, otras: rutinas.filter((o) => o.slug !== r.slug), ver })
    );
    for (const g of r.gifs) {
      await mkdir(path.join(DIR_SALIDA, "gimnasio", r.slug, "videos"), { recursive: true });
      await cp(g.origen, path.join(DIR_SALIDA, "gimnasio", r.slug, "videos", g.archivo));
    }
    // la animacion de la portada va quieta: su primer fotograma
    if (r.gifs.length) {
      const g = r.gifs[0];
      const quieto = primerFotograma(await readFile(g.origen));
      if (quieto) {
        r.gifQuieto = g.archivo.replace(/\.gif$/i, ".quieto.gif");
        await writeFile(path.join(DIR_SALIDA, "gimnasio", r.slug, "videos", r.gifQuieto), quieto);
      } else {
        aviso(`${r.carpeta}: no se ha podido sacar el primer fotograma de ${g.archivo}`);
      }
    }
  }

  // portada del sitio
  await escribir(path.join(DIR_SALIDA, "index.html"), paginaPortada({ base: BASE, rutas, rutinas, ver }));

  // una pagina por ruta
  for (const r of rutas) {
    const otras = rutas
      .filter((o) => o.slug !== r.slug)
      .sort((a, b) => {
        // las mas cercanas primero (distancia entre puntos de salida)
        const d = (x) => Math.hypot(x.inicio.lat - r.inicio.lat, x.inicio.lon - r.inicio.lon);
        return d(a) - d(b);
      })
      .slice(0, 3);
    await escribir(
      path.join(DIR_SALIDA, "ruta", r.slug, "index.html"),
      paginaRuta({ base: BASE, r, otras, ver })
    );
    await escribir(path.join(DIR_SALIDA, "gpx", `${r.slug}.gpx`), r.gpxLigero);
    // los datos ya analizados, para que el planificador use los mismos
    // numeros que la ficha (el GPX de descarga va aligerado y recortado)
    await escribir(
      path.join(DIR_SALIDA, "planificar", "rutas", `${r.slug}.json`),
      JSON.stringify({
        nombre: r.nombre,
        bici: r.bici,
        distancia: r.distancia,
        desnivelPositivo: r.desnivelPositivo,
        desnivelNegativo: r.desnivelNegativo,
        altitudMaxima: r.altitudMaxima,
        altitudMinima: r.altitudMinima,
        conAltitud: r.conAltitud,
        tipoRecorrido: r.tipoRecorrido,
        inicio: r.inicio,
        fin: r.fin,
        perfil: r.perfil,
        trazado: r.trazado,
        subidas: r.subidas,
        puntos: (r.puntos || []).map((pt) => ({
          tipo: pt.tipo, etiqueta: pt.etiqueta, texto: pt.texto, aviso: pt.aviso,
          km: pt.km, metros: pt.metros, lat: pt.lat, lon: pt.lon,
        })),
        // fuentes, tiendas... de OpenStreetMap, si src/osm-rutas.mjs las ha bajado
        osm: await leerOsm(r.slug),
      })
    );
    for (const foto of r.fotos) {
      await mkdir(path.join(DIR_SALIDA, "fotos", r.slug, "640"), { recursive: true });
      await cp(foto.origen, path.join(DIR_SALIDA, "fotos", r.slug, foto.archivo));
      if (foto.pequena) await cp(foto.pequena.origen, path.join(DIR_SALIDA, "fotos", r.slug, "640", foto.pequena.archivo));
    }
  }

  // assets
  await cp(path.join(RAIZ, "assets"), path.join(DIR_SALIDA, "assets"), { recursive: true });
  await copiarLibNavegador(ver);

  // 404
  await escribir(path.join(DIR_SALIDA, "404.html"), pagina404({ base: BASE, ver }));
  await escribir(path.join(DIR_SALIDA, "planificar", "index.html"), paginaPlanificar({ base: BASE, rutas, ver }));

  // sitemap y robots
  const host = "https://parra28.github.io";
  const urls = [
    `${host}${BASE}`,
    `${host}${BASE}rutas/`,
    ...rutas.map((r) => `${host}${BASE}ruta/${r.slug}/`),
    `${host}${BASE}planificar/`,
    `${host}${BASE}gimnasio/`,
    ...rutinas.map((r) => `${host}${BASE}gimnasio/${r.slug}/`),
  ];
  // manifiesto: para que el acceso directo del móvil tenga icono y nombre
  await escribir(
    path.join(DIR_SALIDA, "manifest.webmanifest"),
    JSON.stringify(
      {
        name: "El Garaje",
        short_name: "El Garaje",
        description: "Las rutas y el gimnasio en el mismo sitio.",
        lang: "es",
        start_url: BASE,
        scope: BASE,
        display: "standalone",
        background_color: "#f5f3ec",
        theme_color: "#f5f3ec",
        icons: [
          { src: `${BASE}assets/icono-192.png`, sizes: "192x192", type: "image/png" },
          { src: `${BASE}assets/icono-512.png`, sizes: "512x512", type: "image/png" },
          { src: `${BASE}assets/icono-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      null,
      2
    )
  );

  await escribir(
    path.join(DIR_SALIDA, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((u) => `  <url><loc>${u}</loc></url>`)
      .join("\n")}\n</urlset>\n`
  );
  await escribir(
    path.join(DIR_SALIDA, "robots.txt"),
    `User-agent: *\nAllow: /\nSitemap: ${host}${BASE}sitemap.xml\n`
  );

  // resumen
  const totalFotos = rutas.reduce((a, r) => a + r.fotos.length, 0);
  const totalPuntos = rutas.reduce((a, r) => a + r.puntos.length, 0);
  console.log(
    `\n  ${rutas.length} ruta(s), ${zonas.length} zona(s)` +
      (totalFotos ? `, ${totalFotos} foto(s)` : "") +
      (totalPuntos ? `, ${totalPuntos} punto(s) de interés` : "")
  );
  if (avisos.length) console.log(`  ${avisos.length} aviso(s)`);
  if (errores.length) {
    console.error(`\n  ${errores.length} ruta(s) no se han podido procesar:`);
    for (const e of errores) console.error(`    - ${e}`);
    process.exitCode = 1;
  }
  console.log(`\n  listo -> dist/  (assets v${ver})\n`);
}

generar().catch((e) => {
  console.error(`\nError: ${e.message}\n`);
  process.exit(1);
});
