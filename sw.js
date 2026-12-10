// Modulos compartidos con la pagina (DBHelper y nucleo de sincronizacion)
importScripts('./db-helper.js', './sync-core.js');

// API REST propia (Oracle + Caddy, HTTPS con CORS)
const API_BASE = 'https://bancoalimentos.163-192-158-217.sslip.io/api';

// Configuracion de caches, TTL (24h) y limite FIFO (30)
const CACHE_STATIC = 'ba-static-v9';
const CACHE_CATALOGOS = 'ba-catalogos-v2';
const CACHE_MANIFIESTOS = 'ba-manifiestos-v2';

const CACHES_VALIDAS = [
  CACHE_STATIC,
  CACHE_CATALOGOS,
  CACHE_MANIFIESTOS
];

const TTL_CATALOGOS_MS = 24 * 60 * 60 * 1000;
const MAX_MANIFIESTOS_FIFO = 30;

// Archivos del App Shell (rutas relativas para GitHub Pages)
const APP_SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './app.js',
  './db-helper.js',
  './sync-core.js',
  './sync-client.js',
  './geo-helper.js',
  './camera-helper.js',
  './reglas-negocio.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// Ciclo de vida: precache del App Shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_STATIC)
      // cache: 'reload' evita precachear copias viejas del cache HTTP del navegador
      .then((cache) => cache.addAll(APP_SHELL_FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// Ciclo de vida: limpieza de caches anteriores
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nombresCache) => {
        return Promise.all(
          nombresCache
            .filter((nombre) => !CACHES_VALIDAS.includes(nombre))
            .map((nombreObsoleto) => caches.delete(nombreObsoleto))
        );
      })
      .then(() => self.clients.claim())
  );
});

// Clasificadores de rutas por estrategia
function esPeticionCatalogo(url) {
  return url.href.startsWith(`${API_BASE}/cadenas`) ||
         url.href.startsWith(`${API_BASE}/categorias`) ||
         url.href.startsWith(`${API_BASE}/recolectores`);
}

function esPeticionManifiestos(url) {
  return url.href === `${API_BASE}/manifiestos`;
}

// Guardado en cache inyectando cabecera x-sw-timestamp
function guardarEnCacheConTTL(nombreCache, request, responseOriginal) {
  return responseOriginal.clone().blob()
    .then((cuerpoBlob) => {
      const nuevasCabeceras = new Headers(responseOriginal.headers);
      nuevasCabeceras.set('x-sw-timestamp', Date.now().toString());

      const respuestaConFecha = new Response(cuerpoBlob, {
        status: responseOriginal.status,
        statusText: responseOriginal.statusText,
        headers: nuevasCabeceras
      });

      return caches.open(nombreCache)
        .then((cache) => cache.put(request, respuestaConFecha));
    });
}

// Expulsion FIFO al superar el limite maximo
function limpiarCacheFIFO(nombreCache, limiteMaximo) {
  return caches.open(nombreCache)
    .then((cache) => {
      return cache.keys()
        .then((llaves) => {
          if (llaves.length <= limiteMaximo) {
            return;
          }
          const cantidadABorrar = llaves.length - limiteMaximo;
          const llavesMasViejas = llaves.slice(0, cantidadABorrar);

          return Promise.all(
            llavesMasViejas.map((reqVieja) => cache.delete(reqVieja))
          );
        });
    });
}

// Estrategia 1: Cache First (App Shell)
function estrategiaAppShell(request) {
  return caches.open(CACHE_STATIC)
    .then((cache) => cache.match(request))
    .then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(request);
    });
}

// Estrategia 2: Cache First con TTL de 24h (Catalogos)
function estrategiaCatalogosConTTL(request) {
  return caches.open(CACHE_CATALOGOS)
    .then((cache) => cache.match(request))
    .then((cachedResponse) => {
      if (cachedResponse) {
        const timestampGuardado = Number(cachedResponse.headers.get('x-sw-timestamp') || 0);
        const edadMs = Date.now() - timestampGuardado;

        if (timestampGuardado > 0 && edadMs < TTL_CATALOGOS_MS) {
          return cachedResponse;
        }
      }

      return fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            return guardarEnCacheConTTL(CACHE_CATALOGOS, request, networkResponse)
              .then(() => networkResponse);
          }
          return networkResponse;
        })
        .catch(() => {
          if (cachedResponse) {
            return cachedResponse;
          }
          return new Response(
            JSON.stringify({ error: 'Catálogo no disponible sin conexión.' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        });
    });
}

// Estrategia 3: Network First con fallback a cache y cuota FIFO (Manifiestos)
// Cada manifiesto se guarda como una entrada propia (/api/manifiestos/:folio),
// asi el limite de 30 aplica a manifiestos y no a "una sola lista".
function guardarManifiestosIndividuales(manifiestos) {
  return caches.open(CACHE_MANIFIESTOS)
    .then((cache) => {
      // Guardado en orden cronologico: los mas viejos quedan al inicio y salen primero (FIFO)
      return manifiestos.reduce((cadena, m) => {
        return cadena.then(() => {
          if (!m || !m.folioDonacion) return null;
          return cache.put(
            `${API_BASE}/manifiestos/${encodeURIComponent(m.folioDonacion)}`,
            new Response(JSON.stringify(m), { headers: { 'Content-Type': 'application/json' } })
          );
        });
      }, Promise.resolve());
    })
    .then(() => limpiarCacheFIFO(CACHE_MANIFIESTOS, MAX_MANIFIESTOS_FIFO));
}

// Offline: reconstruye la lista con los (maximo 30) manifiestos que sobrevivieron al FIFO
function listaManifiestosDesdeCache() {
  return caches.open(CACHE_MANIFIESTOS)
    .then((cache) => {
      return cache.keys()
        .then((llaves) => Promise.all(
          llaves.map((llave) => cache.match(llave).then((r) => r.json()))
        ));
    })
    .then((manifiestos) => {
      if (!manifiestos.length) {
        return new Response(
          JSON.stringify({ error: 'Historial no disponible sin conexión.' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(manifiestos), {
        headers: { 'Content-Type': 'application/json', 'x-sw-fallback': 'cache-fifo' }
      });
    });
}

function estrategiaManifiestosNetworkFirst(request) {
  return fetch(request)
    .then((networkResponse) => {
      if (!networkResponse || !networkResponse.ok) {
        return networkResponse;
      }
      return networkResponse.clone().json()
        .then((manifiestos) => guardarManifiestosIndividuales(Array.isArray(manifiestos) ? manifiestos : []))
        .then(() => networkResponse);
    })
    .catch(() => listaManifiestosDesdeCache());
}

// Enrutador de peticiones GET
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }

  const url = new URL(event.request.url);

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  if (esPeticionCatalogo(url)) {
    event.respondWith(estrategiaCatalogosConTTL(event.request));
    return;
  }

  if (esPeticionManifiestos(url)) {
    event.respondWith(estrategiaManifiestosNetworkFirst(event.request));
    return;
  }

  event.respondWith(estrategiaAppShell(event.request));
});

// Notificacion a todas las pestanas controladas o abiertas por la app
function notificarClientes(mensajes) {
  const lista = Array.isArray(mensajes) ? mensajes : [mensajes];

  return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((clientes) => {
      clientes.forEach((cliente) => {
        lista.forEach((mensaje) => {
          try {
            cliente.postMessage(mensaje);
          } catch (error) {
            // Un cliente que ya no existe no debe abortar la sincronizacion.
          }
        });
      });
      return clientes.length;
    });
}

// Sincronizacion en segundo plano del Outbox (Background Sync API)
self.addEventListener('sync', (event) => {
  if (!event.tag || event.tag !== self.SyncCore.SYNC_TAG) {
    return;
  }

  event.waitUntil(
    (() => {
      const notificaciones = [];

      function encolar(mensaje) {
        notificaciones.push(mensaje);
      }

      return self.SyncCore.procesarOutbox({ notificar: encolar })
        .then((resumen) => {
          return notificarClientes(notificaciones).then(() => resumen);
        })
        .catch((error) => {
          notificaciones.push({
            tipo: 'SYNC_ERROR',
            codigo: (error && error.codigo) || 'SYNC_FALLIDO',
            mensaje: (error && error.message) || 'La sincronizacion no pudo completarse.'
          });
          return notificarClientes(notificaciones).then(() => {
            throw error;
          });
        });
    })()
  );
});
