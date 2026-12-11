// El Garaje - el modelo de ritmo del planificador.
//
// Convierte una ruta (el perfil de analizar(): [metros, altitud, pendiente %,
// lat, lon] cada ~170 m) en un horario de paso: cuántos segundos después de
// salir se llega a cada punto.
//
// Con FTP, en cada tramo resuelve la ecuación de potencia del ciclismo:
//
//   P · η = (Crr · m · g · cos θ + m · g · sin θ) · v + ½ · ρ · CdA · va · |va| · v
//
// donde P es la potencia, m el peso total, θ la pendiente, v la velocidad
// sobre el suelo y va la del aire (v más el viento de cara previsto a la hora
// a la que se pasa por ahí). En las bajadas, donde la ecuación daría
// velocidades de vértigo, se pone un tope por tipo de bici.
//
// La potencia no es la misma en todas partes: en las bajadas de más del 5 %
// no se pedalea, y la potencia del resto sube lo justo para que la media en
// movimiento (contando esos ceros, como la de un potenciómetro) sea el % del
// FTP elegido. Comprobado con las rutas de la web que traen potencia: con su
// potencia media real y valores típicos de rodadura y aire, el tiempo en
// movimiento sale con un error medio del 1,8 % (de 0 a 5 % según la ruta).
//
// Sin FTP, usa la misma fórmula que la web para el tiempo estimado: una media
// en llano que baja al subir y sube al bajar, sin viento.
//
// El horario se calcula de la salida a la llegada, tramo a tramo: cuando se
// llega a un tramo ya se sabe a qué hora es, así que el viento que se usa es
// el de esa hora, sin tener que ir y volver.
//
// Es un módulo sin nada de la página: se puede probar en Node.

/**
 * Valores típicos de la física del ciclismo para cada tipo de bici:
 * rodadura (Crr), superficie frontal por coeficiente aerodinámico (CdA, m²)
 * y velocidad máxima razonable en bajada. Son aproximaciones, no medidas de
 * una bici concreta.
 */
export const BICIS = {
  carretera: { crr: 0.005, cda: 0.32, vmaxKmh: 60, llanoKmh: 26 },
  gravel: { crr: 0.009, cda: 0.38, vmaxKmh: 45, llanoKmh: 22 },
  btt: { crr: 0.015, cda: 0.45, vmaxKmh: 32, llanoKmh: 16 },
};

const G = 9.81;
const RENDIMIENTO = 0.97; // pérdidas de la transmisión
const ANDANDO = 4 / 3.6; // si la pendiente no se puede subir montado, se sube a pie
const BAJADA_SIN_PEDALEAR = -5; // % de pendiente a partir del cual se deja de pedalear

/** Densidad del aire según la altitud (kg/m³). */
function densidad(altitud) {
  return 1.225 * Math.exp(-(altitud || 0) / 8500);
}

/**
 * Velocidad sobre el suelo (m/s) con potencia constante.
 *   pendiente: tanto por uno (0,05 = 5 %); cara: viento de cara en m/s
 *   (negativo si es a favor).
 */
export function velocidadConPotencia({ vatios, peso, pendiente, cara = 0, altitud = 0, bici }) {
  const b = BICIS[bici] || BICIS.gravel;
  const theta = Math.atan(pendiente);
  const resistencia = b.crr * peso * G * Math.cos(theta) + peso * G * Math.sin(theta);
  const k = 0.5 * densidad(altitud) * b.cda;
  const util = vatios * RENDIMIENTO;
  const necesita = (v) => resistencia * v + k * (v + cara) * Math.abs(v + cara) * v;
  const vmax = b.vmaxKmh / 3.6;
  if (necesita(vmax) <= util) return vmax; // bajada: el tope
  if (necesita(ANDANDO) >= util) return ANDANDO; // demasiado empinado para la potencia (o sin pedalear en un falso llano)
  let lo = ANDANDO, hi = vmax;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (necesita(mid) > util) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Velocidad (m/s) con una media en llano: la fórmula de siempre de la web. */
export function velocidadConMedia({ llanoKmh, pendientePct }) {
  let kmh;
  if (pendientePct > 0) kmh = llanoKmh / (1 + pendientePct * 0.17);
  else kmh = Math.min(llanoKmh * 1.65, llanoKmh * (1 + -pendientePct * 0.085));
  return Math.max(4, kmh) / 3.6;
}

function rad(g) { return (g * Math.PI) / 180; }
function rumbo(a, b) {
  const f1 = rad(a[0]), f2 = rad(b[0]), dl = rad(b[1] - a[1]);
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * El horario de paso.
 *   perfil: el de analizar()
 *   ajustes: { modo: "ftp" | "media", ftp, peso, intensidad, bici, llanoKmh }
 *   paradas: [{ metros, minutos }]
 *   viento (opcional): función (lat, lon, indiceHora) -> { vel km/h, dir grados }
 *   horaSalida (opcional): ms de la salida; horas: [ms] de la previsión
 * Devuelve { segundos: [s por punto del perfil, con paradas], movimiento,
 * parado, total, cara: [m/s de viento de cara por punto] }.
 */
export function horario({ perfil, ajustes, paradas = [], viento = null, horaSalida = 0, horas = null }) {
  const conFtp = ajustes.modo === "ftp" && ajustes.ftp > 0 && ajustes.peso > 0;
  const vatios = conFtp ? ajustes.ftp * (ajustes.intensidad || 0.7) : 0;
  const bici = BICIS[ajustes.bici] ? ajustes.bici : "gravel";
  const llano = ajustes.llanoKmh > 0 ? ajustes.llanoKmh : BICIS[bici].llanoKmh;
  const pendientes = [...paradas].filter((p) => p.minutos > 0).sort((a, b) => a.metros - b.metros);

  /** Una pasada de la salida a la llegada, pedaleando con 'pedal' vatios. */
  function pasada(pedal) {
    const segundos = [0];
    const caraEn = [0];
    let t = 0, parado = 0, pedaleando = 0, rumboPrevio = null, k = 0;
    // paradas en la misma salida
    while (k < pendientes.length && pendientes[k].metros <= 0) { parado += pendientes[k].minutos * 60; k++; }
    t = parado;
    segundos[0] = t;

    for (let i = 1; i < perfil.length; i++) {
      const a = perfil[i - 1], b = perfil[i];
      const largo = b[0] - a[0];
      if (largo <= 0) { segundos.push(t); caraEn.push(caraEn[i - 1] || 0); continue; }
      const pendientePct = ((a[2] || 0) + (b[2] || 0)) / 2;

      let cara = 0;
      if (viento && horas && horas.length) {
        const mismo = a[3] === b[3] && a[4] === b[4];
        const r = mismo ? rumboPrevio : rumbo([a[3], a[4]], [b[3], b[4]]);
        if (r !== null) {
          rumboPrevio = r;
          const h = Math.max(0, Math.min(horas.length - 1, Math.round((horaSalida + t * 1000 - horas[0]) / 3600000)));
          const w = viento((a[3] + b[3]) / 2, (a[4] + b[4]) / 2, h);
          // componente del viento que viene de frente: el viento viene DE w.dir
          cara = (w.vel / 3.6) * Math.cos(rad(w.dir - r));
        }
      }
      caraEn.push(cara);

      let v;
      if (conFtp) {
        const libre = pendientePct <= BAJADA_SIN_PEDALEAR;
        v = velocidadConPotencia({ vatios: libre ? 0 : pedal, peso: ajustes.peso, pendiente: pendientePct / 100, cara, altitud: (a[1] + b[1]) / 2, bici });
        if (!libre) pedaleando += largo / v;
      } else {
        v = velocidadConMedia({ llanoKmh: llano, pendientePct });
      }
      t += largo / v;
      // paradas dentro de este tramo
      while (k < pendientes.length && pendientes[k].metros <= b[0]) {
        t += pendientes[k].minutos * 60;
        parado += pendientes[k].minutos * 60;
        k++;
      }
      segundos.push(t);
    }
    // paradas más allá del final (km mal puesto): cuentan al llegar
    while (k < pendientes.length) { t += pendientes[k].minutos * 60; parado += pendientes[k].minutos * 60; k++; }
    return { segundos, cara: caraEn, total: t, parado, movimiento: t - parado, pedaleando };
  }

  // la potencia al pedalear sube hasta que la media en movimiento, con los
  // ceros de las bajadas, sea la elegida
  let pedal = vatios;
  let res = pasada(pedal);
  for (let it = 0; conFtp && it < 6 && res.pedaleando > 0; it++) {
    pedal = (vatios * res.movimiento) / res.pedaleando;
    res = pasada(pedal);
  }
  return { segundos: res.segundos, movimiento: res.movimiento, parado: res.parado, total: res.total, cara: res.cara, conFtp, vatios, vatiosPedaleando: pedal, llano };
}
