(function (contextoGlobal) {
  var SyncClient = contextoGlobal.SyncClient || {};

  var SOPORTA_SERVICE_WORKER = 'serviceWorker' in navigator;
  var SOPORTA_SYNC = SOPORTA_SERVICE_WORKER && ('SyncManager' in contextoGlobal);
  var FORZAR_RESPALDO = (function () {
    try {
      return new URLSearchParams(contextoGlobal.location.search).has('forzar-respaldo');
    } catch (error) {
      return false;
    }
  })();

  var respaldoEnCurso = null;

  function usarRespaldo() {
    return FORZAR_RESPALDO || !SOPORTA_SYNC;
  }

  function emitirEstado(mensaje) {
    try {
      document.dispatchEvent(new CustomEvent('sync-estado', { detail: mensaje }));
    } catch (error) {
      // La sincronizacion debe continuar aunque la interfaz falle.
    }
  }

  function obtenerRegistro() {
    if (!SOPORTA_SERVICE_WORKER) {
      return Promise.reject(new Error('Service Worker no disponible.'));
    }
    return navigator.serviceWorker.ready;
  }

  function ejecutarRespaldo() {
    if (respaldoEnCurso) {
      return respaldoEnCurso;
    }

    emitirEstado({ tipo: 'SYNC_INICIADO', origen: 'respaldo' });

    respaldoEnCurso = contextoGlobal.SyncCore.procesarOutbox({ notificar: emitirEstado })
      .then(function (resumen) {
        respaldoEnCurso = null;
        emitirEstado({ tipo: 'SYNC_FINALIZADO', origen: 'respaldo', resumen: resumen });
        return resumen;
      })
      .catch(function (error) {
        respaldoEnCurso = null;
        emitirEstado({
          tipo: 'SYNC_ERROR',
          origen: 'respaldo',
          codigo: (error && error.codigo) || 'SYNC_FALLIDO',
          mensaje: (error && error.message) || 'La sincronizacion de respaldo fallo.'
        });
        throw error;
      });

    return respaldoEnCurso;
  }

  function registrarBackgroundSync() {
    return obtenerRegistro()
      .then(function (registro) {
        if (!registro.sync || typeof registro.sync.register !== 'function') {
          throw new Error('SyncManager no expone register().');
        }
        return registro.sync.register(contextoGlobal.SyncCore.SYNC_TAG);
      })
      .then(function () {
        emitirEstado({ tipo: 'SYNC_PROGRAMADO', origen: 'background-sync' });
        return { ok: true, origen: 'background-sync' };
      });
  }

  function solicitarSincronizacion() {
    if (!contextoGlobal.SyncCore) {
      return Promise.reject(new Error('SyncCore no está disponible.'));
    }

    if (usarRespaldo() && typeof navigator !== 'undefined' && navigator.onLine === false) {
      emitirEstado({ tipo: 'SYNC_EN_ESPERA', origen: 'respaldo' });
      return Promise.resolve({ ok: true, origen: 'respaldo', motivo: 'offline' });
    }

    if (usarRespaldo()) {
      return ejecutarRespaldo().then(function (resumen) {
        return { ok: true, origen: 'respaldo', resumen: resumen };
      });
    }

    return registrarBackgroundSync()
      .catch(function (error) {
        // Si el navegador anuncia SyncManager pero falla, se usa el respaldo online.
        emitirEstado({
          tipo: 'SYNC_REGISTRO_FALLIDO',
          origen: 'background-sync',
          codigo: (error && error.codigo) || 'SYNC_REGISTRO_FALLIDO',
          mensaje: (error && error.message) || 'No se pudo registrar Background Sync.'
        });
        return ejecutarRespaldo().then(function (resumen) {
          return { ok: true, origen: 'respaldo', resumen: resumen };
        });
      });
  }

  function programarSiHayPendientes() {
    if (!contextoGlobal.DBHelper || !contextoGlobal.SyncCore) {
      return Promise.resolve({ ok: false, motivo: 'sin_dependencias' });
    }

    return contextoGlobal.DBHelper.obtenerPendientes()
      .then(function (pendientes) {
        if (!pendientes || !pendientes.length) {
          return { ok: true, motivo: 'sin_pendientes' };
        }
        return solicitarSincronizacion();
      })
      .catch(function (error) {
        emitirEstado({
          tipo: 'SYNC_ERROR',
          codigo: (error && error.codigo) || 'SYNC_FALLIDO',
          mensaje: (error && error.message) || 'No se pudo programar la sincronizacion.'
        });
        return { ok: false, motivo: 'error' };
      });
  }

  // Respaldo para navegadores sin SyncManager (Safari/iOS) o con bandera de prueba.
  if (usarRespaldo()) {
    contextoGlobal.addEventListener('online', function () {
      programarSiHayPendientes();
    });
  }

  // Notificaciones enviadas por el Service Worker via postMessage.
  if (SOPORTA_SERVICE_WORKER) {
    navigator.serviceWorker.addEventListener('message', function (evento) {
      var mensaje = evento && evento.data ? evento.data : null;
      if (!mensaje || !mensaje.tipo) {
        return;
      }
      emitirEstado(mensaje);
    });
  }

  SyncClient.SOPORTA_SYNC = SOPORTA_SYNC;
  SyncClient.USAR_RESPALDO = usarRespaldo();
  SyncClient.solicitarSincronizacion = solicitarSincronizacion;
  SyncClient.ejecutarRespaldo = ejecutarRespaldo;
  SyncClient.programarSiHayPendientes = programarSiHayPendientes;

  contextoGlobal.SyncClient = SyncClient;
})(typeof globalThis !== 'undefined' ? globalThis : window);
