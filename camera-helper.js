// camera-helper.js - Modulo reutilizable de camara y compresion (Vanilla JS, sin async/await)
(function (contextoGlobal) {
  var CameraHelper = contextoGlobal.CameraHelper || {};

  var ANCHO_MAXIMO_DEFECTO = 800;
  var CALIDAD_JPEG_DEFECTO = 0.7;
  var TIPO_IMAGEN_DEFECTO = 'image/jpeg';

  var streamActivo = null;
  var modoActual = 'environment';

  function crearError(codigo, mensaje, causa) {
    var error = new Error(mensaje);
    error.codigo = codigo;
    if (causa) {
      error.causa = causa;
    }
    return error;
  }

  function etiquetaModo(modo) {
    return modo === 'user' ? 'Frontal' : 'Trasera';
  }

  function codigoDesdeErrorCamara(error) {
    if (!error) {
      return 'CAMARA_ERROR';
    }
    if (error.name === 'NotAllowedError' ||
        error.name === 'PermissionDeniedError' ||
        error.name === 'SecurityError') {
      return 'CAMARA_PERMISO_DENEGADO';
    }
    if (error.name === 'NotFoundError' ||
        error.name === 'DevicesNotFoundError') {
      return 'CAMARA_NO_DETECTADA';
    }
    if (error.name === 'NotReadableError' ||
        error.name === 'TrackStartError') {
      return 'CAMARA_EN_USO';
    }
    if (error.name === 'OverconstrainedError' ||
        error.name === 'ConstraintNotSatisfiedError') {
      return 'CAMARA_RESTRICCION';
    }
    return 'CAMARA_ERROR';
  }

  function traducirErrorCamara(error) {
    if (!error) {
      return 'Ocurrió un error inesperado al acceder a la cámara.';
    }
    switch (codigoDesdeErrorCamara(error)) {
      case 'CAMARA_PERMISO_DENEGADO':
        return 'Permiso de cámara denegado. Habilítalo en los ajustes del navegador para capturar la evidencia.';
      case 'CAMARA_NO_DETECTADA':
        return 'No se detectó una cámara disponible en este dispositivo.';
      case 'CAMARA_EN_USO':
        return 'La cámara está siendo usada por otra aplicación o no puede iniciarse en este momento.';
      case 'CAMARA_RESTRICCION':
        return 'Este dispositivo no soporta la cámara solicitada.';
      default:
        return 'No fue posible acceder a la cámara' +
          (error.message ? ': ' + error.message : '.');
    }
  }

  function consultarEstadoPermisoCamara() {
    if (typeof navigator === 'undefined' ||
        !navigator.permissions ||
        typeof navigator.permissions.query !== 'function') {
      return Promise.resolve('prompt');
    }

    try {
      return navigator.permissions.query({ name: 'camera' })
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

  function detenerCamara(videoEl) {
    var detuvo = false;

    if (streamActivo) {
      var pistas = typeof streamActivo.getTracks === 'function'
        ? streamActivo.getTracks()
        : [];
      pistas.forEach(function (track) {
        try {
          track.stop();
        } catch (error) {
          // Una pista ya cerrada no debe impedir apagar las demás.
        }
      });
      streamActivo = null;
      detuvo = true;
    }

    if (videoEl && 'srcObject' in videoEl) {
      try {
        videoEl.srcObject = null;
      } catch (error) {
        // El visor pudo haber sido removido del DOM.
      }
      videoEl.hidden = true;
    }

    return detuvo;
  }

  function iniciarCamara(modo, videoEl) {
    var modoSolicitado = modo === 'user' ? 'user' : 'environment';

    // En iOS no se puede abrir otro lente mientras el anterior sigue activo.
    detenerCamara(videoEl);

    if (typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return Promise.reject(crearError(
        'CAMARA_NO_SOPORTADA',
        'Este navegador no soporta el acceso a la cámara o la app no está bajo HTTPS.'
      ));
    }

    var restricciones = {
      video: { facingMode: { ideal: modoSolicitado } },
      audio: false
    };

    return navigator.mediaDevices.getUserMedia(restricciones)
      .then(function (stream) {
        streamActivo = stream;
        modoActual = modoSolicitado;

        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.hidden = false;

          var reproduccion = videoEl.play();
          if (reproduccion && typeof reproduccion.catch === 'function') {
            reproduccion.catch(function () {
              // El visor se mantiene con el stream; el usuario puede capturar cuando haya imagen.
            });
          }
        }

        return {
          stream: stream,
          modo: modoActual,
          etiqueta: etiquetaModo(modoActual)
        };
      })
      .catch(function (error) {
        detenerCamara(videoEl);
        if (error && error.codigo) {
          throw error;
        }
        throw crearError(
          codigoDesdeErrorCamara(error),
          traducirErrorCamara(error),
          error
        );
      });
  }

  function alternarCamara(videoEl) {
    var nuevoModo = modoActual === 'environment' ? 'user' : 'environment';
    return iniciarCamara(nuevoModo, videoEl);
  }

  function estimarBytesDesdeDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string') {
      return 0;
    }

    var partes = dataUrl.split(',');
    if (partes.length < 2) {
      return 0;
    }

    var base64 = partes[1];
    var relleno = (base64.match(/=+$/) || [''])[0].length;
    return Math.max(0, Math.round((base64.length * 3) / 4) - relleno);
  }

  function capturarYComprimir(videoEl, canvasEl, opcionesPersonalizadas) {
    var opciones = {
      anchoMaximo: ANCHO_MAXIMO_DEFECTO,
      calidad: CALIDAD_JPEG_DEFECTO,
      tipo: TIPO_IMAGEN_DEFECTO
    };

    if (opcionesPersonalizadas && typeof opcionesPersonalizadas === 'object') {
      Object.keys(opcionesPersonalizadas).forEach(function (clave) {
        opciones[clave] = opcionesPersonalizadas[clave];
      });
    }

    return new Promise(function (resolve, reject) {
      if (!videoEl) {
        reject(crearError('CAMARA_SIN_VISOR', 'No se encontró el visor de la cámara.'));
        return;
      }
      if (!canvasEl || typeof canvasEl.getContext !== 'function') {
        reject(crearError('CAMARA_SIN_CANVAS', 'No se encontró el canvas de compresión.'));
        return;
      }

      try {
        var anchoOriginal = Number(videoEl.videoWidth);
        var altoOriginal = Number(videoEl.videoHeight);

        if (!isFinite(anchoOriginal) || !isFinite(altoOriginal) ||
            anchoOriginal <= 0 || altoOriginal <= 0) {
          reject(crearError(
            'CAMARA_SIN_IMAGEN',
            'La cámara todavía no tiene imagen. Espera un momento y vuelve a capturar.'
          ));
          return;
        }

        var anchoMaximo = Number(opciones.anchoMaximo);
        if (!isFinite(anchoMaximo) || anchoMaximo <= 0) {
          anchoMaximo = ANCHO_MAXIMO_DEFECTO;
        }

        var escala = Math.min(1, anchoMaximo / anchoOriginal);
        var ancho = Math.max(1, Math.round(anchoOriginal * escala));
        var alto = Math.max(1, Math.round(altoOriginal * escala));

        canvasEl.width = ancho;
        canvasEl.height = alto;

        var contexto = canvasEl.getContext('2d');
        if (!contexto) {
          reject(crearError('CAMARA_CAPTURA_FALLIDA', 'No fue posible preparar el canvas de compresión.'));
          return;
        }

        contexto.drawImage(videoEl, 0, 0, ancho, alto);

        var dataUrl = canvasEl.toDataURL(opciones.tipo, opciones.calidad);
        if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/jpeg') !== 0) {
          reject(crearError('CAMARA_CAPTURA_FALLIDA', 'El navegador no pudo generar la imagen JPEG comprimida.'));
          return;
        }

        resolve({
          dataUrl: dataUrl,
          ancho: ancho,
          alto: alto,
          anchoOriginal: anchoOriginal,
          altoOriginal: altoOriginal,
          tipo: opciones.tipo,
          calidad: opciones.calidad,
          bytesAproximados: estimarBytesDesdeDataUrl(dataUrl)
        });
      } catch (error) {
        reject(crearError('CAMARA_CAPTURA_FALLIDA', 'No fue posible capturar y comprimir la evidencia.', error));
      }
    });
  }

  function capturarEvidencia(videoEl, canvasEl, opcionesPersonalizadas) {
    return capturarYComprimir(videoEl, canvasEl, opcionesPersonalizadas)
      .then(function (evidencia) {
        // La camara se libera inmediatamente despues de capturar la evidencia.
        detenerCamara(videoEl);
        return evidencia;
      });
  }

  function estaActiva() {
    return Boolean(streamActivo);
  }

  function obtenerModoActual() {
    return modoActual;
  }

  CameraHelper.ANCHO_MAXIMO_DEFECTO = ANCHO_MAXIMO_DEFECTO;
  CameraHelper.CALIDAD_JPEG_DEFECTO = CALIDAD_JPEG_DEFECTO;
  CameraHelper.consultarEstadoPermisoCamara = consultarEstadoPermisoCamara;
  CameraHelper.iniciarCamara = iniciarCamara;
  CameraHelper.alternarCamara = alternarCamara;
  CameraHelper.detenerCamara = detenerCamara;
  CameraHelper.detenerCamaraActiva = detenerCamara;
  CameraHelper.capturarYComprimir = capturarYComprimir;
  CameraHelper.capturarEvidencia = capturarEvidencia;
  CameraHelper.estimarBytesDesdeDataUrl = estimarBytesDesdeDataUrl;
  CameraHelper.estaActiva = estaActiva;
  CameraHelper.obtenerModoActual = obtenerModoActual;

  contextoGlobal.CameraHelper = CameraHelper;
})(typeof globalThis !== 'undefined' ? globalThis : window);
