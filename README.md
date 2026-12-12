# El Garaje

Las rutas y el gimnasio en el mismo sitio. Web estática, sin servidor, sin base
de datos y sin dependencias, publicada en **https://parra28.github.io/garage/**

| Sección | Qué hay | Dónde se edita |
|---|---|---|
| **Rutas** | Rutas en bici con mapa, perfil de altimetría, puntos de interés y descarga del GPX | `rutas/` |
| **Gimnasio** | Rutinas de fuerza para ciclista con series, cargas, descansos y la animación de cada ejercicio | `gimnasio/` |

---

# Rutas

## Añadir una ruta

Tres pasos. No hay que tocar nada del código.

### 1. Copia el GPX

Deja el archivo en la carpeta `rutas/`. El nombre del archivo da igual, pero
conviene que sea descriptivo y sin acentos ni espacios:

```
rutas/navacerrada-por-la-barranca.gpx
```

### 2. Crea la ficha

Un archivo `.md` **con el mismo nombre** que el GPX:

```
rutas/navacerrada-por-la-barranca.md
```

Con este contenido:

```markdown
---
nombre: Puerto de Navacerrada por La Barranca
zona: Sierra de Guadarrama
provincia: Madrid
bici: gravel
dificultad: 4
fecha: 2026-05-12
parking: Aparcamiento de La Barranca, junto al área recreativa
epoca: De abril a noviembre
superficie: 60% asfalto, 40% pista
agua: Fuente en el km 8 y bar en Navacerrada
tags: [puerto, circular]
avisos: "El último kilómetro tiene gravilla suelta en las curvas."
---

## Cómo es

Aquí escribes lo que quieras contar de la ruta: por dónde va, qué tramos
son duros, dónde parar. Admite títulos con `##`, listas con guion,
**negrita**, *cursiva* y [enlaces](https://ejemplo.com).

- La subida empieza de verdad en el km 6.
- Ojo al paso canadiense del km 14.
```

### 3. Marca los puntos de interés (opcional)

Dentro de la ficha `.md`, en los metadatos:

```yaml
puntos:
  - 0 | parking | Aparcamiento junto al área recreativa
  - 14,2 | fuente | Fuente del pueblo, potable todo el año
  - 38 | desayuno | Bar de la plaza, abre a las 8
  - 52,5 | tienda | Supermercado, último avituallamiento
  - 68 | peligro | Bajada con gravilla suelta en las curvas
  - 79 | mirador | Se ve toda la sierra
```

**Formato: `dónde | tipo | lo que quieras contar`**

- **Dónde**: el kilómetro de la ruta (`14,2` o `14.2`). El programa calcula
  solo las coordenadas exactas sobre el trazado. También puedes dar
  coordenadas directamente, pero **con punto decimal**: `38.0258,-6.2197`.
  Esa distinción importa: `14,2` es el kilómetro 14,2, y `38.0258,-6.2197`
  son coordenadas.
- **Tipo**, uno de estos:

  | Tipo | Para qué | También se acepta |
  |---|---|---|
  | `parking` | Dónde dejar el coche | `aparcamiento`, `salida` |
  | `fuente` | Agua potable | `agua` |
  | `desayuno` | Bar, café, avituallamiento | `bar`, `cafe`, `cafeteria` |
| `comida` | Parada a comer | `restaurante`, `almuerzo`, `comer` |
  | `tienda` | Supermercado, panadería | `super`, `supermercado` |
  | `taller` | Taller de bicis | `mecanico`, `bici` |
  | `mirador` | Vistas, cima | `vistas`, `cima` |
  | `peligro` | Tramo delicado | `cuidado`, `ojo` |
  | `cruce` | Desvío fácil de fallar | `desvio` |
  | `foto` | Sitio bonito para parar | |
  | `otro` | Cualquier otra cosa | |

- **El texto** es libre y puede llevar comas.

Los puntos salen en tres sitios a la vez: como marcadores en el mapa (se
pueden ocultar desde el selector de capas), como marcas sobre el perfil de
altimetría, y como lista ordenada por kilómetro en la ficha.

Si el GPX ya trae waypoints, se añaden también sin que hagas nada.

### 4. Añade fotos (opcional)

Crea una carpeta **con el mismo nombre** que el GPX y mete dentro las imágenes:

```
rutas/navacerrada-por-la-barranca/
  01 - Salida desde el aparcamiento.jpg
  02 - El falso llano del km 9.jpg
  03.jpg
```

- Se ordenan por nombre de archivo: numéralas con `01`, `02`, `03`.
- Lo que escribas **después de " - "** se usa como pie de foto. Si no pones
  guion, la foto sale sin pie.
- Formatos: `.jpg`, `.png`, `.webp`, `.avif`.
- La primera foto es la que sale en la tarjeta de la portada y la que se ve
  al compartir el enlace por WhatsApp o Telegram.
- **Redúcelas antes de subirlas**: 1600 px de ancho sobra para la web. El build
  avisa de cualquier foto que pase de 1,5 MB. No se redimensionan solas, así
  que una foto de 5 MB se publica tal cual y la ficha tarda en cargar.

Si una ruta no tiene carpeta de fotos, la tarjeta muestra la silueta del
trazado, como hasta ahora.

### 5. Añade un vídeo (opcional)

En los metadatos, con la URL de Instagram o de YouTube:

```yaml
video: https://www.instagram.com/reel/DIt3B5xI-kx/
```

Si hay más de uno, en lista:

```yaml
videos:
  - https://www.instagram.com/reel/C87DW5joSDZ/
  - https://www.instagram.com/reel/C9DYuoFo56w/
```

Funciona con reels y publicaciones de Instagram y con vídeos y shorts de
YouTube. El vídeo sale centrado, y **no se carga hasta que el visitante
pulsa el botón**: así la página no pide nada a Instagram ni a YouTube solo
por abrirla, y carga más rápido. Debajo queda siempre un enlace para abrirlo
en la plataforma.

Los vídeos de YouTube arrancan solos y en silencio al pulsar. Los de
Instagram no: su incrustado no admite ningún parámetro de reproducción
automática, así que hay que darle al play dentro del propio recuadro.

### 6. Sube los cambios

```bash
git add rutas/ && git commit -m "Añadir ruta: Navacerrada por La Barranca" && git push
```

GitHub Actions regenera y publica la web sola, en un par de minutos.

---

## Qué se calcula solo y qué escribes tú

**Lo calcula el programa leyendo el GPX** — no lo escribas en la ficha:

distancia · desnivel positivo y negativo · altitud máxima y mínima ·
pendiente media y máxima · tipo de recorrido (circular, lineal o ida y
vuelta) · perfil de altimetría · trazado del mapa · miniatura · tiempo en
movimiento y tiempo total si el GPX lleva marcas de tiempo, y si no, un
tiempo estimado · las subidas de la ruta.

**Subidas.** Cuentan los tramos que ganan al menos 40 m, miden al menos
500 m y van al 3 % de media o más. Un descanso o una bajada corta no parte
una subida en dos mientras no se pierda más de un 10 % de lo subido (entre
10 y 40 m). Las puntas llanas se recortan. Se numeran en orden de ruta y
salen en dos sitios con el mismo número:

- en una franja bajo el perfil de altimetría, cada una en su tramo de
  kilómetros;
- en el propio perfil, que se sombrea con el mismo criterio: gris claro
  fuera de las subidas, oscuro dentro y negro en las rampas (más del 8 %
  medido sobre al menos 200 m). Así lo oscuro coincide siempre con las
  subidas numeradas. Los falsos llanos largos (menos del 3 % de media) quedan
  en claro aunque ganen altura;
- en la columna lateral, encima de las paradas, con su kilómetro, longitud,
  desnivel y pendiente media y máxima. Se ven las cinco más duras (dureza =
  desnivel por pendiente media) en orden de ruta, y el resto en un
  desplegable. La más dura va marcada.

Al pulsar una, en la lista o en el perfil, se pinta en el mapa y en el
perfil. Las rutas llanas dicen que no tienen ninguna.

La ficha muestra cinco cifras: distancia, desnivel positivo, tiempo en
movimiento, tiempo total y tipo de recorrido. El resto de datos calculados
se usan en el perfil y en los filtros.

**Lo escribes tú en el `.md`** — una máquina no puede saberlo:

| Campo | Obligatorio | Qué es |
|---|---|---|
| `nombre` | recomendado | Título de la ruta. Si falta, se usa el del GPX. |
| `zona` | recomendado | Alimenta el filtro de zonas de la portada. |
| `provincia` | no | Se muestra junto a la zona. |
| `bici` | recomendado | `carretera`, `gravel`, `btt` o `cicloturismo`. |
| `dificultad` | recomendado | Del 1 al 5. Tu criterio, no el del programa. |
| `fecha` | no | `AAAA-MM-DD`. Ordena la portada por "más recientes". |
| `desnivel` | no | Desnivel positivo real en metros, si no te fías del calculado. |
| `parking` | no | Dónde dejar el coche. |
| `epoca` | no | Mejor época del año. |
| `superficie` | no | Reparto de asfalto, pista y sendero. |
| `agua` | no | Fuentes y avituallamiento. |
| `tags` | no | Etiquetas libres; entran en el buscador. |
| `puntos` | no | Lista de puntos de interés. Ver más arriba. |
| `avisos` | no | Peligros o cosas a tener en cuenta. Sale destacado. |
| `video` | no | URL de un reel de Instagram o un vídeo de YouTube. |
| `videos` | no | Lista de URL, si hay más de un vídeo. |
| `recorrido` | no | Fuerza `circular`, `lineal` o `ida-vuelta` si la detección falla. |
| `slug` | no | Fuerza la URL de la ruta. |

Si una ruta no tiene `.md`, igual se publica: se usan solo los datos del GPX.

---

# Gimnasio

## Añadir una rutina

Una carpeta por rutina dentro de `gimnasio/`, con dos cosas dentro:

```
gimnasio/fuerza-max-inferior/
  rutina.md            metadatos + la rutina escrita en markdown
  videos/
    fedb-sentadilla-barra.gif
    fedb-peso-muerto-rumano.gif
```

El nombre de la carpeta es la URL: `/gimnasio/fuerza-max-inferior/`.

### Los metadatos

Van arriba del `rutina.md`, entre `---` y `---`:

```markdown
---
nombre: Tren inferior — Fuerza máxima
dia: Viernes
orden: 1
duracion: 60
objetivo: Fuerza máxima
grupo: Tren inferior
series: 24
intensidad: 82–85 % 1RM
fase: Bloque de invierno · 23 nov – 20 dic
material: [barra, prensa, mancuernas, rodillo]
resumen: Sentadilla, peso muerto rumano y trabajo unilateral por encima del 80 %.
---
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `nombre` | recomendado | Título de la rutina. Si falta, se usa el de la carpeta. |
| `dia` | no | Día de la semana. Sale como etiqueta de color. |
| `orden` | no | Posición en el listado. Sin él va al final. |
| `duracion` | recomendado | Minutos. Sale en las cifras de cabecera. |
| `objetivo` | no | `Fuerza máxima`, `Retener`… Sale como etiqueta. |
| `grupo` | no | `Tren inferior`, `Cuerpo completo`… Etiqueta. |
| `series` | recomendado | Series totales de la sesión. |
| `intensidad` | no | `82–85 % 1RM`, `RPE 7`… Texto libre. |
| `fase` | no | En qué parte de la temporada entra. |
| `material` | no | Lista entre corchetes. Una etiqueta por elemento. |
| `resumen` | recomendado | Una o dos frases. Sale en la tarjeta y en el `og:description`. |
| `ejercicios` | no | Se cuenta solo; ponlo solo si quieres que el build compruebe el número. |
| `slug` | no | Fuerza la URL. |

### El cuerpo

Markdown normal: títulos, párrafos, listas, **tablas**, citas con `>`, imágenes,
bloques de código con triple comilla y reglas con `---`.

**Un ejercicio es un `##` que empieza por un código tipo `A1 ·`:**

```markdown
## A1 · Sentadilla trasera con barra ⭐ *el ejercicio central del bloque*

![Sentadilla trasera con barra](videos/fedb-sentadilla-barra.gif)

*Control de profundidad — sentadilla a banco:*

![Sentadilla a banco](videos/fedb-sentadilla-barra-2.gif)

| Series | Reps | Descanso | Intensidad |
|:------:|:----:|:--------:|:----------:|
| **5** | **5** | 3 min | **82–85 % 1RM** |

Barra sobre el trapecio, pies al ancho de hombros…

> 💡 El porqué del ejercicio va en una cita. Sale en un recuadro aparte.
```

El build cuenta esos `A1`, `A2`… y es el número de ejercicios que muestra la
ficha. No hace falta escribirlo en ningún sitio.

### Las animaciones

- Van en la subcarpeta `videos/` de la rutina, y se citan como
  `![Lo que sea](videos/archivo.gif)`. La ruta relativa funciona tal cual
  porque los GIF se publican al lado de la página.
- **Si una línea en cursiva va justo antes de una imagen, se convierte en su
  pie de foto.** Así se marcan las variantes de un ejercicio.
- Varias animaciones seguidas se colocan **una al lado de otra** en pantalla
  ancha y apiladas en el móvil.
- El build avisa de los GIF que se citan y no existen, y de los que existen y
  no cita nadie.

Las de este repositorio salen de
[free-exercise-db](https://github.com/yuhonas/free-exercise-db) (dominio
público): dos fotogramas por ejercicio, 850 ms, 320 px de ancho.

---

## Trabajar en local

```bash
npm run dev
```

Funciona igual en PowerShell, cmd o bash (Node 18 o posterior). Abre
http://localhost:4178. Para generar la versión de producción:

```bash
node src/build.mjs
```

El resultado queda en `dist/`, que no se sube al repositorio: lo construye
GitHub Actions en cada push.

---

## El diseño

Tinta sobre papel, filetes de un píxel, sin esquinas redondeadas, sin sombras
y sin degradados. Todo lo que es dato va en monoespaciada, como la pantalla de
un ciclocomputador; los nombres, en grotesca pesada.

Hay **un solo elemento atrevido**: el perfil de altimetría, convertido en una
silueta maciza en bermellón que va a sangre de lado a lado. Es lo que hace
reconocible cada ruta antes de leer su nombre. El resto de la página se
mantiene callado a propósito.

La única animación de toda la web es el cambio de color de la silueta al pasar
por encima de una ruta, y está ahí porque informa de qué fila señalas, no por
adorno.

## Cómo está hecho

Sin dependencias, sin `npm install`, sin framework. Solo Node y un poco de
JavaScript en el navegador. Así añadir una ruta seguirá funcionando igual
dentro de unos años.

```
rutas/               Tus GPX y sus fichas .md      ← contenido
gimnasio/            Una carpeta por rutina         ← contenido
src/build.mjs        Lee las dos carpetas y escribe el sitio en dist/
src/lib/gpx.mjs      Parseo del GPX y cálculo de métricas
src/lib/gimnasio.mjs Lectura de las rutinas y sus animaciones
src/lib/render.mjs   Plantillas HTML
src/lib/content.mjs  Fichas .md y el markdown reducido
src/lib/puntos.mjs   Puntos de interés: tipos y colocación sobre la ruta
src/lib/video.mjs    Reconoce las URL de vídeo y cómo incrustarlas
src/serve.mjs        Servidor local para pruebas
assets/              CSS y JavaScript del navegador
.github/workflows/   Publicación automática en GitHub Pages
```

El sitio que sale tiene esta forma:

```
/                        portada con las dos secciones
/rutas/                  listado de rutas, con filtros
/ruta/<slug>/            ficha de una ruta
/gimnasio/               listado de rutinas
/gimnasio/<slug>/        ficha de una rutina, con sus GIF al lado
```

### El GPX que se descarga no es el que subes

Los archivos de Strava se graban a un punto por segundo y pesan varios megas
(pulso, cadencia, temperatura y marca de tiempo en cada punto). Eso no sirve
de nada a quien quiere seguir la ruta y hace la descarga muy pesada en el
móvil, así que el build genera una versión reducida:

- Solo coordenadas y altitud. Sin tiempos ni datos fisiológicos.
- Puntos reducidos con Ramer-Douglas-Peucker hasta un máximo de 3.000, que es
  lo que aceptan sin problemas los GPS de bici. El trazado no cambia a la vista.
- Ejemplo real: **6,1 MB → 129 KB**, de 18.272 a 1.973 puntos.

El archivo original se queda en `rutas/` y es el que se usa para calcular las
métricas, incluido el tiempo real en movimiento.

### Dos detalles del cálculo, por transparencia

1. **El desnivel se suaviza, y el filtro está calibrado.** El track se
   remuestrea cada 10 m y la altitud pasa por una media móvil de **60 m**
   antes de sumar las subidas. Sin suavizar nada, el ruido del sensor infla
   el desnivel; con una ventana grande se comen las subidas cortas reales,
   que en terreno ondulado son la mayor parte del acumulado.

   Ese valor no está puesto a ojo: se eligió comparando contra tres rutas
   con desnivel real conocido. Con la ventana de 300 m que había al
   principio, el cálculo se quedaba hasta un 21% corto.

   | Ventana | Cuenca Minera | Venta Culebrín | Ronquillo | Error medio |
   |---|---|---|---|---|
   | ±10 m | +6,5% | −0,7% | +2,0% | 3,1% |
   | **±20 m** | **+4,2%** | **−1,9%** | **−0,4%** | **2,2%** |
   | ±30 m | +1,5% | −3,3% | −3,2% | 2,7% |
   | ±40 m | −1,3% | −4,7% | −5,9% | 4,0% |

   Ninguna ventana acierta en las tres a la vez, porque lo que queda son
   diferencias de cada grabación. Se usa la de menor error medio.

   Por eso, cuando sepas el valor bueno, fíjalo en la ficha:

   ```yaml
   desnivel: 2428
   ```

   Ese número manda sobre el calculado, y el build avisa si los dos se
   separan más de un 10%.
2. **El tiempo estimado es orientativo.** Sale de una velocidad base según el
   tipo de bici, penalizada por la pendiente de cada tramo. Está calibrado con
   una sola ruta real, así que tómalo como una aproximación. Si el GPX trae
   marcas de tiempo, se muestra el tiempo real en movimiento en su lugar.

### Planificador

`/planificar/` analiza cualquier GPX en el navegador, con el mismo código que
las rutas al generar la web (`src/lib/*.mjs`, que el build copia a
`assets/lib/` con su `?v=` en los `import`). El archivo no sale del móvil: se
lee allí y, si cabe, se guarda en el almacenamiento del navegador para
recuperarlo la próxima vez (botón «Olvidar» para borrarlo).

- **Entrada:** un GPX del móvil (track o, si no lo hay, puntos de ruta
  `<rtept>`) o una de las rutas de la web. Para estas usa los datos ya
  analizados que publica el build en `planificar/rutas/<slug>.json`, así que
  sus cifras son las mismas que las de su ficha. Cada ficha tiene un botón
  «Planificar esta ruta» que la abre con `?ruta=<slug>`. El botón de elegir
  archivo no lleva `accept`: con `.gpx` el iPhone y muchos Android dejan el
  archivo en gris porque no conocen la extensión. El formato se comprueba al
  leerlo y, si es un FIT, TCX, KML o ZIP, lo dice y pide exportarlo como GPX.
- **Salida:** día y hora (hasta 7 días vista), bici, paradas (km y minutos).
- **Ritmo con FTP** (`assets/plan-modelo.mjs`): en cada tramo resuelve la
  ecuación de potencia con el peso total, la pendiente, la rodadura y el
  aire, contando el viento de cara previsto a la hora de paso; en bajada, un
  tope por bici. En las bajadas de más del 5 % no se pedalea, y la potencia
  del resto sube hasta que la media en movimiento (con esos ceros, como la de
  un potenciómetro) es el % del FTP elegido (60, 70 u 80). Rodadura y
  aerodinámica son valores típicos por tipo de bici, sin forzar.
  **Comprobación:** las 9 rutas de la web con potenciómetro. Con la potencia
  media real de cada una (entre el 56 y el 71 % de un FTP de 265 W) y el peso
  total estimado (71 kg más bici y bolsas), el tiempo en movimiento calculado
  se queda a un 1,8 % del real de media en las 7 que no son de bikepacking (el
  peor, un 4,6 %). En los dos días de bikepacking, con 7 kg de bolsas
  supuestos, −2,8 % y +8,6 %.
- **Ritmo sin FTP:** una media en llano con la fórmula del tiempo estimado de
  las rutas, sin viento.
- **Resultado:** lo mismo que una ficha (mapa, viento, perfil, subidas) más
  la llegada, el tiempo en movimiento y parado, y un horario de paso cada
  10 km (5 en rutas cortas) con la hora, la altitud y el viento.
- **Puntos del plan:** tocando la ruta en el mapa (una línea invisible y ancha
  encima de la de verdad, para el dedo) o en el perfil sale una hoja para
  añadir, en ese kilómetro, una **parada** (desayuno o comida 30 min,
  avituallamiento 10, descanso o foto 5: paran el reloj y retrasan todo lo
  que viene después), un **recordatorio** (beber, gel, barrita, sales) o un
  **aviso** (peligro, cruce, nota). Tocar un punto, en el mapa o en la lista,
  lo abre para cambiar el tipo, los minutos, el kilómetro o la nota, o
  borrarlo; añadir y borrar se pueden deshacer. Salen en el mapa, en el
  perfil (menos los recordatorios), en la lista y en el horario con su hora.
- **Comida y bebida:** «Generar plan de avituallamiento» reparte los
  recordatorios por tiempo en movimiento con el horario de paso: un gel (o
  barrita en la primera mitad, si se quiere) cada vez que se acumulan sus
  gramos a los g/h elegidos, reiniciando la cuenta en las paradas para comer,
  y beber cada N minutos; ninguno en los últimos minutos ni pegado a uno
  puesto a mano, y si cae en una bajada de más del 5 % o una subida de más
  del 8 % se mueve al tramo tranquilo más cercano. Con los bidones y el agua
  por hora comprueba dónde se acaba el agua contando las recargas del plan, y
  sugiere rellenar en la última fuente, tienda o bar marcado antes.
  **El agua según el calor es automática:** el agua por hora que se pone vale
  hasta 20 °C; por encima, en cada tramo se suma un 5 % por grado con la
  temperatura prevista a la hora de paso (tope: el doble), y los
  recordatorios de beber se acercan en los tramos calurosos. Sin previsión
  (más de 7 días o sin conexión) se usa la cifra tal cual. Si
  cambian la salida, el ritmo o las paradas, avisa de que el plan ha quedado
  anticuado.
- **Agua y comida en el camino** (`assets/cerca.js`): al cargar la ruta
  se busca solo en OpenStreetMap, con Overpass, cerca del trazado. Cada tipo
  tiene su casilla y su distancia (100, 300, 500 m o 1 km), guardadas en el
  navegador: **fuentes** (fuentes, grifos y manantiales) a 300 m, **tiendas**
  (súper, ultramarinos, panadería) y **gasolineras** a 100 m, y **bares**
  (bares, cafeterías y restaurantes) apagados, a 100 m si se encienden: en los
  pueblos son muchos y hacen la consulta más pesada. Cada tipo se guarda por
  separado (ruta, tipo y distancia), así que encender uno o cambiar su
  distancia solo pide ese, y apagarlo lo quita al momento sin pedir nada.
  **La consulta va por cajas, no con `around`:** con cientos de puntos de
  línea, el servidor tenía que medir la distancia de cada candidato y en rutas
  largas se pasaba de tiempo. Ahora la ruta se cubre con cajas de unos 4 km
  de ruta (ampliadas por la distancia de cada tipo; los tipos a la misma
  distancia van en un solo filtro), 10 por consulta (unos 40 km), que
  Overpass resuelve con su índice espacial, y la distancia exacta se calcula
  en el navegador. Van dos consultas a la vez, cada una empezando por un
  servidor distinto de los que sugiere overpass-turbo (`overpass-api.de`,
  `overpass.private.coffee`, `maps.mail.ru`), y lo de cada una se enseña según
  llega. Overpass corta cada consulta a los 15 s y aquí se espera 18: si un
  servidor tarda, está saturado o falla, la misma consulta va al siguiente, y
  el que contesta se queda para el resto; si todos se pasan de tiempo, se
  parte en dos (hasta 3 cajas) y ese tamaño se recuerda.
  **En las rutas de la web no se consulta nada:** `src/osm-rutas.mjs`
  descarga cada lunes (`.github/workflows/osm.yml`, o a mano desde Actions)
  todo lo de los cuatro tipos a menos de 1 km de cada ruta, con las mismas
  consultas, y lo guarda en `datos/osm/<slug>.json` (solo posición y
  etiquetas útiles); el build lo mete en `planificar/rutas/<slug>.json` y el
  planificador lo filtra por tipo y distancia al momento. Si una ruta no sale
  entera, se deja lo que había; si no cambia nada, no se reescribe; si cambia,
  se guarda y se vuelve a publicar la web. «Buscar otra vez» sí consulta en
  vivo, y lo más reciente de las dos cosas es lo que se ve. El script va sin
  prisa (90 s por consulta, de una en una y hasta 3 vueltas más a los tramos
  que fallen) y deja en el log de Actions cómo está cada servidor y por qué
  falló cada consulta. Al lanzarlo a mano se pueden pedir solo algunas rutas. Un tramo que no sale se avisa
  con sus km y el resto se enseña igual (sin guardarlo, para repetir la
  próxima vez). Cada sitio se coloca en la ruta con su kilómetro, lo que te
  desvías y la hora a la que pasas, y si la ruta pasa cerca más de una vez
  (ida y vuelta) salen todas las pasadas. Agua confirmada:
  `amenity=drinking_water` o `water_point`, y grifos, fuentes o manantiales
  con `drinking_water=yes`; el resto de fuentes y manantiales salen como «sin
  confirmar»; con `drinking_water=no`, privados o en desuso, no salen. Los
  repetidos (el mismo bar como punto y como edificio) y lo que ya trae la ruta
  se quitan. Salen en una lista con filtros por tipo y en el mapa (iconos
  huecos, más pequeños que los del plan); tocando uno se abre su ficha con
  «Añadir al plan» (rellenar agua 5 min, avituallamiento o parada corta 10,
  desayuno o comida 30 en los bares), en cada pasada. Lo encontrado se guarda 7 días en el
  navegador («Olvidar» también lo borra) y no se vuelve a pedir; «Buscar otra
  vez» repite todos los tipos encendidos.
- **Agua por el camino en el plan** (fase 2): con lo encontrado cerca de la
  ruta, más tus paradas para rellenar y los puntos de la ruta con agua, el
  planificador busca los **tramos más largos sin agua** (los tres con más
  agua, de más de 2 km) con lo que tardas, la temperatura máxima y el agua que
  gastas con tus ml/h y el calor (la misma cuenta que el plan de agua), en
  rojo si no cabe en tus bidones. No cuentan las fuentes sin confirmar ni lo
  que esté cerrado cuando pasas. **Horarios:** la etiqueta `opening_hours` de
  OpenStreetMap se lee en sus formas habituales (días sueltos y en rango,
  varias franjas, pasada la medianoche, reglas con `;` que corrigen y con `,`
  que suman, `off`, `24/7`) y se cruza con tu hora de paso, en la hora de
  Madrid: «abierto a tu hora», «cerrado a tu hora (abre a las 17:00)» u
  «horario desconocido»; lo que no se entiende (meses, salida del sol,
  comentarios) queda como desconocido, y los festivos se ignoran. En las 11
  rutas de la web, 133 de 1.593 sitios tienen horario y se entienden 131.
  **«Rellenar ahí»**, cuando te quedas sin agua, propone también sitios de
  OpenStreetMap: de los últimos 10 km antes de quedarte seco, mejor agua
  confirmada o un punto de la ruta, abierto a tu hora y con poco desvío; al
  pulsarlo se añade la parada (5 min una fuente, 10 el resto) enlazada al
  sitio. El **texto para la grupeta** lleva los km de las fuentes potables y
  de las tiendas, gasolineras o bares, y el tramo más largo sin agua.
- **Tiempo en ruta:** la misma petición a Open-Meteo trae la temperatura a
  2 m, la probabilidad de lluvia y la salida y puesta del sol. Cada punto del
  recorrido toma la de su hora de paso: rango de temperatura, lluvia máxima,
  hora a la que anochece, una gráfica por kilómetro (temperatura, barras de
  lluvia y sombreado de noche), una columna «Tiempo» en el horario y avisos
  de calor (≥ 30 °C), frío (≤ 5 °C), lluvia (≥ 40 %) y luz (desde qué km vas
  de noche). El globo del mapa y del perfil también lo muestra.
- **Texto para la grupeta:** «Compartir el plan» genera un texto plano con
  la ruta, salida, llegada, distancia, desnivel, tiempo en movimiento y
  parado, ritmo, viento, tiempo en ruta, paradas y avisos con su hora, qué
  llevar (geles, barritas, sales y agua con sus recargas) y, si es una ruta
  de la web, el enlace a su ficha. En el
  móvil abre el menú de compartir (WhatsApp, Telegram…); en el ordenador lo
  copia al portapapeles, y si no se puede, lo muestra para copiarlo a mano.
- **Descargar GPX con tus puntos:** el track (el mismo GPX aligerado que se
  descarga de la ruta, o el del archivo cargado) con un `<wpt>` por cada
  parada, recordatorio y aviso, y por cada punto que ya traía la ruta: nombre
  corto para la pantalla del GPS y, en la descripción, el kilómetro y la hora
  de paso con la salida elegida. Se genera en el navegador.
- En el ordenador la página del planificador es más ancha (hasta 1.600 px) y
  el mapa ocupa unos tres cuartos de la altura de la ventana.

### Viento

Los dos mapas (el de rutas y el de cada ruta) muestran la previsión de viento
de [Open-Meteo](https://open-meteo.com/) (gratuita, sin cuenta, datos con
licencia CC BY 4.0) para los próximos tres días, con la misma configuración
(`assets/viento.js`):

- **Una malla de puntos reales**, como mucho 64, sobre la zona de las rutas y
  todo lo que se ve al abrir el mapa. Se pide una sola vez por página, desde
  el navegador de quien la visita, y se guarda media hora en la sesión.
- **Un campo de flechas** que llena el mapa, una cada ~45 px, interpolado
  entre los puntos de la malla (con las componentes del viento, no con el
  ángulo). Se rehace al mover o acercar el mapa. La flecha apunta hacia donde
  sopla y **su color dice los km/h**, en cuatro tramos de un solo tono (0–10,
  10–20, 20–30 y más de 30, de gris a azul oscuro, para no confundirse con el
  rojo y el verde de la ruta); el tamaño lo refuerza.
- **El viento en un punto:** al tocar el mapa en el móvil, o al pasar el
  ratón en el ordenador, un globo da los km/h, la dirección y las rachas.
  Tocar una ruta en el mapa de rutas abre su ficha, no el globo.
- **Sobre la ruta** (en la ficha y en el planificador), si el cursor o el
  dedo está a menos de 16 px de la línea, el globo da además el kilómetro, la
  pendiente y la altitud de ese punto, y el viento que habrá al pasar por
  ahí: km/h, dirección, si va de cara, lateral o a favor, rachas y hora de
  paso. Cerca de un borde del mapa el globo sale hacia dentro.
- **Un control en la esquina**, plegado en el móvil: la hora, el viento en el
  centro del mapa, la escala de colores y "Ver en el mapa".

En la ficha de ruta, además, la línea se pinta según cómo pilla el viento en
cada tramo: de cara (viene de menos de 45° del rumbo), a favor (de más de
135°) o lateral, a la hora a la que se pasaría por él con la media real de la
ruta (o la estimada si el GPX no trae tiempos). Bajo el mapa va el resumen con
los porcentajes y su propio deslizador de hora, sincronizado con el del mapa.

Es viento a 10 m del suelo: en valles y cerros el real cambia.

### Mapas

En la ficha de ruta hay cinco capas: CyclOSM, OpenStreetMap, OpenTopoMap, IGN
topográfico y ortofoto PNOA del IGN. La atribución de cada una aparece en el
propio mapa.

En la portada no hay mapas: cada ruta se reconoce por la silueta de su perfil,
que se genera en el build como un SVG. Así la portada no pide una sola tesela
y carga al instante.
