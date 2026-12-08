// geo-helper.js - Geolocalizacion reutilizable (Vanilla JS, sin async/await)
(function (contextoGlobal) {
  var GeoHelper = contextoGlobal.GeoHelper || {};

  var RADIO_ANDEN_METROS = 150;
  var PRECISION_MAXIMA_METROS = 50;
  var UMBRAL_PRECISION_ALTA_METROS = 30;
  var LONGITUD_MINIMA_JUSTIFICACION = 10;
  var RADIO_TIERRA_METROS = 6371000;

  var OPCIONES_DEFECTO = {
    enableHighAccuracy: true,
    timeout: 10000,
    maximumAge: 0
  };

  function crearError(codigo, mensaje, causa) {
    var error = new Error(mensaje);
    error.codigo = codigo;
    if (causa) {
      error.causa = causa;
    }
    return error;
  }

  function crearErrorGeolocalizacion(error) {
    var mapa = {
      1: ['GEO_PERMISO_DENEGADO', 'Permiso de ubicación denegado. Usa el folio físico del Plan B.'],
      2: ['GEO_POSICION_NO_DISPONIBLE', 'No fue posible determinar tu ubicación. Usa el Plan B manual.'],
      3: ['GEO_TIMEOUT', 'Se agotó el tiempo de espera del GPS. Usa el Plan B manual.']
    };
    var datos = (error && mapa[error.code]) ||
      ['GEO_ERROR', 'Ocurrió un error inesperado al consultar la ubicación.'];
    return crearError(datos[0], datos[1], error);
  }

  function consultarEstadoPermisoGeo() {
    if (typeof navigator === 'undefined' ||
        !navigator.permissions ||
        typeof navigator.permissions.query !== 'function') {
      return Promise.resolve('prompt');
    }

    try {
      return navigator.permissions.query({ name: 'geolocation' })
        .then(function (resultado) {
          return resultado && resultado.state ? resultado.state : 'prompt';
        })
        .catch(function () {
          return 'prompt';
        });
    } catch (error) {
      return Promise.resolve('prompt');
    }
  }

  function obtenerUbicacionActual(opcionesPersonalizadas) {
    return new Promise(function (resolve, reject) {
      if (typeof navigator === 'undefined' ||
          !navigator.geolocation ||
          typeof navigator.geolocation.getCurrentPosition !== 'function') {
        reject(crearError('GEO_NO_SOPORTADO', 'Este navegador no soporta la API de Geolocalización.'));
        return;
      }

      var opciones = Object.assign({}, OPCIONES_DEFECTO, opcionesPersonalizadas || {});

      try {
        navigator.geolocation.getCurrentPosition(
          function (posicion) {
            var coords = posicion && posicion.coords;
            if (!coords ||
                coords.latitude == null || !isFinite(coords.latitude) ||
                coords.longitude == null || !isFinite(coords.longitude)) {
              reject(crearError('GEO_POSICION_INVALIDA', 'La ubicación recibida no contiene coordenadas válidas.'));
              return;
            }

            resolve({
              latitud: coords.latitude,
              longitud: coords.longitude,
              precisionMetros: coords.accuracy != null && isFinite(coords.accuracy)
                ? Math.round(coords.accuracy)
                : null,
              timestamp: posicion.timestamp
            });
          },
          function (error) {
            reject(crearErrorGeolocalizacion(error));
          },
          opciones
        );
      } catch (error) {
        reject(crearError('GEO_ERROR', 'No fue posible iniciar la consulta de ubicación.', error));
      }
    });
  }

  function aRadianes(grados) {
    return grados * (Math.PI / 180);
  }

  function calcularDistanciaMetros(lat1, lng1, lat2, lng2) {
    var latitud1 = Number(lat1);
    var longitud1 = Number(lng1);
    var latitud2 = Number(lat2);
    var longitud2 = Number(lng2);

    if (!isFinite(latitud1) || !isFinite(longitud1) ||
        !isFinite(latitud2) || !isFinite(longitud2)) {
      return null;
    }

    var diferenciaLatitud = aRadianes(latitud2 - latitud1);
    var diferenciaLongitud = aRadianes(longitud2 - longitud1);
    var a = Math.sin(diferenciaLatitud / 2) * Math.sin(diferenciaLatitud / 2) +
      Math.cos(aRadianes(latitud1)) * Math.cos(aRadianes(latitud2)) *
      Math.sin(diferenciaLongitud / 2) * Math.sin(diferenciaLongitud / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return Math.round(RADIO_TIERRA_METROS * c);
  }

  function describirPrecision(precisionMetros) {
    var precision = Number(precisionMetros);
    if (precisionMetros == null || !isFinite(precision)) {
      return 'Precisión desconocida';
    }
    return precision < UMBRAL_PRECISION_ALTA_METROS
      ? 'Precisión GPS Alta'
      : 'Ubicación Aproximada (Wi-Fi / IP)';
  }

  function validarLlegadaAnden(sucursal, opcionesPersonalizadas) {
    if (!sucursal ||
        sucursal.latitudAnden == null || !isFinite(Number(sucursal.latitudAnden)) ||
        sucursal.longitudAnden == null || !isFinite(Number(sucursal.longitudAnden))) {
      return Promise.reject(crearError(
        'SUCURSAL_INVALIDA',
        'La sucursal no tiene coordenadas de andén válidas.'
      ));
    }

    var latitudAnden = Number(sucursal.latitudAnden);
    var longitudAnden = Number(sucursal.longitudAnden);

    return obtenerUbicacionActual(opcionesPersonalizadas)
      .then(function (ubicacion) {
        var distanciaMetros = calcularDistanciaMetros(
          latitudAnden,
          longitudAnden,
          ubicacion.latitud,
          ubicacion.longitud
        );
        var base = {
          distanciaMetros: distanciaMetros,
          precisionMetros: ubicacion.precisionMetros,
          coordenadasAnden: {
            lat: ubicacion.latitud,
            lng: ubicacion.longitud,
            precisionMetros: ubicacion.precisionMetros
          },
          etiquetaPrecision: describirPrecision(ubicacion.precisionMetros)
        };

        if (ubicacion.precisionMetros == null ||
            !isFinite(Number(ubicacion.precisionMetros)) ||
            Number(ubicacion.precisionMetros) > PRECISION_MAXIMA_METROS) {
          return Object.assign(base, {
            validacionUbicacion: 'manual_anden',
            requiereJustificacion: false,
            requierePlanB: true,
            motivo: 'precision_insuficiente',
            mensaje: 'La precisión de ' +
              (ubicacion.precisionMetros == null ? 'la lectura' : ubicacion.precisionMetros + ' m') +
              ' supera el máximo de ' + PRECISION_MAXIMA_METROS +
              ' m. Usa el folio físico de acceso como Plan B.'
          });
        }

        if (distanciaMetros != null && distanciaMetros > RADIO_ANDEN_METROS) {
          return Object.assign(base, {
            validacionUbicacion: 'fuera_rango',
            requiereJustificacion: true,
            requierePlanB: false,
            motivo: 'fuera_de_rango',
            mensaje: 'La unidad está a ' + distanciaMetros +
              ' m del andén, fuera del radio de ' + RADIO_ANDEN_METROS + ' m.'
          });
        }

        return Object.assign(base, {
          validacionUbicacion: 'en_anden',
          requiereJustificacion: false,
          requierePlanB: false,
          motivo: 'dentro_de_rango',
          mensaje: 'Llegada validada dentro del radio del andén.'
        });
      })
      .catch(function (error) {
        return {
          validacionUbicacion: 'manual_anden',
          distanciaMetros: null,
          precisionMetros: null,
          coordenadasAnden: null,
          requiereJustificacion: false,
          requierePlanB: true,
          motivo: (error && error.codigo) || 'GEO_ERROR',
          etiquetaPrecision: 'Sin lectura GPS',
          mensaje: (error && error.message) ||
            'No fue posible validar la ubicación. Usa el Plan B manual con el folio físico.'
        };
      });
  }

  function validarPlanB(folioFisicoAnden) {
    if (typeof folioFisicoAnden !== 'string' || folioFisicoAnden.trim() === '') {
      return Promise.reject(crearError(
        'FOLIO_ANDEN_REQUERIDO',
        'Captura el folio físico de acceso a proveedores para usar el Plan B.'
      ));
    }

    return Promise.resolve({
      validacionUbicacion: 'manual_anden',
      folioFisicoAnden: folioFisicoAnden.trim(),
      requiereJustificacion: false,
      requierePlanB: false
    });
  }

  function validarJustificacion(justificacion) {
    var texto = typeof justificacion === 'string' ? justificacion.trim() : '';

    if (texto.length < LONGITUD_MINIMA_JUSTIFICACION) {
      return Promise.reject(crearError(
        'JUSTIFICACION_REQUERIDA',
        'Escribe una justificación de al menos ' + LONGITUD_MINIMA_JUSTIFICACION +
          ' caracteres para explicar la ubicación fuera de rango.'
      ));
    }

    return Promise.resolve({
      justificacionUbicacion: texto
    });
  }

  GeoHelper.consultarEstadoPermisoGeo = consultarEstadoPermisoGeo;
  GeoHelper.obtenerUbicacionActual = obtenerUbicacionActual;
  GeoHelper.validarLlegadaAnden = validarLlegadaAnden;
  GeoHelper.validarPlanB = validarPlanB;
  GeoHelper.validarJustificacion = validarJustificacion;

  contextoGlobal.GeoHelper = GeoHelper;
})(typeof globalThis !== 'undefined' ? globalThis : window);
