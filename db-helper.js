(function (contextoGlobal) {
  var DBHelper = contextoGlobal.DBHelper || {};

  var NOMBRE_DB = 'banco-alimentos-db';
  var VERSION_DB = 1;
  var ESTADOS_SYNC = ['en_carga', 'pendiente', 'sincronizado'];

  var ALMACEN_CADENAS = 'cadenas_tiendas';
  var ALMACEN_CATEGORIAS = 'categorias_alimento';
  var ALMACEN_OUTBOX = 'outbox_donaciones';
  var ALMACEN_BITACORA = 'bitacora_acopio';

  var CAMPOS_BORRADOR = [
    'idSucursal',
    'idRecolector',
    'timestampLlegada',
    'coordenadasAnden',
    'validacionUbicacion',
    'observacionesRecoleccion',
    'evidenciaFotoBase64',
    'folioFisicoAnden',
    'justificacionUbicacion',
    'confirmacionCadenaFrio'
  ];

  var CAMPOS_CIERRE = [
    'coordenadasAnden',
    'validacionUbicacion',
    'observacionesRecoleccion',
    'evidenciaFotoBase64',
    'folioFisicoAnden',
    'justificacionUbicacion',
    'confirmacionCadenaFrio',
    'timestampCierre'
  ];

  var CAMPOS_LOTE = [
    'idCategoria',
    'descripcionProducto',
    'cantidadCajas',
    'pesoBrutoKg',
    'pesoMermaKg',
    'pesoNetoAprovechableKg',
    'fechaCaducidad',
    'estadoSanitario'
  ];

  var conexionActiva = null;
  var aperturaEnCurso = null;

  function crearError(codigo, mensaje) {
    var error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  function normalizarError(error) {
    if (!error) {
      return crearError('TRANSACCION_FALLIDA', 'La transacción no pudo confirmarse.');
    }
    if (error.codigo) {
      return error;
    }
    if (error.name === 'QuotaExceededError') {
      var cuota = crearError('CUOTA_EXCEDIDA', 'No hay espacio suficiente en el almacenamiento local.');
      cuota.causa = error;
      return cuota;
    }
    if (error.name === 'ConstraintError') {
      var duplicado = crearError('REGISTRO_DUPLICADO', 'El registro ya existe.');
      duplicado.causa = error;
      return duplicado;
    }
    return error;
  }

  function esTexto(valor) {
    return typeof valor === 'string' && valor.trim() !== '';
  }

  function clonarDatos(valor) {
    if (typeof structuredClone === 'function') {
      return structuredClone(valor);
    }
    return JSON.parse(JSON.stringify(valor));
  }

  function generarIdentificador(prefijo) {
    var aleatorio;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      aleatorio = crypto.randomUUID();
    } else if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      aleatorio = Array.prototype.map.call(bytes, function (byte) {
        return ('0' + byte.toString(16)).slice(-2);
      }).join('');
    } else {
      aleatorio = Date.now().toString(16) + Math.random().toString(16).slice(2);
    }
    return prefijo + aleatorio;
  }

  function conexionVigente(db) {
    if (!db) {
      return false;
    }
    try {
      return db.objectStoreNames.length >= 0;
    } catch (error) {
      return false;
    }
  }

  function crearEsquema(db) {
    if (!db.objectStoreNames.contains(ALMACEN_CADENAS)) {
      db.createObjectStore(ALMACEN_CADENAS, { keyPath: 'idSucursal' });
    }

    if (!db.objectStoreNames.contains(ALMACEN_CATEGORIAS)) {
      db.createObjectStore(ALMACEN_CATEGORIAS, { keyPath: 'idCategoria' });
    }

    if (!db.objectStoreNames.contains(ALMACEN_OUTBOX)) {
      var outbox = db.createObjectStore(ALMACEN_OUTBOX, { keyPath: 'folioDonacion' });
      outbox.createIndex('estatusSync', 'estatusSync', { unique: false });
    }

    if (!db.objectStoreNames.contains(ALMACEN_BITACORA)) {
      db.createObjectStore(ALMACEN_BITACORA, { keyPath: 'folioDonacion' });
    }
  }

  function asegurarIndiceOutbox(transaccionActualizacion) {
    if (!transaccionActualizacion || !transaccionActualizacion.objectStore) {
      return;
    }
    if (!transaccionActualizacion.db.objectStoreNames.contains(ALMACEN_OUTBOX)) {
      return;
    }
    var outbox = transaccionActualizacion.objectStore(ALMACEN_OUTBOX);
    if (!outbox.indexNames.contains('estatusSync')) {
      outbox.createIndex('estatusSync', 'estatusSync', { unique: false });
    }
  }

  function abrirDB() {
    if (conexionVigente(conexionActiva)) {
      return Promise.resolve(conexionActiva);
    }
    conexionActiva = null;

    if (aperturaEnCurso) {
      return aperturaEnCurso;
    }

    aperturaEnCurso = new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') {
        aperturaEnCurso = null;
        reject(crearError('DB_NO_DISPONIBLE', 'IndexedDB no está disponible en este contexto.'));
        return;
      }

      var solicitud;
      try {
        solicitud = indexedDB.open(DBHelper.NOMBRE_DB || NOMBRE_DB, DBHelper.VERSION_DB || VERSION_DB);
      } catch (error) {
        aperturaEnCurso = null;
        reject(normalizarError(error));
        return;
      }

      var asentado = false;

      function rechazar(error) {
        if (asentado) {
          return;
        }
        asentado = true;
        aperturaEnCurso = null;
        reject(normalizarError(error));
      }

      solicitud.onupgradeneeded = function (evento) {
        var db = evento.target.result;
        crearEsquema(db);
        asegurarIndiceOutbox(evento.target.transaction);
      };

      solicitud.onsuccess = function (evento) {
        var db = evento.target.result;
        db.onversionchange = function () {
          db.close();
          if (conexionActiva === db) {
            conexionActiva = null;
          }
        };
        db.onclose = function () {
          if (conexionActiva === db) {
            conexionActiva = null;
          }
        };

        var cerrarNativo = db.close.bind(db);
        db.close = function () {
          if (conexionActiva === db) {
            conexionActiva = null;
          }
          return cerrarNativo();
        };

        if (asentado) {
          db.close();
          return;
        }

        asentado = true;
        conexionActiva = db;
        aperturaEnCurso = null;
        resolve(db);
      };

      solicitud.onerror = function () {
        rechazar(solicitud.error || crearError('DB_NO_DISPONIBLE', 'No se pudo abrir la base de datos.'));
      };

      solicitud.onblocked = function () {
        rechazar(crearError('DB_BLOQUEADA', 'Otra conexión impide abrir o actualizar la base de datos.'));
      };
    });

    return aperturaEnCurso;
  }

  function escribir(almacenes, trabajo) {
    return abrirDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaccion;
        var asentado = false;
        var valor;
        var motivo = null;

        function rechazar(error) {
          if (asentado) {
            return;
          }
          asentado = true;
          reject(normalizarError(error));
        }

        try {
          transaccion = db.transaction(almacenes, 'readwrite');
        } catch (error) {
          rechazar(error);
          return;
        }

        transaccion.oncomplete = function () {
          if (asentado) {
            return;
          }
          asentado = true;
          resolve(valor);
        };

        transaccion.onabort = function () {
          rechazar(motivo || transaccion.error || crearError('TRANSACCION_ABORTADA', 'La transacción fue abortada.'));
        };

        transaccion.onerror = function (evento) {
          if (evento && evento.stopPropagation) {
            evento.stopPropagation();
          }
          rechazar(motivo || transaccion.error || crearError('TRANSACCION_FALLIDA', 'La transacción falló.'));
        };

        function asignar(nuevoValor) {
          valor = nuevoValor;
        }

        function abortar(error) {
          motivo = error || motivo || crearError('TRANSACCION_ABORTADA', 'La transacción fue abortada.');
          try {
            transaccion.abort();
          } catch (errorAborto) {
            rechazar(motivo);
          }
        }

        try {
          trabajo(transaccion, asignar, abortar);
        } catch (error) {
          abortar(error);
        }
      });
    });
  }

  function leer(almacen, preparar) {
    return abrirDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaccion;
        var asentado = false;
        var valor;

        function rechazar(error) {
          if (asentado) {
            return;
          }
          asentado = true;
          reject(normalizarError(error));
        }

        try {
          transaccion = db.transaction(almacen, 'readonly');
        } catch (error) {
          rechazar(error);
          return;
        }

        transaccion.oncomplete = function () {
          if (asentado) {
            return;
          }
          asentado = true;
          resolve(valor);
        };

        transaccion.onabort = function () {
          rechazar(transaccion.error || crearError('TRANSACCION_ABORTADA', 'La lectura fue abortada.'));
        };

        transaccion.onerror = function (evento) {
          if (evento && evento.stopPropagation) {
            evento.stopPropagation();
          }
          rechazar(transaccion.error || crearError('TRANSACCION_FALLIDA', 'La lectura falló.'));
        };

        try {
          var peticion = preparar(transaccion.objectStore(almacen));
          peticion.onsuccess = function () {
            valor = peticion.result;
          };
        } catch (error) {
          try {
            transaccion.abort();
          } catch (errorAborto) {
            rechazar(error);
          }
        }
      });
    });
  }

  function validarCatalogo(registros, campoId, nombreAlmacen) {
    if (!Array.isArray(registros) || registros.length === 0) {
      return crearError('REGISTRO_INVALIDO', 'El catálogo de ' + nombreAlmacen + ' debe incluir registros válidos.');
    }

    var vistos = {};
    var indice;
    for (indice = 0; indice < registros.length; indice += 1) {
      var registro = registros[indice];
      if (!registro || typeof registro !== 'object' || !esTexto(registro[campoId])) {
        return crearError('REGISTRO_INVALIDO', 'Identificador inválido en ' + nombreAlmacen + '.');
      }
      if (vistos[registro[campoId]]) {
        return crearError('REGISTRO_INVALIDO', 'Identificador duplicado en ' + nombreAlmacen + ': ' + registro[campoId] + '.');
      }
      vistos[registro[campoId]] = true;
    }

    return null;
  }

  function guardarCatalogo(nombreAlmacen, registros, campoId) {
    var errorValidacion = validarCatalogo(registros, campoId, nombreAlmacen);
    if (errorValidacion) {
      return Promise.reject(errorValidacion);
    }

    return escribir([nombreAlmacen], function (transaccion, asignar) {
      var almacen = transaccion.objectStore(nombreAlmacen);
      almacen.clear();
      registros.forEach(function (registro) {
        almacen.put(registro);
      });
      asignar(registros.slice());
    });
  }

  function clavesNoPermitidas(cambios, permitidas) {
    if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) {
      return crearError('REGISTRO_INVALIDO', 'Los cambios deben ser un objeto.');
    }
    var claves = Object.keys(cambios);
    var indice;
    for (indice = 0; indice < claves.length; indice += 1) {
      if (permitidas.indexOf(claves[indice]) === -1) {
        return crearError('PROPIEDAD_NO_PERMITIDA', 'No se puede modificar la propiedad ' + claves[indice] + '.');
      }
    }
    return null;
  }

  function aplicarCambios(destino, cambios, permitidas) {
    permitidas.forEach(function (campo) {
      if (Object.prototype.hasOwnProperty.call(cambios, campo)) {
        destino[campo] = cambios[campo];
      }
    });
  }

  function exigirEstado(manifiesto, estadoEsperado) {
    if (!manifiesto) {
      return crearError('MANIFIESTO_NO_ENCONTRADO', 'No existe el manifiesto solicitado.');
    }
    if (manifiesto.estatusSync !== estadoEsperado) {
      return crearError(
        'ESTADO_INVALIDO',
        'El manifiesto está en ' + manifiesto.estatusSync + ' y esta operación requiere ' + estadoEsperado + '.'
      );
    }
    return null;
  }

  function modificarBorrador(folioDonacion, mutador) {
    if (!esTexto(folioDonacion)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'folioDonacion es obligatorio.'));
    }

    return escribir([ALMACEN_OUTBOX], function (transaccion, asignar, abortar) {
      var almacen = transaccion.objectStore(ALMACEN_OUTBOX);
      var peticion = almacen.get(folioDonacion);

      peticion.onsuccess = function () {
        try {
          var manifiesto = peticion.result;
          var errorEstado = exigirEstado(manifiesto, 'en_carga');
          if (errorEstado) {
            abortar(errorEstado);
            return;
          }

          mutador(manifiesto);
          var guardado = almacen.put(manifiesto);
          guardado.onsuccess = function () {
            asignar(manifiesto);
          };
        } catch (error) {
          abortar(error);
        }
      };
    });
  }

  function prepararLoteNuevo(lote) {
    if (!lote || typeof lote !== 'object' || Array.isArray(lote)) {
      throw crearError('REGISTRO_INVALIDO', 'El lote es inválido.');
    }
    if (!esTexto(lote.idCategoria)) {
      throw crearError('REGISTRO_INVALIDO', 'idCategoria es obligatorio en el lote.');
    }

    var idLote = lote.idLote || generarIdentificador('LOT-');
    if (!esTexto(idLote)) {
      throw crearError('REGISTRO_INVALIDO', 'idLote es inválido.');
    }

    return {
      idLote: idLote,
      idCategoria: lote.idCategoria,
      descripcionProducto: lote.descripcionProducto || '',
      cantidadCajas: Object.prototype.hasOwnProperty.call(lote, 'cantidadCajas') ? lote.cantidadCajas : null,
      pesoBrutoKg: Object.prototype.hasOwnProperty.call(lote, 'pesoBrutoKg') ? lote.pesoBrutoKg : null,
      pesoMermaKg: Object.prototype.hasOwnProperty.call(lote, 'pesoMermaKg') ? lote.pesoMermaKg : null,
      pesoNetoAprovechableKg: Object.prototype.hasOwnProperty.call(lote, 'pesoNetoAprovechableKg') ? lote.pesoNetoAprovechableKg : null,
      fechaCaducidad: lote.fechaCaducidad || '',
      estadoSanitario: lote.estadoSanitario || ''
    };
  }

  function buscarIndiceLote(lotes, idLote) {
    var indice;
    for (indice = 0; indice < lotes.length; indice += 1) {
      if (lotes[indice].idLote === idLote) {
        return indice;
      }
    }
    return -1;
  }

  function construirRegistroBitacora(manifiesto) {
    return {
      folioDonacion: manifiesto.folioDonacion,
      idSucursal: manifiesto.idSucursal,
      idRecolector: manifiesto.idRecolector,
      timestampCierre: manifiesto.timestampCierre,
      timestampSincronizacion: manifiesto.timestampSincronizacion,
      lotes: clonarDatos(manifiesto.lotes || [])
    };
  }

  function crearManifiesto(datosIniciales) {
    var datos = datosIniciales || {};
    if (!esTexto(datos.idSucursal)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idSucursal es obligatorio.'));
    }
    if (!esTexto(datos.idRecolector)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idRecolector es obligatorio.'));
    }
    if (datos.folioDonacion != null && !esTexto(datos.folioDonacion)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'folioDonacion es inválido.'));
    }

    var folioDonacion = esTexto(datos.folioDonacion) ? datos.folioDonacion : generarIdentificador('MAN-');
    var manifiesto = {
      folioDonacion: folioDonacion,
      idSucursal: datos.idSucursal,
      idRecolector: datos.idRecolector,
      timestampLlegada: esTexto(datos.timestampLlegada) ? datos.timestampLlegada : new Date().toISOString(),
      timestampCierre: null,
      coordenadasAnden: null,
      validacionUbicacion: null,
      lotes: [],
      observacionesRecoleccion: '',
      evidenciaFotoBase64: '',
      estatusSync: 'en_carga',
      folioFisicoAnden: '',
      justificacionUbicacion: '',
      confirmacionCadenaFrio: null,
      timestampSincronizacion: null
    };

    return escribir([ALMACEN_OUTBOX], function (transaccion, asignar, abortar) {
      var almacen = transaccion.objectStore(ALMACEN_OUTBOX);
      var peticion;
      try {
        peticion = almacen.add(manifiesto);
      } catch (error) {
        abortar(error);
        return;
      }

      peticion.onsuccess = function () {
        asignar(manifiesto);
      };

      peticion.onerror = function (evento) {
        evento.preventDefault();
        if (evento.stopPropagation) {
          evento.stopPropagation();
        }
        if (peticion.error && peticion.error.name === 'ConstraintError') {
          abortar(crearError('FOLIO_DUPLICADO', 'Ya existe un manifiesto con el folio ' + folioDonacion + '.'));
          return;
        }
        abortar(peticion.error || crearError('TRANSACCION_FALLIDA', 'No se pudo crear el manifiesto.'));
      };
    });
  }

  function actualizarBorrador(folioDonacion, cambios) {
    var errorClaves = clavesNoPermitidas(cambios, CAMPOS_BORRADOR);
    if (errorClaves) {
      return Promise.reject(errorClaves);
    }

    return modificarBorrador(folioDonacion, function (manifiesto) {
      aplicarCambios(manifiesto, cambios, CAMPOS_BORRADOR);
    });
  }

  function agregarLote(folioDonacion, lote) {
    var loteNuevo;
    try {
      loteNuevo = prepararLoteNuevo(lote);
    } catch (error) {
      return Promise.reject(error);
    }

    return modificarBorrador(folioDonacion, function (manifiesto) {
      if (buscarIndiceLote(manifiesto.lotes, loteNuevo.idLote) !== -1) {
        throw crearError('LOTE_DUPLICADO', 'El lote ' + loteNuevo.idLote + ' ya existe en el manifiesto.');
      }
      manifiesto.lotes.push(loteNuevo);
    });
  }

  function actualizarLote(folioDonacion, idLote, cambios) {
    if (!esTexto(idLote)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idLote es obligatorio.'));
    }
    var errorClaves = clavesNoPermitidas(cambios, CAMPOS_LOTE);
    if (errorClaves) {
      return Promise.reject(errorClaves);
    }

    return modificarBorrador(folioDonacion, function (manifiesto) {
      var indice = buscarIndiceLote(manifiesto.lotes, idLote);
      if (indice === -1) {
        throw crearError('LOTE_NO_ENCONTRADO', 'El lote ' + idLote + ' no está en el manifiesto.');
      }
      aplicarCambios(manifiesto.lotes[indice], cambios, CAMPOS_LOTE);
    });
  }

  function eliminarLote(folioDonacion, idLote) {
    if (!esTexto(idLote)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idLote es obligatorio.'));
    }

    return modificarBorrador(folioDonacion, function (manifiesto) {
      var indice = buscarIndiceLote(manifiesto.lotes, idLote);
      if (indice === -1) {
        throw crearError('LOTE_NO_ENCONTRADO', 'El lote ' + idLote + ' no está en el manifiesto.');
      }
      manifiesto.lotes.splice(indice, 1);
    });
  }

  function cerrarManifiesto(folioDonacion, datosCierre) {
    var datos = datosCierre || {};
    var errorClaves = clavesNoPermitidas(datos, CAMPOS_CIERRE);
    if (errorClaves) {
      return Promise.reject(errorClaves);
    }

    return modificarBorrador(folioDonacion, function (manifiesto) {
      aplicarCambios(manifiesto, datos, CAMPOS_CIERRE);
      if (!esTexto(manifiesto.timestampCierre)) {
        manifiesto.timestampCierre = new Date().toISOString();
      }
      manifiesto.estatusSync = 'pendiente';
    });
  }

  function obtenerManifiesto(folioDonacion) {
    if (!esTexto(folioDonacion)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'folioDonacion es obligatorio.'));
    }
    return leer(ALMACEN_OUTBOX, function (almacen) {
      return almacen.get(folioDonacion);
    }).then(function (manifiesto) {
      return manifiesto || null;
    });
  }

  function obtenerManifiestos() {
    return leer(ALMACEN_OUTBOX, function (almacen) {
      return almacen.getAll();
    });
  }

  function obtenerManifiestosPorEstado(estatusSync) {
    if (ESTADOS_SYNC.indexOf(estatusSync) === -1) {
      return Promise.reject(crearError('ESTADO_INVALIDO', 'El estado ' + estatusSync + ' no está permitido.'));
    }
    return leer(ALMACEN_OUTBOX, function (almacen) {
      return almacen.index('estatusSync').getAll(estatusSync);
    });
  }

  function obtenerBorradores() {
    return obtenerManifiestosPorEstado('en_carga');
  }

  function obtenerPendientes() {
    return obtenerManifiestosPorEstado('pendiente');
  }

  function obtenerSincronizados() {
    return obtenerManifiestosPorEstado('sincronizado');
  }

  function normalizarManifiestoImportado(datos) {
    var lotes = Array.isArray(datos.lotes) ? datos.lotes.map(function (lote, indice) {
      var numero = indice + 1;
      var idLote = lote && esTexto(lote.idLote)
        ? lote.idLote
        : 'LOT-' + (numero < 10 ? '0' + numero : String(numero));

      return {
        idLote: idLote,
        idCategoria: lote && lote.idCategoria ? lote.idCategoria : '',
        descripcionProducto: lote && lote.descripcionProducto ? lote.descripcionProducto : '',
        cantidadCajas: lote && Object.prototype.hasOwnProperty.call(lote, 'cantidadCajas') ? lote.cantidadCajas : null,
        pesoBrutoKg: lote && Object.prototype.hasOwnProperty.call(lote, 'pesoBrutoKg') ? lote.pesoBrutoKg : null,
        pesoMermaKg: lote && Object.prototype.hasOwnProperty.call(lote, 'pesoMermaKg') ? lote.pesoMermaKg : null,
        pesoNetoAprovechableKg: lote && Object.prototype.hasOwnProperty.call(lote, 'pesoNetoAprovechableKg') ? lote.pesoNetoAprovechableKg : null,
        fechaCaducidad: lote && lote.fechaCaducidad ? lote.fechaCaducidad : '',
        estadoSanitario: lote && lote.estadoSanitario ? lote.estadoSanitario : ''
      };
    }) : [];

    return {
      folioDonacion: datos.folioDonacion,
      idSucursal: datos.idSucursal,
      idRecolector: datos.idRecolector,
      timestampLlegada: esTexto(datos.timestampLlegada) ? datos.timestampLlegada : null,
      timestampCierre: esTexto(datos.timestampCierre) ? datos.timestampCierre : null,
      coordenadasAnden: datos.coordenadasAnden || null,
      validacionUbicacion: datos.validacionUbicacion || null,
      lotes: lotes,
      observacionesRecoleccion: datos.observacionesRecoleccion || '',
      evidenciaFotoBase64: datos.evidenciaFotoBase64 || '',
      estatusSync: 'sincronizado',
      folioFisicoAnden: datos.folioFisicoAnden || '',
      justificacionUbicacion: datos.justificacionUbicacion || '',
      confirmacionCadenaFrio: Object.prototype.hasOwnProperty.call(datos, 'confirmacionCadenaFrio') ? datos.confirmacionCadenaFrio : null,
      timestampSincronizacion: esTexto(datos.timestampSincronizacion) ? datos.timestampSincronizacion : new Date().toISOString()
    };
  }

  function importarManifiestosSincronizados(manifiestos) {
    if (!Array.isArray(manifiestos)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'La lista de manifiestos a importar es inválida.'));
    }

    var candidatos = manifiestos.filter(function (manifiesto) {
      return manifiesto && manifiesto.estatusSync === 'sincronizado';
    });

    return escribir([ALMACEN_OUTBOX, ALMACEN_BITACORA], function (transaccion, asignar) {
      var almacen = transaccion.objectStore(ALMACEN_OUTBOX);
      var bitacora = transaccion.objectStore(ALMACEN_BITACORA);
      var resultado = { importados: 0, omitidos: 0, invalidos: 0 };
      asignar(resultado);

      candidatos.forEach(function (datos) {
        if (!esTexto(datos.folioDonacion) || !esTexto(datos.idSucursal) || !esTexto(datos.idRecolector)) {
          resultado.invalidos += 1;
          return;
        }

        var peticion = almacen.get(datos.folioDonacion);
        peticion.onsuccess = function () {
          if (peticion.result) {
            resultado.omitidos += 1;
            return;
          }

          var normalizado = normalizarManifiestoImportado(datos);
          var guardado = almacen.put(normalizado);
          guardado.onsuccess = function () {
            bitacora.put(construirRegistroBitacora(normalizado));
            resultado.importados += 1;
          };
        };
      });
    });
  }

  function marcarManifiestoSincronizado(folioDonacion) {
    if (!esTexto(folioDonacion)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'folioDonacion es obligatorio.'));
    }

    return escribir([ALMACEN_OUTBOX, ALMACEN_BITACORA], function (transaccion, asignar, abortar) {
      var outbox = transaccion.objectStore(ALMACEN_OUTBOX);
      var bitacora = transaccion.objectStore(ALMACEN_BITACORA);
      var peticionManifiesto = outbox.get(folioDonacion);

      peticionManifiesto.onsuccess = function () {
        var manifiesto = peticionManifiesto.result;
        if (!manifiesto) {
          abortar(crearError('MANIFIESTO_NO_ENCONTRADO', 'No existe el manifiesto solicitado.'));
          return;
        }

        var peticionBitacora = bitacora.get(folioDonacion);
        peticionBitacora.onsuccess = function () {
          try {
            var registro = peticionBitacora.result;

            if (manifiesto.estatusSync === 'sincronizado') {
              if (registro && registro.timestampSincronizacion === manifiesto.timestampSincronizacion) {
                asignar({
                  idempotente: true,
                  manifiesto: manifiesto,
                  registro: registro
                });
                return;
              }
              abortar(crearError(
                'INCONSISTENCIA_BITACORA',
                'El manifiesto sincronizado no coincide con bitacora_acopio.'
              ));
              return;
            }

            if (manifiesto.estatusSync !== 'pendiente') {
              abortar(crearError(
                'ESTADO_INVALIDO',
                'Solo un manifiesto pendiente puede marcarse como sincronizado.'
              ));
              return;
            }

            if (registro) {
              abortar(crearError(
                'INCONSISTENCIA_BITACORA',
                'Ya existe bitácora para un manifiesto que todavía está pendiente.'
              ));
              return;
            }

            manifiesto.estatusSync = 'sincronizado';
            manifiesto.timestampSincronizacion = new Date().toISOString();
            var nuevoRegistro = construirRegistroBitacora(manifiesto);
            var guardado = outbox.put(manifiesto);

            guardado.onsuccess = function () {
              var insercion;
              try {
                insercion = bitacora.add(nuevoRegistro);
              } catch (errorInsercion) {
                abortar(errorInsercion);
                return;
              }

              insercion.onsuccess = function () {
                asignar({
                  idempotente: false,
                  manifiesto: manifiesto,
                  registro: nuevoRegistro
                });
              };

              insercion.onerror = function (evento) {
                evento.preventDefault();
                if (evento.stopPropagation) {
                  evento.stopPropagation();
                }
                abortar(insercion.error || crearError('TRANSACCION_FALLIDA', 'No se pudo escribir la bitácora.'));
              };
            };
          } catch (error) {
            abortar(error);
          }
        };
      };
    });
  }

  function obtenerBitacoraAcopio() {
    return leer(ALMACEN_BITACORA, function (almacen) {
      return almacen.getAll();
    });
  }

  function obtenerRegistroAcopio(folioDonacion) {
    if (!esTexto(folioDonacion)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'folioDonacion es obligatorio.'));
    }
    return leer(ALMACEN_BITACORA, function (almacen) {
      return almacen.get(folioDonacion);
    }).then(function (registro) {
      return registro || null;
    });
  }

  function guardarCadenasTiendas(cadenas) {
    return guardarCatalogo(ALMACEN_CADENAS, cadenas, 'idSucursal');
  }

  function obtenerCadenasTiendas() {
    return leer(ALMACEN_CADENAS, function (almacen) {
      return almacen.getAll();
    });
  }

  function obtenerCadenaTienda(idSucursal) {
    if (!esTexto(idSucursal)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idSucursal es obligatorio.'));
    }
    return leer(ALMACEN_CADENAS, function (almacen) {
      return almacen.get(idSucursal);
    }).then(function (cadena) {
      return cadena || null;
    });
  }

  function guardarCategoriasAlimento(categorias) {
    return guardarCatalogo(ALMACEN_CATEGORIAS, categorias, 'idCategoria');
  }

  function obtenerCategoriasAlimento() {
    return leer(ALMACEN_CATEGORIAS, function (almacen) {
      return almacen.getAll();
    });
  }

  function obtenerCategoriaAlimento(idCategoria) {
    if (!esTexto(idCategoria)) {
      return Promise.reject(crearError('REGISTRO_INVALIDO', 'idCategoria es obligatorio.'));
    }
    return leer(ALMACEN_CATEGORIAS, function (almacen) {
      return almacen.get(idCategoria);
    }).then(function (categoria) {
      return categoria || null;
    });
  }

  DBHelper.NOMBRE_DB = NOMBRE_DB;
  DBHelper.VERSION_DB = VERSION_DB;
  DBHelper.ESTADOS_SYNC = ESTADOS_SYNC.slice();
  DBHelper.abrirDB = abrirDB;
  DBHelper.guardarCadenasTiendas = guardarCadenasTiendas;
  DBHelper.obtenerCadenasTiendas = obtenerCadenasTiendas;
  DBHelper.obtenerCadenaTienda = obtenerCadenaTienda;
  DBHelper.guardarCategoriasAlimento = guardarCategoriasAlimento;
  DBHelper.obtenerCategoriasAlimento = obtenerCategoriasAlimento;
  DBHelper.obtenerCategoriaAlimento = obtenerCategoriaAlimento;
  DBHelper.crearManifiesto = crearManifiesto;
  DBHelper.actualizarBorrador = actualizarBorrador;
  DBHelper.agregarLote = agregarLote;
  DBHelper.actualizarLote = actualizarLote;
  DBHelper.eliminarLote = eliminarLote;
  DBHelper.cerrarManifiesto = cerrarManifiesto;
  DBHelper.obtenerManifiesto = obtenerManifiesto;
  DBHelper.obtenerManifiestos = obtenerManifiestos;
  DBHelper.obtenerManifiestosPorEstado = obtenerManifiestosPorEstado;
  DBHelper.obtenerBorradores = obtenerBorradores;
  DBHelper.obtenerPendientes = obtenerPendientes;
  DBHelper.obtenerSincronizados = obtenerSincronizados;
  DBHelper.importarManifiestosSincronizados = importarManifiestosSincronizados;
  DBHelper.marcarManifiestoSincronizado = marcarManifiestoSincronizado;
  DBHelper.obtenerBitacoraAcopio = obtenerBitacoraAcopio;
  DBHelper.obtenerRegistroAcopio = obtenerRegistroAcopio;

  contextoGlobal.DBHelper = DBHelper;
})(typeof globalThis !== 'undefined' ? globalThis : self);
