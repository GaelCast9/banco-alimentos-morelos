(function (contextoGlobal) {
  var SyncCore = contextoGlobal.SyncCore || {};

  var SYNC_TAG = 'sync-outbox';
  var SYNC_ENDPOINT = 'https://bancoalimentos.163-192-158-217.sslip.io/api/manifiestos';
  var TIMEOUT_ENVIO_MS = 20000;

  function crearError(codigo, mensaje) {
    var error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  function avisar(notificar, mensaje) {
    if (typeof notificar !== 'function') {
      return;
    }
    try {
      notificar(mensaje);
    } catch (error) {
      // Una interfaz rota no debe interrumpir la sincronización.
    }
  }

  function obtenerHelper() {
    if (!contextoGlobal.DBHelper) {
      throw crearError('SYNC_DB_NO_DISPONIBLE', 'DBHelper no está disponible en este contexto.');
    }
    return contextoGlobal.DBHelper;
  }

  function enviarManifiesto(manifiesto) {
    var cuerpo;
    try {
      cuerpo = JSON.stringify({
        folioDonacion: manifiesto.folioDonacion,
        idSucursal: manifiesto.idSucursal,
        idRecolector: manifiesto.idRecolector,
        timestampCierre: manifiesto.timestampCierre,
        coordenadasAnden: manifiesto.coordenadasAnden,
        validacionUbicacion: manifiesto.validacionUbicacion,
        lotes: manifiesto.lotes || [],
        observacionesRecoleccion: manifiesto.observacionesRecoleccion,
        evidenciaFotoBase64: manifiesto.evidenciaFotoBase64,
        folioFisicoAnden: manifiesto.folioFisicoAnden,
        justificacionUbicacion: manifiesto.justificacionUbicacion,
        confirmacionCadenaFrio: manifiesto.confirmacionCadenaFrio
      });
    } catch (error) {
      return Promise.reject(crearError('SYNC_SERIALIZACION', 'No se pudo serializar el manifiesto ' + manifiesto.folioDonacion + '.'));
    }

    var controlador = null;
    var temporizador = null;
    var opciones = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: cuerpo,
      // El folio viaja como cabecera para permitir idempotencia en un API propio.
      cache: 'no-store'
    };

    if (typeof AbortController === 'function') {
      controlador = new AbortController();
      opciones.signal = controlador.signal;
    }

    opciones.headers['X-Folio-Donacion'] = manifiesto.folioDonacion;

    return new Promise(function (resolve, reject) {
      if (controlador) {
        temporizador = setTimeout(function () {
          controlador.abort();
        }, TIMEOUT_ENVIO_MS);
      }

      fetch(SYNC_ENDPOINT, opciones)
        .then(function (respuesta) {
          if (temporizador) {
            clearTimeout(temporizador);
          }
          if (!respuesta || !respuesta.ok) {
            reject(crearError(
              'SYNC_HTTP_' + (respuesta ? respuesta.status : 'DESCONOCIDO'),
              'El servidor rechazó el manifiesto ' + manifiesto.folioDonacion + '.'
            ));
            return;
          }
          resolve({ folioDonacion: manifiesto.folioDonacion, estadoHttp: respuesta.status });
        })
        .catch(function (error) {
          if (temporizador) {
            clearTimeout(temporizador);
          }
          if (error && error.name === 'AbortError') {
            reject(crearError('SYNC_TIMEOUT', 'El envío del manifiesto ' + manifiesto.folioDonacion + ' excedió el tiempo límite.'));
            return;
          }
          reject(crearError('SYNC_RED', 'No se pudo enviar el manifiesto ' + manifiesto.folioDonacion + ': ' + (error && error.message ? error.message : 'error de red') + '.'));
        });
    });
  }

  function procesarManifiesto(manifiesto, resumen, notificar) {
    return enviarManifiesto(manifiesto)
      .then(function () {
        return obtenerHelper().marcarManifiestoSincronizado(manifiesto.folioDonacion);
      })
      .then(function (resultado) {
        resumen.exitos += 1;
        resumen.foliosSincronizados.push(manifiesto.folioDonacion);
        avisar(notificar, {
          tipo: 'MANIFIESTO_SINCRONIZADO',
          folioDonacion: manifiesto.folioDonacion,
          idempotente: Boolean(resultado && resultado.idempotente)
        });
      })
      .catch(function (error) {
        resumen.fallos += 1;
        resumen.foliosFallidos.push(manifiesto.folioDonacion);
        avisar(notificar, {
          tipo: 'MANIFIESTO_FALLIDO',
          folioDonacion: manifiesto.folioDonacion,
          codigo: (error && error.codigo) || 'SYNC_FALLIDO',
          mensaje: (error && error.message) || 'No se pudo sincronizar el manifiesto.'
        });
      });
  }

  function procesarOutbox(opciones) {
    var notificar = opciones && opciones.notificar;
    var helper;

    try {
      helper = obtenerHelper();
    } catch (error) {
      return Promise.reject(error);
    }

    return helper.obtenerPendientes()
      .then(function (pendientes) {
        var lista = Array.isArray(pendientes) ? pendientes : [];
        var resumen = {
          total: lista.length,
          exitos: 0,
          fallos: 0,
          foliosSincronizados: [],
          foliosFallidos: []
        };

        if (!lista.length) {
          avisar(notificar, { tipo: 'SIN_PENDIENTES', resumen: resumen });
          return resumen;
        }

        avisar(notificar, { tipo: 'SYNC_INICIADO', total: lista.length });

        return lista.reduce(function (cadena, manifiesto) {
          return cadena.then(function () {
            return procesarManifiesto(manifiesto, resumen, notificar);
          });
        }, Promise.resolve()).then(function () {
          avisar(notificar, { tipo: 'SYNC_RESUMEN', resumen: resumen });

          if (resumen.fallos > 0) {
            var errorParcial = crearError(
              'SYNC_PARCIAL',
              'Se sincronizaron ' + resumen.exitos + ' de ' + resumen.total + ' manifiestos; ' + resumen.fallos + ' quedaron pendientes.'
            );
            errorParcial.resumen = resumen;
            throw errorParcial;
          }

          return resumen;
        });
      });
  }

  SyncCore.SYNC_TAG = SYNC_TAG;
  SyncCore.SYNC_ENDPOINT = SYNC_ENDPOINT;
  SyncCore.enviarManifiesto = enviarManifiesto;
  SyncCore.procesarOutbox = procesarOutbox;

  contextoGlobal.SyncCore = SyncCore;
})(typeof globalThis !== 'undefined' ? globalThis : self);
