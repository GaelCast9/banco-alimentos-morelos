// camera-helper.js - Camara y compresion reutilizable (Vanilla JS, sin async/await)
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

  function crearErrorCamara(error) {
    var nombre = error && error.name;
    var codigo = 'CAMARA_ERROR';
    var mensaje = 'No fue posible acceder a la cámara' +
      (error && error.message ? ': ' + error.message : '.');

    if (nombre === 'NotAllowedError' ||
        nombre === 'PermissionDeniedError' ||
        nombre === 'SecurityError') {
      codigo = 'CAMARA_PERMISO_DENEGADO';
      mensaje = 'Permiso de cámara denegado. Habilítalo en los ajustes del navegador.';
    } else if (nombre === 'NotFoundError' || nombre === 'DevicesNotFoundError') {
      codigo = 'CAMARA_NO_DETECTADA';
      mensaje = 'No se detectó una cámara disponible en este dispositivo.';
    } else if (nombre === 'NotReadableError' || nombre === 'TrackStartError') {
      codigo = 'CAMARA_EN_USO';
      mensaje = 'La cámara está siendo usada por otra aplicación o no puede iniciarse.';
    } else if (nombre === 'OverconstrainedError' ||
               nombre === 'ConstraintNotSatisfiedError') {
      codigo = 'CAMARA_RESTRICCION';
      mensaje = 'Este dispositivo no soporta la cámara solicitada.';
    }

    return crearError(codigo, mensaje, error);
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
    if (streamActivo) {
      streamActivo.getTracks().forEach(function (track) {
        try {
          track.stop();
        } catch (error) {
          // Una pista ya cerrada no impide apagar las demás.
        }
      });
      streamActivo = null;
    }

    if (videoEl) {
      videoEl.srcObject = null;
      videoEl.hidden = true;
    }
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
        'Este navegador no soporta la cámara o la app no está bajo HTTPS.'
      ));
    }

    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: modoSolicitado } },
      audio: false
    })
      .then(function (stream) {
        streamActivo = stream;
        modoActual = modoSolicitado;

        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.hidden = false;
          var reproduccion = videoEl.play();
          if (reproduccion && typeof reproduccion.catch === 'function') {
            reproduccion.catch(function () {
              // El visor conserva el stream aunque la reproducción se retrase.
            });
          }
        }

        return {
          stream: stream,
          modo: modoActual,
          etiqueta: modoActual === 'user' ? 'Frontal' : 'Trasera'
        };
      })
      .catch(function (error) {
        detenerCamara(videoEl);
        throw error && error.codigo ? error : crearErrorCamara(error);
      });
  }

  function alternarCamara(videoEl) {
    return iniciarCamara(modoActual === 'environment' ? 'user' : 'environment', videoEl);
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
    var opciones = Object.assign({
      anchoMaximo: ANCHO_MAXIMO_DEFECTO,
      calidad: CALIDAD_JPEG_DEFECTO,
      tipo: TIPO_IMAGEN_DEFECTO
    }, opcionesPersonalizadas || {});

    return new Promise(function (resolve, reject) {
      if (!videoEl) {
        reject(crearError('CAMARA_SIN_VISOR', 'No se encontró el visor de la cámara.'));
        return;
      }
      if (!canvasEl || typeof canvasEl.getContext !== 'function') {
        reject(crearError('CAMARA_SIN_CANVAS', 'No se encontró el canvas de compresión.'));
        return;
      }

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

      try {
        canvasEl.width = ancho;
        canvasEl.height = alto;
        var contexto = canvasEl.getContext('2d');
        contexto.drawImage(videoEl, 0, 0, ancho, alto);

        var dataUrl = canvasEl.toDataURL(opciones.tipo, opciones.calidad);
        if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/jpeg') !== 0) {
          reject(crearError('CAMARA_CAPTURA_FALLIDA', 'El navegador no pudo generar la imagen JPEG.'));
          return;
        }

        resolve({
          dataUrl: dataUrl,
          ancho: ancho,
          alto: alto,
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
        detenerCamara(videoEl);
        return evidencia;
      });
  }

  function estaActiva() {
    return Boolean(streamActivo);
  }

  CameraHelper.consultarEstadoPermisoCamara = consultarEstadoPermisoCamara;
  CameraHelper.iniciarCamara = iniciarCamara;
  CameraHelper.alternarCamara = alternarCamara;
  CameraHelper.detenerCamara = detenerCamara;
  CameraHelper.capturarYComprimir = capturarYComprimir;
  CameraHelper.capturarEvidencia = capturarEvidencia;
  CameraHelper.estaActiva = estaActiva;

  contextoGlobal.CameraHelper = CameraHelper;
})(typeof globalThis !== 'undefined' ? globalThis : window);
