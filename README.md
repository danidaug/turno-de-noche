# TURNO DE NOCHE

Juego web multijugador de terror (hasta 8 jugadores). Juegas en primera persona como un
empleado normal (40 personajes a elegir en la sala de espera) que tiene que cumplir la jornada laboral (09:00 → 17:00, 12 minutos reales) en una oficina
procedural mientras una criatura de sombra con cara de calavera recorre los pasillos.

## Arrancar

```powershell
npm install
npm start
```

Abre <http://localhost:3000>, pon tu nombre y un código de oficina. Tus amigos entran con el mismo código.
El enlace con `?sala=CODIGO` entra directamente en esa sala.

### Jugar con amigos por Internet

El navegador solo deja usar el micrófono en `https://` o en `localhost`. Para que tus amigos
tengan voz, expón el servidor con un túnel HTTPS, por ejemplo Cloudflare Tunnel:

```powershell
winget install Cloudflare.cloudflared
```

```powershell
cloudflared tunnel --url http://localhost:3000
```

Comparte la URL `https://….trycloudflare.com` que aparece. El chat de voz va de jugador a jugador (WebRTC)
con servidores STUN públicos. En redes muy restrictivas (NAT simétrico) puede no conectar la voz,
y entonces haría falta un servidor TURN. El chat de texto funciona siempre.

## Jugar online (Vercel + Render)

- **Web:** https://turno-de-noche-virid.vercel.app (Vercel, se reconstruye sola con cada `git push` a `main`).
- **Servidor del juego:** https://turno-de-noche-3klo.onrender.com (Render, plan gratuito, definido en `render.yaml`).
  Se duerme tras 15 min sin jugadores; la primera conexión tarda ~1 min en despertarlo (la web lo despierta al abrirse).
- Vercel ejecuta `scripts/build-static.mjs`, que genera `dist/` con el cliente y escribe en `config.js` la dirección
  del servidor (variable `TDN_SERVER` o la de Render por defecto). En local `config.js` queda vacío y todo sale de `npm start`.
- El servidor no puede ir en Vercel: sus conexiones se cortan a los 5 min y las salas viven en memoria.

## Rendimiento y Raspberry Pi

En el menú hay un selector de **calidad gráfica** (Automática / Baja / Media / Alta). En automático se elige según la
GPU: en una Raspberry Pi (GPU V3D/VideoCore), móviles y ARM se usa **Baja**. También se puede forzar con
`?calidad=baja` en la dirección. **F3** muestra FPS, resolución interna, llamadas de dibujo y triángulos.

| | Baja | Media | Alta |
|---|---|---|---|
| Materiales | Lambert (difuso) | PBR | PBR |
| Post-procesado | no (viñeta CSS) | sí | sí + MSAA 4x |
| Sombras de linterna | no | 512 px | 1024 px suaves |
| Luces de techo reales | 2 | 4 | 8 |
| Distancia de dibujo | 34 m | 42 m | 50 m |
| Atrezo pequeño (papeles, tazas…) | no | sí | sí |
| Audio 3D | panorama simple | HRTF | HRTF |

En todas las calidades:
- **Resolución dinámica**: si los FPS bajan del objetivo, se reduce la resolución interna, y se sube cuando sobra.
- **Mapa troceado** en celdas de 12 m: solo se dibuja lo que entra en cámara.
- Los materiales de color liso se juntan en uno con color por vértice, para que haya pocas llamadas de dibujo.
- Sillas, monstruo y partículas de sangre solo se dibujan si están a la vista.
- **Físicas** con una rejilla propia para las ~700 cajas estáticas y una matriz de colisiones dispersa: entre 5 y 8 veces
  menos de CPU por paso.

**En la Raspberry Pi 5**: usa Raspberry Pi OS de 64 bits y Chromium con la aceleración por hardware activada
(`chrome://settings/system`), a pantalla completa (F11). Si va justa, baja la resolución del monitor a 1280×720.
El servidor (`npm start`) también funciona en la propia Pi.

## Controles

| Tecla | Acción |
|---|---|
| WASD + ratón | moverse y mirar (primera persona) |
| Shift | correr (gasta aguante) |
| Espacio | saltar |
| C | agacharse (más lento, el monstruo te ve peor) |
| Clic izq. | tus manos: coger, soltar y pulsar lo que miras; **mantenlo y mueve el ratón** para abrir, tirar o accionar |
| Clic der. | lanzar lo que llevas (hace ruido) |
| Q | sacar / guardar la tablilla con la hoja de tareas (hora, cuota, tareas tachadas) |
| Tab | sacar / guardar el plano de la oficina (tareas marcadas con su número y dónde estás tú) |
| F | linterna |
| M | silenciar micrófono |
| T | chat de texto (solo lo leen los que estén cerca) |
| Teclado | en el ordenador, escribir de verdad (clic para levantarte) |

## Cómo funciona

- **Mapa procedural**: cada jornada genera una planta de oficina noventera enorme (96 × 96 m) y diáfana, tipo
  *backrooms*: moqueta gris azulada, falso techo con fluorescentes, paredes amarillentas, columnas, ventanas con
  persianas, filas de escritorios con monitores CRT y tabiques sueltos que forman un laberinto. Alrededor hay salas
  (recepción, archivo, copiadoras, cafetería, ordenadores centrales, baños, despacho del jefe, reuniones, almacén).
  Todos los clientes generan el mismo mapa con la misma semilla.
- **Tareas con las manos**, sin teclas de acción, textos ni barras. La única pista es que tu mano se estira hacia lo que
  puedes tocar; lo demás lo dicen los aparatos (pilotos, pegatinas, sonido). Hay que llegar a la cuota antes de las 17:00.
  - *Copiadora*: abre la tapa, arranca los tres papeles, cierra y pulsa el botón verde.
  - *Café*: pon la taza bajo la máquina, pulsa el botón rojo, espera a que se llene y déjala en la bandeja del jefe.
  - *Ordenador central*: baja la palanca, sube los interruptores 1, 2 y 3, y sube la palanca.
  - *Informe*: siéntate al ordenador y escribe el texto de la pantalla. Si te equivocas, pita.
  - *Teléfono*: descuelga, escucha hasta que quede solo el tono y cuelga.
  - *Expedientes*: lleva la caja y **suéltala** dentro del círculo pintado en el suelo del Archivo.
  - Todo hace ruido, y más si eres brusco. Los demás ven cada aparato como lo dejas y pueden terminar lo que empezaste.
- **Apagones**: la corriente cae de vez en cuando; hay que abrir el cuadro eléctrico, subir los interruptores caídos y
  empujar la palanca general. Si queda alguno sin subir, salta un chispazo.
- **El monstruo** (IA en el servidor): deambula, investiga ruidos y persigue lo que ve. **Oye tu micrófono**: si
  hablas alto viene. Las tareas, correr y los golpes de objetos también hacen ruido. Repta con su animación y pasos
  procedurales (manos y pies plantados con IK), gira la cabeza hacia ti y apaga las luces a su paso.
- **Muerte**: susto en primer plano con su cara, y después una escena en la que te levanta y te despedaza: brazos,
  mordisco a la cabeza, piernas y te parte por la mitad. Los demás jugadores la ven en el mundo.
- **Sin interfaz**: no hay HUD durante la partida. La hora, la cuota y las tareas están en una hoja de
  trabajo sujeta a una tablilla que sacas con los brazos de tu propio personaje (Q, con IK sobre su esqueleto); al completarse una tarea se tacha a boli rojo
  delante de ti. El plano de la oficina es un papel doblado (Tab) con las tareas rodeadas y numeradas igual
  que en la hoja. Se leen con la linterna: con ella apagada o en un apagón casi no se ven.
- **Personajes**: 40 personas de calle estilo PSX (`characters.glb`: 20 hombres y 20 mujeres, sin uniformes).
  Cada jugador elige el suyo en la sala de espera y los demás lo ven. Física de cápsula normal (andar, correr,
  saltar, agacharse) y animación procedural sobre el esqueleto: piernas, brazos, cabeza que mira donde apuntas
  y postura de cargar cuando llevas algo. Tú juegas en primera persona; al morir la cámara pasa a la escena.
- **Chat de voz por proximidad**: audio 3D (HRTF) que suena apagado a través de las paredes. Los muertos
  solo hablan entre ellos, pero pueden oír a los vivos.
- **Gore**: la malla del personaje (con su ropa) se hornea en su pose y se separa por huesos en trozos físicos con muñones y hueso
  asomando que sangran; salpicaduras en suelo, paredes y techo, charcos que crecen, vísceras y sangre en pantalla.
- **Sustos**: screamer al morir, caras subliminales del monstruo, susurros, pasos detrás de ti, golpes, monitores que
  muestran la cara, apagones locales con aparición, voz sintetizada que dice tu nombre…

Las texturas se generan por código (canvas). Los modelos 3D están en `client/assets/` y los sonidos en `client/assets/sfx/`.

**Sonido**: 45 efectos grabados (generados con ElevenLabs) con 1–4 variantes cada uno: respiración, gruñido y jadeo del monstruo según su estado, gritos, pasos sobre moqueta o baldosa, desgarros, huesos, mordisco, salpicaduras, golpes de cada material (sillas, cajas de cartón y de plástico, papeleras), ruedas de sillas, copiadora, teclado, cafetera, teléfono, ordenador central, apagones, cuadro eléctrico, fluorescentes, reloj de pared, ascensor, latido y música de fin de jornada. Todo es posicional (HRTF). Si un archivo no carga, ese efecto vuelve al sonido sintético de WebAudio.

## Créditos de los modelos

- `characters.glb`: 40 personajes del paquete *Characters PSX* (convertidos desde FBX, texturas JPEG).
  El paquete no trae licencia: revísala antes de publicar el juego.
- `office_props.glb`: muebles extraídos de *60s office props* de **SeanNicolas** (CC-BY-NC-4.0, **uso no comercial**).
- `monster.glb`: convertido desde *smily-horror-monster* (FBX con su animación; texturas reducidas a 1024 px).
  Revisa la licencia del paquete original antes de publicar el juego.

## Estructura

```
server/server.js     servidor HTTP + WebSocket: salas, turno, tareas, IA del monstruo, señalización WebRTC
shared/map.js        generador procedural de la oficina + búsqueda de caminos, visión y rayos (cliente y servidor)
client/index.html    interfaz
client/js/main.js    bucle de juego, red, cámara, controles, tareas, sustos, HUD
client/js/stations.js aparatos de las tareas: piezas que se agarran, arrastran o pulsan, y su estado sincronizado
client/js/world.js   geometría de la oficina, luces, atrezo GLB instanciado, físicas (cannon-es), objetos sincronizados
client/js/assets.js  carga de los GLB y utilidades de huesos (apuntar huesos, IK de dos huesos)
client/js/player.js  personajes, cápsula física, animación procedural y primera persona
client/js/charpreview.js  miniaturas de los personajes para la sala de espera
client/js/viewmodel.js  tablilla y plano en primera persona (brazos del personaje con IK, hoja y plano dibujados en canvas)
client/js/monster.js monstruo GLB animado con pasos IK y modo despedazar
client/js/death.js   escena de muerte (susto + despiece miembro a miembro)
client/assets/       modelos GLB
client/js/quality.js  niveles de calidad, detección automática y resolución dinámica
client/assets/sfx/   sonidos (.ogg) + manifest.json con el número de variantes
client/js/gore.js    sangre, manchas, desmembramiento
client/js/voice.js   chat de voz por proximidad
client/js/audio.js   sonidos procedurales
client/js/textures.js texturas procedurales (moqueta, techo, paredes, persianas, carteles…)
```
