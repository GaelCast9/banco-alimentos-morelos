# BancoAlimentos Morelos – Plataforma PWA de Trazabilidad

Aplicación Web Progresiva (PWA) **Offline-First** desarrollada 100% en JavaScript Vanilla (sin frameworks, sin librerías externas y sin `async/await`), desplegada en GitHub Pages con rutas relativas (`./`).

## Equipo

- Gael Castañeda Beltrán
- Rosales García Josue Manuel
- Victor Javier Brito Vega
- Martín Antonio Joaquín Landa
- Juan Manuel Chávez Arredondo

## Estrategias de Caché (`sw.js`)

| Caché | Recurso | Estrategia | Control de Frescura / Cuota |
| :--- | :--- | :--- | :--- |
| `ba-static-v3` | App Shell (`index.html`, `styles.css`, `manifest.json`, módulos JS, iconos `192x192` y `512x512`) | **Cache First** | Versionado de caché y limpieza automática en `activate`. La versión pasó a `v3` para que instalaciones previas reciban `sync-core.js` y `sync-client.js`. |
| `ba-catalogos-v1` | Catálogos (`cadenas-comerciales`, `recolectores`, `categorias-producto`) | **Cache First con TTL** | Cabecera personalizada `x-sw-timestamp` con vigencia de **24 horas** y respaldo offline si falla la red. |
| `ba-manifiestos-v1` | Historial consolidado de manifiestos | **Network First con Fallback a Caché** | Cuota dinámica limitada a **30 manifiestos** con expulsión **FIFO**. |

## Persistencia local (`db-helper.js`)

Base: `banco-alimentos-db`, versión `1`. El mini-wrapper vive en el namespace `DBHelper`, usa `globalThis` y puede cargarse desde la página o desde un Service Worker con `importScripts('./db-helper.js')`. No usa `window`, DOM, red, cámara ni geolocalización.

Las escrituras resuelven su promesa en `tx.oncomplete`. Una solicitud `put()` o `add()` exitosa no confirma la operación por sí sola. Lectura y modificación de un manifiesto ocurren en la misma transacción `readwrite`.

| Object Store | KeyPath | Índice | Contenido |
| :--- | :--- | :--- | :--- |
| `cadenas_tiendas` | `idSucursal` | — | Catálogo de `data/cadenas-comerciales.json`. |
| `categorias_alimento` | `idCategoria` | — | Catálogo de `data/categorias-producto.json`. |
| `outbox_donaciones` | `folioDonacion` | `estatusSync` (no único) | Manifiesto completo, con sus lotes dentro del arreglo `lotes`. |
| `bitacora_acopio` | `folioDonacion` | — | Copia consolidada al sincronizar, sin la fotografía Base64. |

`estatusSync` es la propiedad canónica del manifiesto. Estados: `en_carga` → `pendiente` → `sincronizado`. No hay marcha atrás. Un borrador admite lotes, evidencia y observaciones. `pendiente` queda cerrado para el integrante 3. `sincronizado` queda inmutable para las operaciones públicas del helper. Esa protección no impide que DevTools u otro código del mismo origen escriba directo en IndexedDB.

Campos propuestos, pendientes de coordinar con los integrantes 3 y 4: `folioFisicoAnden`, `justificacionUbicacion` y `confirmacionCadenaFrio`. La bitácora guarda `folioDonacion`, `idSucursal`, `idRecolector`, `timestampCierre`, `timestampSincronizacion` y `lotes` (con pesos y estado sanitario ya calculados). La evidencia permanece solo en el manifiesto. Esta atomicidad es local: no garantiza un procesamiento remoto exactamente una vez.

`marcarManifiestoSincronizado(folio)` usa una sola transacción sobre `outbox_donaciones` y `bitacora_acopio`. Si cualquiera de las dos escrituras falla, no se confirma ninguna. Una segunda llamada con bitácora consistente es idempotente y conserva `timestampSincronizacion`. Una diferencia entre ambos almacenes se informa con `INCONSISTENCIA_BITACORA` y no se repara en silencio.

Los recolectores siguen en Cache API. Si la red y la caché no entregan cadenas o categorías, la interfaz usa la copia de IndexedDB. Un fallo de IndexedDB no oculta un catálogo que sí llegó por red o caché. El cierre con cero lotes está permitido.

### Contrato público

| Método | Promesa | Estados | Errores frecuentes |
| :--- | :--- | :--- | :--- |
| `abrirDB()` | `IDBDatabase` | — | `DB_NO_DISPONIBLE`, `DB_BLOQUEADA` |
| `guardarCadenasTiendas(cadenas)` | arreglo guardado | — | `REGISTRO_INVALIDO` |
| `obtenerCadenasTiendas()` | arreglo | — | error de lectura |
| `obtenerCadenaTienda(idSucursal)` | registro o `null` | — | `REGISTRO_INVALIDO` |
| `guardarCategoriasAlimento(categorias)` | arreglo guardado | — | `REGISTRO_INVALIDO` |
| `obtenerCategoriasAlimento()` | arreglo | — | error de lectura |
| `obtenerCategoriaAlimento(idCategoria)` | registro o `null` | — | `REGISTRO_INVALIDO` |
| `crearManifiesto(datos)` | manifiesto `en_carga` | crea `en_carga` | `FOLIO_DUPLICADO`, `REGISTRO_INVALIDO` |
| `actualizarBorrador(folio, cambios)` | manifiesto | solo `en_carga` | `ESTADO_INVALIDO`, `PROPIEDAD_NO_PERMITIDA` |
| `agregarLote(folio, lote)` | manifiesto | solo `en_carga` | `LOTE_DUPLICADO`, `ESTADO_INVALIDO` |
| `actualizarLote(folio, idLote, cambios)` | manifiesto | solo `en_carga` | `LOTE_NO_ENCONTRADO`, `ESTADO_INVALIDO` |
| `eliminarLote(folio, idLote)` | manifiesto | solo `en_carga` | `LOTE_NO_ENCONTRADO`, `ESTADO_INVALIDO` |
| `cerrarManifiesto(folio, datosCierre)` | manifiesto `pendiente` | `en_carga` → `pendiente` | `ESTADO_INVALIDO`, `PROPIEDAD_NO_PERMITIDA` |
| `obtenerManifiesto(folio)` | manifiesto o `null` | todos | `REGISTRO_INVALIDO` |
| `obtenerManifiestos()` | arreglo | todos | error de lectura |
| `obtenerManifiestosPorEstado(estatus)` | arreglo | estado indicado | `ESTADO_INVALIDO` |
| `obtenerBorradores()` / `obtenerPendientes()` / `obtenerSincronizados()` | arreglo filtrado por índice | `en_carga`, `pendiente` o `sincronizado` | error de lectura |
| `marcarManifiestoSincronizado(folio)` | `{ idempotente, manifiesto, registro }` | `pendiente` → `sincronizado` | `ESTADO_INVALIDO`, `INCONSISTENCIA_BITACORA` |
| `obtenerBitacoraAcopio()` | arreglo | — | error de lectura |
| `obtenerRegistroAcopio(folio)` | registro o `null` | — | `REGISTRO_INVALIDO` |

`CUOTA_EXCEDIDA` puede aparecer en cualquier escritura. El helper no borra pendientes para liberar espacio.

```javascript
DBHelper.crearManifiesto({ idSucursal: 'SUC-001', idRecolector: 'REC-01' })
  .then(function (manifiesto) {
    return DBHelper.agregarLote(manifiesto.folioDonacion, {
      idLote: 'LOT-01',
      idCategoria: 'CAT-LAC',
      descripcionProducto: 'Yogurt natural',
      cantidadCajas: 4,
      pesoBrutoKg: 32,
      pesoMermaKg: 2,
      pesoNetoAprovechableKg: 30,
      fechaCaducidad: '2026-12-08',
      estadoSanitario: 'consumo_inmediato'
    });
  })
  .then(function (manifiesto) {
    return DBHelper.actualizarBorrador(manifiesto.folioDonacion, {
      evidenciaFotoBase64: fotoYaComprimida,
      coordenadasAnden: { lat: 18.9211, lng: -99.2345, precisionMetros: 18 },
      validacionUbicacion: 'en_anden'
    });
  })
  .then(function (manifiesto) {
    return DBHelper.cerrarManifiesto(manifiesto.folioDonacion, {
      observacionesRecoleccion: 'Sin donación adicional.'
    });
  })
  .then(function (manifiesto) {
    return DBHelper.obtenerManifiesto(manifiesto.folioDonacion);
  });
```

`obtenerPendientes()` devuelve solo manifiestos `pendiente`. Si el arreglo está vacío, no se usa `pendientes[0]`.

```javascript
DBHelper.obtenerPendientes().then(function (pendientes) {
  if (!pendientes.length) {
    return;
  }
  return pendientes[0].folioDonacion;
});
```

El envío HTTP y la sincronización viven en el Módulo 3 (`sync-core.js`, `sync-client.js` y `sw.js`), no en el helper. `marcarManifiestoSincronizado(folio)` se llama únicamente después de una respuesta remota satisfactoria. Si el envío falla, no se llama: el manifiesto sigue `pendiente`. El integrante 4 calcula pesos y estado sanitario antes de `agregarLote`, valida sus reglas antes de `cerrarManifiesto` y consulta `obtenerBitacoraAcopio()`. La geolocalización y la cámara ya aplican RN-01, RN-05 y RN-06 desde `geo-helper.js` y `camera-helper.js`; el semáforo sanitario, los pesos, la cadena de frío y el cierre siguen pendientes del Módulo 4.

Validación local en Chrome de escritorio, con perfil aislado: esquema de los cuatro almacenes, catálogos, borradores, transiciones, atomicidad entre outbox y bitácora, concurrencia en dos contextos, apertura bloqueada y recuperación con el servidor apagado. No se probó en Android ni en iPhone, ni se llenó el disco para provocar `QuotaExceededError`. La confirmación ejercitada fue la llamada local al helper, no un envío HTTP.

## Sincronización en segundo plano (Módulo 3)

El núcleo compartido `sync-core.js` se carga tanto en la página como en el Service Worker (sin `window`, sin DOM y sin `async/await`):

- `SyncCore.SYNC_TAG = 'sync-outbox'`.
- `SyncCore.SYNC_ENDPOINT = 'https://jsonplaceholder.typicode.com/posts'` (API REST simulada; CORS y `POST` disponibles sobre HTTPS, apta para GitHub Pages).
- `SyncCore.enviarManifiesto(manifiesto)` serializa el manifiesto a JSON, hace `fetch` con `POST`, exige `response.ok` y aplica un timeout de 20 s con `AbortController`. El folio también viaja en la cabecera `X-Folio-Donacion` para permitir idempotencia en un API propio.
- `SyncCore.procesarOutbox({ notificar })` obtiene `DBHelper.obtenerPendientes()`, envía un manifiesto a la vez con `reduce` + promesas y solo entonces llama `DBHelper.marcarManifiestoSincronizado(folio)` (transacción atómica outbox + bitácora).

### Ruta Chromium: Background Sync API

- `sync-client.js` detecta `'SyncManager' in window` y registra la etiqueta con `navigator.serviceWorker.ready.then((registro) => registro.sync.register('sync-outbox'))`.
- `sw.js` importa `./db-helper.js` y `./sync-core.js` mediante `importScripts(...)` y atiende `self.addEventListener('sync', ...)`; `event.waitUntil(...)` mantiene vivo el worker hasta terminar.
- El worker notifica a las pestañas con `self.clients.matchAll({ type: 'window', includeUncontrolled: true })` y `client.postMessage(...)`.

### Ruta Safari/iOS: respaldo controlado con `online`

- Si `'SyncManager' in window` es falso, **no** se registra la etiqueta `sync`; en su lugar se escucha `window.addEventListener('online', ...)` y se procesa el outbox desde la página reutilizando el mismo `SyncCore.procesarOutbox`.
- Ambas rutas son mutuamente excluyentes por navegador, lo que evita la condición de carrera entre `sync` y `online`. Además, una bandera `respaldoEnCurso` serializa ejecuciones del respaldo y `marcarManifiestoSincronizado` es idempotente, por lo que un doble disparo no duplica la bitácora.
- Si estás sin conexión, el respaldo no intenta el envío: avisa `SYNC_EN_ESPERA` y espera el evento `online`.

### Contrato de mensajes hacia la interfaz

El Service Worker envía objetos por `postMessage`; `sync-client.js` los reemite como `CustomEvent('sync-estado')` en `document` y `app.js` actualiza `#estado-sync`.

| `tipo` | Significado |
| :--- | :--- |
| `SYNC_INICIADO` | Comienza el procesamiento del outbox. |
| `SYNC_PROGRAMADO` | La etiqueta `sync-outbox` quedó registrada (Chromium). |
| `SYNC_EN_ESPERA` | Sin conexión; se enviará al reconectar (Safari/iOS). |
| `MANIFIESTO_SINCRONIZADO` | Un folio se envió y marcó `sincronizado` (`idempotente` opcional). |
| `MANIFIESTO_FALLIDO` | Un folio no se pudo enviar y sigue `pendiente` (`codigo`, `mensaje`). |
| `SYNC_RESUMEN` | Totales de la pasada (`total`, `exitos`, `fallos`). |
| `SYNC_FINALIZADO` | Cierre del respaldo online. |
| `SIN_PENDIENTES` | No había manifiestos `pendiente`. |
| `SYNC_ERROR` / `SYNC_REGISTRO_FALLIDO` | Falla de sincronización o de registro. |

### Reintentos e idempotencia

- Solo se marca `sincronizado` después de una respuesta remota satisfactoria.
- Si algún manifiesto falla, permanece `pendiente` y `procesarOutbox` rechaza con `SYNC_PARCIAL`, de modo que el navegador reintente la etiqueta `sync`. Los folios ya sincronizados no se reenvían en la siguiente pasada.
- La entrega es **al menos una vez**: un API propio debe deduplicar por `folioDonacion` (también enviado en `X-Folio-Donacion`).

### Prueba local

```bash
python3 -m http.server 8080
# http://localhost:8080/?demo=1                 -> muestra "Crear pendiente de prueba"
# http://localhost:8080/?demo=1&forzar-respaldo=1 -> simula Safari/iOS en escritorio
```

1. Crear un pendiente con el botón demo (o cerrar un manifiesto desde el Módulo 4).
2. En DevTools, poner la red en *Offline*; el manifiesto queda `pendiente`.
3. Volver a *Online*. En Chromium el evento `sync` del Service Worker lo envía; con `?forzar-respaldo=1` lo envía el evento `online`.
4. Verificar en `Application → IndexedDB → banco-alimentos-db` que el manifiesto pasó a `sincronizado` y que `bitacora_acopio` recibió el registro.

### Fuera de alcance de este módulo

Las reglas sanitarias, los cálculos de peso, la cadena de frío, el cierre y el tablero del Módulo 4 quedan pendientes. El botón "Crear pendiente de prueba" es temporal y solo aparece con `?demo=1`.

## Geolocalización y cámara (Módulo 3)

Los dos helpers son independientes del DOM y de la sincronización. Se cargan antes de `app.js` y ya forman parte del App Shell precacheado.

### Pre-permisos éticos

- La ubicación y la cámara **no se solicitan al cargar la app**.
- El primer toque en "Validar Llegada por GPS" o "Solicitar Acceso a Cámara" solo consulta la Permissions API y muestra una tarjeta explicativa.
- La API nativa se invoca únicamente cuando el usuario confirma en "Aceptar y Validar GPS" o "Aceptar y Encender Cámara".
- Si el permiso está bloqueado, la interfaz no insiste: muestra el Plan B manual o las instrucciones para reactivarlo en el navegador.

### `geo-helper.js`

- `obtenerUbicacionActual(opciones)` envuelve `navigator.geolocation.getCurrentPosition()` en una promesa, normaliza la respuesta a `{ latitud, longitud, precisionMetros, timestamp }` y traduce los códigos nativos a errores con `codigo` (`GEO_PERMISO_DENEGADO`, `GEO_POSICION_NO_DISPONIBLE`, `GEO_TIMEOUT`).
- `consultarEstadoPermisoGeo()` devuelve `granted`, `prompt` o `denied` y cae a `prompt` si la Permissions API no está disponible.
- `calcularDistanciaMetros()` usa la fórmula de Haversine sobre un radio terrestre de 6,371 km.
- `validarLlegadaAnden(sucursal)` aplica RN-01:
  - precisión válida: `accuracy <= 50 m`;
  - distancia mayor a 150 m: `fuera_rango` y `requiereJustificacion: true`;
  - precisión insuficiente, timeout o permiso denegado: `manual_anden` con `requierePlanB: true`.
- `validarPlanB(folio)` exige un folio físico no vacío y devuelve `manual_anden`.
- `validarJustificacion(texto)` exige al menos 10 caracteres para el caso `fuera_rango`.
- `describirPrecision()` muestra "Precisión GPS Alta" por debajo de 30 m y "Ubicación Aproximada (Wi-Fi / IP)" en caso contrario.

### `camera-helper.js`

- `iniciarCamara(modo, videoEl)` detiene cualquier stream anterior antes de llamar a `getUserMedia()` (necesario en iOS para alternar lentes), solicita `facingMode` trasero por defecto y no pide audio.
- `alternarCamara(videoEl)` invierte entre `environment` y `user`.
- `capturarYComprimir(videoEl, canvasEl)` dibuja el frame en el canvas, limita el ancho a 800 px, exporta JPEG con calidad 0.7 y devuelve `{ dataUrl, ancho, alto, bytesAproximados }`.
- `capturarEvidencia()` ejecuta la captura y llama inmediatamente a `detenerCamara()`; la cámara no queda encendida después de guardar.
- `detenerCamara(videoEl)` ejecuta `track.stop()` en todas las pistas y limpia `video.srcObject`.
- Los errores se clasifican como `CAMARA_PERMISO_DENEGADO`, `CAMARA_NO_DETECTADA`, `CAMARA_EN_USO`, `CAMARA_RESTRICCION`, `CAMARA_SIN_IMAGEN` o `CAMARA_CAPTURA_FALLIDA`.

### Integración con el borrador

`app.js` mantiene un borrador `en_carga` mínimo:

1. Al validar GPS o capturar la primera evidencia se crea un manifiesto con la sucursal y el recolector seleccionados.
2. La validación de ubicación se guarda en `coordenadasAnden`, `validacionUbicacion`, `folioFisicoAnden` y `justificacionUbicacion`.
3. La evidencia comprimida se guarda en `evidenciaFotoBase64`.
4. Al recargar la página se recupera el borrador `en_carga` más reciente y se restauran la evidencia, la justificación o el Plan B visibles.
5. El cierre, el cambio a `pendiente` y las reglas del Módulo 4 quedan fuera de este bloque.

Para el Módulo 4, el contrato es: leer `validacionUbicacion` y `evidenciaFotoBase64` del manifiesto antes de cerrar; si `validacionUbicacion === 'fuera_rango'`, exigir `justificacionUbicacion`; si es `manual_anden`, exigir `folioFisicoAnden`.

### Pruebas sugeridas

1. En Chrome DevTools, simular una ubicación en `18.9211, -99.2345` y validar `en_anden`.
2. Simular una ubicación a más de 150 m y comprobar que aparece la justificación.
3. Bloquear el permiso de ubicación y comprobar el Plan B con folio.
4. Bloquear el permiso de cámara y verificar el mensaje sin bloqueo de la app.
5. Capturar una foto y confirmar en `Application → IndexedDB` que `evidenciaFotoBase64` empieza con `data:image/jpeg` y que la cámara se apagó.
6. Repetir el flujo en Modo Avión y comprobar que el borrador persiste y que la sincronización queda pendiente.

## Reglas Sanitarias y de Negocio

- **RN-01 a RN-07** *(por documentar – Integrantes 3 y 4)*
