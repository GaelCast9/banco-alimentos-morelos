// reglas-negocio.js - Motor de reglas sanitarias y de negocio (Vanilla JS, sin async/await)
// No usa DOM, red, IndexedDB ni hardware: solo recibe datos y devuelve resultados.
// Puede cargarse desde la pagina o desde un Service Worker con importScripts.
(function (contextoGlobal) {
  var ReglasNegocio = contextoGlobal.ReglasNegocio || {};

  var MS_POR_DIA = 24 * 60 * 60 * 1000;
  var UMBRAL_MERMA_EVIDENCIA_PCT = 15;
  var LONGITUD_MINIMA_OBSERVACION = 10;
  var LONGITUD_MINIMA_JUSTIFICACION = 10;
  var LONGITUD_MAXIMA_DESCRIPCION = 120;
  var PESO_MAXIMO_LOTE_KG = 2000;
  var CAJAS_MAXIMAS_LOTE = 500;
  var VALIDACIONES_UBICACION = ['en_anden', 'fuera_rango', 'manual_anden'];

  // Estados sanitarios que se guardan en lote.estadoSanitario y su color de semaforo.
  var ESTADOS_SANITARIOS = {
    apto: {
      semaforo: 'verde',
      etiqueta: 'Apto para distribución',
      aprovechable: true
    },
    consumo_inmediato: {
      semaforo: 'amarillo',
      etiqueta: 'Consumo inmediato',
      aprovechable: true
    },
    no_apto_caducado: {
      semaforo: 'rojo',
      etiqueta: 'No apto: producto caducado',
      aprovechable: false
    },
    no_apto_cadena_frio: {
      semaforo: 'rojo',
      etiqueta: 'No apto: cadena de frío no confirmada',
      aprovechable: false
    }
  };

  var ESTADO_SIN_CLASIFICAR = {
    semaforo: 'sin_clasificar',
    etiqueta: 'Sin clasificar',
    aprovechable: true
  };

  var ESTADO_NO_APTO_GENERICO = {
    semaforo: 'rojo',
    etiqueta: 'No apto para consumo',
    aprovechable: false
  };

  function crearError(codigo, mensaje, campo) {
    return {
      codigo: codigo,
      mensaje: mensaje,
      campo: campo || null
    };
  }

  function esTexto(valor) {
    return typeof valor === 'string' && valor.trim() !== '';
  }

  function textoLimpio(valor) {
    return typeof valor === 'string' ? valor.trim() : '';
  }

  function redondear(valor) {
    return Math.round(valor * 100) / 100;
  }

  function convertirNumero(valor) {
    if (typeof valor === 'number') {
      return valor;
    }
    if (typeof valor !== 'string' || valor.trim() === '') {
      return NaN;
    }
    return Number(valor.trim());
  }

  function numeroSeguro(valor) {
    var numero = convertirNumero(valor);
    return isFinite(numero) ? numero : 0;
  }

  function indexarPor(registros, campo) {
    var mapa = {};
    (Array.isArray(registros) ? registros : []).forEach(function (registro) {
      if (registro && esTexto(registro[campo])) {
        mapa[registro[campo]] = registro;
      }
    });
    return mapa;
  }

  // Convierte 'AAAA-MM-DD' en partes numericas validas o devuelve null.
  function parsearFecha(texto) {
    if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
      return null;
    }
    var anio = Number(texto.slice(0, 4));
    var mes = Number(texto.slice(5, 7));
    var dia = Number(texto.slice(8, 10));
    var fecha = new Date(Date.UTC(anio, mes - 1, dia));

    if (fecha.getUTCFullYear() !== anio ||
        fecha.getUTCMonth() !== mes - 1 ||
        fecha.getUTCDate() !== dia) {
      return null;
    }
    return { anio: anio, mes: mes, dia: dia };
  }

  // Dias completos entre hoy (fecha local del dispositivo) y la caducidad.
  // Negativo: caducado. Cero: caduca hoy.
  function calcularDiasRestantes(fechaCaducidad, hoy) {
    var partes = parsearFecha(fechaCaducidad);
    if (!partes) {
      return null;
    }
    var referencia = hoy instanceof Date && !isNaN(hoy.getTime()) ? hoy : new Date();
    var utcCaducidad = Date.UTC(partes.anio, partes.mes - 1, partes.dia);
    var utcHoy = Date.UTC(referencia.getFullYear(), referencia.getMonth(), referencia.getDate());
    return Math.round((utcCaducidad - utcHoy) / MS_POR_DIA);
  }

  function obtenerInfoEstado(estadoSanitario) {
    if (Object.prototype.hasOwnProperty.call(ESTADOS_SANITARIOS, estadoSanitario)) {
      return ESTADOS_SANITARIOS[estadoSanitario];
    }
    if (typeof estadoSanitario === 'string' && estadoSanitario.indexOf('no_apto') === 0) {
      return ESTADO_NO_APTO_GENERICO;
    }
    return ESTADO_SIN_CLASIFICAR;
  }

  // RN-04: la cadena de frio se exige cuando la categoria requiere refrigeracion.
  function requiereCadenaFrio(categoria) {
    return Boolean(categoria && categoria.requiereRefrigeracion === true);
  }

  function describirDias(dias) {
    if (dias === 0) {
      return 'Caduca hoy';
    }
    if (dias === 1) {
      return 'Caduca mañana';
    }
    return 'Caduca en ' + dias + ' días';
  }

  // RN-02: semaforo de caducidad.
  // datos: { fechaCaducidad, categoria, cadenaFrioConfirmada, hoy }
  function clasificarSemaforo(datos) {
    var entrada = datos || {};
    var categoria = entrada.categoria || null;
    var dias = calcularDiasRestantes(entrada.fechaCaducidad, entrada.hoy);

    if (dias === null) {
      return null;
    }

    var minimos = Number(categoria && categoria.diasMinimosVigencia);
    if (!isFinite(minimos) || minimos < 0) {
      minimos = 0;
    }

    var estadoSanitario;
    var motivo;

    if (dias < 0) {
      estadoSanitario = 'no_apto_caducado';
      motivo = 'Caducó hace ' + Math.abs(dias) + (Math.abs(dias) === 1 ? ' día' : ' días') +
        '. Todo el lote se registra como merma.';
    } else if (requiereCadenaFrio(categoria) && entrada.cadenaFrioConfirmada !== true) {
      estadoSanitario = 'no_apto_cadena_frio';
      motivo = 'La categoría requiere refrigeración y no se confirmó la cadena de frío. ' +
        'Todo el lote se registra como merma.';
    } else if (dias < minimos) {
      estadoSanitario = 'consumo_inmediato';
      motivo = describirDias(dias) + '; la categoría exige ' + minimos +
        (minimos === 1 ? ' día' : ' días') + ' de vigencia para distribución normal.';
    } else {
      estadoSanitario = 'apto';
      motivo = describirDias(dias) + ' (mínimo de la categoría: ' + minimos +
        (minimos === 1 ? ' día' : ' días') + ').';
    }

    var info = ESTADOS_SANITARIOS[estadoSanitario];
    return {
      estadoSanitario: estadoSanitario,
      semaforo: info.semaforo,
      etiqueta: info.etiqueta,
      aprovechable: info.aprovechable,
      diasRestantes: dias,
      diasMinimosVigencia: minimos,
      motivo: motivo
    };
  }

  // RN-03: peso neto aprovechable = peso bruto - merma declarada.
  // Si el estado sanitario no es aprovechable, todo el peso bruto es merma.
  // Devuelve null si los pesos no son validos.
  function calcularPesos(pesoBrutoKg, pesoMermaKg, estadoSanitario) {
    var bruto = convertirNumero(pesoBrutoKg);
    var merma = convertirNumero(pesoMermaKg);

    if (!isFinite(bruto) || bruto <= 0 || bruto > PESO_MAXIMO_LOTE_KG) {
      return null;
    }
    if (!isFinite(merma) || merma < 0 || merma > bruto) {
      return null;
    }

    bruto = redondear(bruto);
    merma = redondear(merma);
    var mermaDeclaradaKg = merma;
    var mermaTotal = !obtenerInfoEstado(estadoSanitario).aprovechable;

    if (mermaTotal) {
      merma = bruto;
    }

    var neto = redondear(bruto - merma);
    if (neto < 0) {
      neto = 0;
    }

    return {
      pesoBrutoKg: bruto,
      pesoMermaKg: merma,
      pesoNetoAprovechableKg: neto,
      mermaDeclaradaKg: mermaDeclaradaKg,
      porcentajeMerma: redondear((merma / bruto) * 100),
      mermaTotal: mermaTotal
    };
  }

  // Valida los datos capturados de un lote. Devuelve un arreglo de errores.
  function validarEntradaLote(entrada, categoria) {
    var errores = [];
    var datos = entrada || {};

    if (!esTexto(datos.idCategoria)) {
      errores.push(crearError('CATEGORIA_REQUERIDA', 'Selecciona la categoría de alimento.', 'idCategoria'));
    } else if (!categoria) {
      errores.push(crearError('CATEGORIA_NO_ENCONTRADA', 'La categoría seleccionada no está en el catálogo.', 'idCategoria'));
    }

    var descripcion = textoLimpio(datos.descripcionProducto);
    if (!descripcion) {
      errores.push(crearError('DESCRIPCION_REQUERIDA', 'Escribe la descripción del producto.', 'descripcionProducto'));
    } else if (descripcion.length > LONGITUD_MAXIMA_DESCRIPCION) {
      errores.push(crearError(
        'DESCRIPCION_LARGA',
        'La descripción admite máximo ' + LONGITUD_MAXIMA_DESCRIPCION + ' caracteres.',
        'descripcionProducto'
      ));
    }

    var cajas = convertirNumero(datos.cantidadCajas);
    if (!isFinite(cajas) || cajas < 1 || cajas > CAJAS_MAXIMAS_LOTE || Math.floor(cajas) !== cajas) {
      errores.push(crearError(
        'CAJAS_INVALIDAS',
        'Las cajas deben ser un número entero entre 1 y ' + CAJAS_MAXIMAS_LOTE + '.',
        'cantidadCajas'
      ));
    }

    if (!esTexto(datos.fechaCaducidad)) {
      errores.push(crearError('CADUCIDAD_REQUERIDA', 'Captura la fecha de caducidad.', 'fechaCaducidad'));
    } else if (!parsearFecha(datos.fechaCaducidad)) {
      errores.push(crearError('CADUCIDAD_INVALIDA', 'La fecha de caducidad no es válida.', 'fechaCaducidad'));
    }

    var bruto = convertirNumero(datos.pesoBrutoKg);
    if (!isFinite(bruto) || bruto <= 0) {
      errores.push(crearError('PESO_BRUTO_INVALIDO', 'El peso bruto debe ser mayor a 0 kg.', 'pesoBrutoKg'));
    } else if (bruto > PESO_MAXIMO_LOTE_KG) {
      errores.push(crearError(
        'PESO_BRUTO_EXCESIVO',
        'El peso bruto de un lote no puede superar ' + PESO_MAXIMO_LOTE_KG + ' kg.',
        'pesoBrutoKg'
      ));
    }

    var merma = convertirNumero(datos.pesoMermaKg);
    if (!isFinite(merma) || merma < 0) {
      errores.push(crearError('PESO_MERMA_INVALIDO', 'La merma debe ser 0 kg o más.', 'pesoMermaKg'));
    } else if (isFinite(bruto) && bruto > 0 && merma > bruto) {
      errores.push(crearError('MERMA_MAYOR_A_BRUTO', 'La merma no puede ser mayor que el peso bruto.', 'pesoMermaKg'));
    }

    return errores;
  }

  // Aplica RN-02, RN-03 y RN-04 y construye el lote listo para DBHelper.agregarLote.
  function evaluarLote(entrada, categoria, opciones) {
    var datos = entrada || {};
    var configuracion = opciones || {};
    var errores = validarEntradaLote(datos, categoria);

    if (errores.length) {
      return { valido: false, errores: errores, lote: null, clasificacion: null, pesos: null };
    }

    var clasificacion = clasificarSemaforo({
      fechaCaducidad: datos.fechaCaducidad,
      categoria: categoria,
      cadenaFrioConfirmada: datos.cadenaFrioConfirmada === true,
      hoy: configuracion.hoy
    });
    var pesos = calcularPesos(datos.pesoBrutoKg, datos.pesoMermaKg, clasificacion.estadoSanitario);

    return {
      valido: true,
      errores: [],
      clasificacion: clasificacion,
      pesos: pesos,
      lote: {
        idCategoria: datos.idCategoria,
        descripcionProducto: textoLimpio(datos.descripcionProducto),
        cantidadCajas: convertirNumero(datos.cantidadCajas),
        pesoBrutoKg: pesos.pesoBrutoKg,
        pesoMermaKg: pesos.pesoMermaKg,
        pesoNetoAprovechableKg: pesos.pesoNetoAprovechableKg,
        fechaCaducidad: datos.fechaCaducidad,
        estadoSanitario: clasificacion.estadoSanitario
      }
    };
  }

  function nuevoConteoSemaforo() {
    return { verde: 0, amarillo: 0, rojo: 0, sin_clasificar: 0 };
  }

  function netoDeLote(lote) {
    var neto = convertirNumero(lote.pesoNetoAprovechableKg);
    if (isFinite(neto)) {
      return neto;
    }
    return Math.max(numeroSeguro(lote.pesoBrutoKg) - numeroSeguro(lote.pesoMermaKg), 0);
  }

  // Totales de los lotes de un manifiesto.
  function resumirLotes(lotes) {
    var lista = Array.isArray(lotes) ? lotes : [];
    var resumen = {
      totalLotes: 0,
      totalCajas: 0,
      pesoBrutoKg: 0,
      pesoMermaKg: 0,
      pesoNetoAprovechableKg: 0,
      porcentajeMerma: 0,
      porSemaforo: nuevoConteoSemaforo()
    };

    lista.forEach(function (lote) {
      if (!lote) {
        return;
      }
      resumen.totalLotes += 1;
      resumen.totalCajas += numeroSeguro(lote.cantidadCajas);
      resumen.pesoBrutoKg += numeroSeguro(lote.pesoBrutoKg);
      resumen.pesoMermaKg += numeroSeguro(lote.pesoMermaKg);
      resumen.pesoNetoAprovechableKg += netoDeLote(lote);
      resumen.porSemaforo[obtenerInfoEstado(lote.estadoSanitario).semaforo] += 1;
    });

    resumen.pesoBrutoKg = redondear(resumen.pesoBrutoKg);
    resumen.pesoMermaKg = redondear(resumen.pesoMermaKg);
    resumen.pesoNetoAprovechableKg = redondear(resumen.pesoNetoAprovechableKg);
    resumen.porcentajeMerma = resumen.pesoBrutoKg > 0
      ? redondear((resumen.pesoMermaKg / resumen.pesoBrutoKg) * 100)
      : 0;

    return resumen;
  }

  // Valor de manifiesto.confirmacionCadenaFrio:
  // null si no hay lotes refrigerados, false si alguno se registro sin cadena de frio y true en otro caso.
  function calcularConfirmacionCadenaFrio(lotes, categorias) {
    var mapaCategorias = indexarPor(categorias, 'idCategoria');
    var hayRefrigerados = false;
    var hayFallas = false;

    (Array.isArray(lotes) ? lotes : []).forEach(function (lote) {
      if (!lote) {
        return;
      }
      var categoria = mapaCategorias[lote.idCategoria];
      if (lote.estadoSanitario === 'no_apto_cadena_frio') {
        hayRefrigerados = true;
        hayFallas = true;
        return;
      }
      if (requiereCadenaFrio(categoria)) {
        hayRefrigerados = true;
      }
    });

    if (!hayRefrigerados) {
      return null;
    }
    return !hayFallas;
  }

  // RN-07 (cierre) junto con el contrato de ubicacion de RN-01 y la evidencia de RN-05.
  // opciones: { observaciones, categorias }
  function validarCierre(manifiesto, opciones) {
    var configuracion = opciones || {};
    var errores = [];

    if (!manifiesto) {
      errores.push(crearError('MANIFIESTO_REQUERIDO', 'No hay un manifiesto en carga para cerrar.'));
      return {
        valido: false,
        errores: errores,
        resumen: resumirLotes([]),
        requiereEvidencia: false,
        sinDonacion: false,
        confirmacionCadenaFrio: null
      };
    }

    if (manifiesto.estatusSync !== 'en_carga') {
      errores.push(crearError(
        'ESTADO_INVALIDO',
        'El manifiesto ' + manifiesto.folioDonacion + ' ya está en ' + manifiesto.estatusSync + ' y no puede cerrarse otra vez.'
      ));
    }

    var resumen = resumirLotes(manifiesto.lotes);
    var observaciones = textoLimpio(configuracion.observaciones);
    var ubicacion = manifiesto.validacionUbicacion;

    if (!esTexto(ubicacion)) {
      errores.push(crearError(
        'UBICACION_REQUERIDA',
        'Valida la llegada al andén por GPS o registra el folio del Plan B.',
        'validacionUbicacion'
      ));
    } else if (VALIDACIONES_UBICACION.indexOf(ubicacion) === -1) {
      errores.push(crearError('UBICACION_INVALIDA', 'La validación de ubicación no es reconocida.', 'validacionUbicacion'));
    } else if (ubicacion === 'fuera_rango' &&
               textoLimpio(manifiesto.justificacionUbicacion).length < LONGITUD_MINIMA_JUSTIFICACION) {
      errores.push(crearError(
        'JUSTIFICACION_REQUERIDA',
        'La ubicación quedó fuera de rango: guarda la justificación (mínimo ' + LONGITUD_MINIMA_JUSTIFICACION + ' caracteres).',
        'justificacionUbicacion'
      ));
    } else if (ubicacion === 'manual_anden' && !esTexto(manifiesto.folioFisicoAnden)) {
      errores.push(crearError(
        'FOLIO_FISICO_REQUERIDO',
        'La llegada fue manual: guarda el folio físico de acceso del Plan B.',
        'folioFisicoAnden'
      ));
    }

    var sinDonacion = resumen.totalLotes === 0;
    if (sinDonacion && observaciones.length < LONGITUD_MINIMA_OBSERVACION) {
      errores.push(crearError(
        'OBSERVACION_REQUERIDA',
        'Sin lotes: explica en observaciones por qué no hubo donación (mínimo ' + LONGITUD_MINIMA_OBSERVACION + ' caracteres).',
        'observacionesRecoleccion'
      ));
    }

    var mermaAlta = resumen.porcentajeMerma > UMBRAL_MERMA_EVIDENCIA_PCT;
    var requiereEvidencia = sinDonacion || mermaAlta;
    if (requiereEvidencia && !esTexto(manifiesto.evidenciaFotoBase64)) {
      errores.push(crearError(
        'EVIDENCIA_REQUERIDA',
        sinDonacion
          ? 'Una entrega sin donación requiere evidencia fotográfica.'
          : 'La merma es de ' + resumen.porcentajeMerma + ' % (más de ' + UMBRAL_MERMA_EVIDENCIA_PCT +
            ' %): captura la evidencia fotográfica.',
        'evidenciaFotoBase64'
      ));
    }

    return {
      valido: errores.length === 0,
      errores: errores,
      resumen: resumen,
      requiereEvidencia: requiereEvidencia,
      sinDonacion: sinDonacion,
      confirmacionCadenaFrio: calcularConfirmacionCadenaFrio(manifiesto.lotes, configuracion.categorias)
    };
  }

  function formatearNombreCategoria(nombre) {
    if (!esTexto(nombre)) {
      return 'Sin categoría';
    }
    var limpio = nombre.trim().replace(/_/g, ' / ');
    return limpio.charAt(0).toUpperCase() + limpio.slice(1);
  }

  function nombreSucursal(cadena, idSucursal) {
    if (!cadena) {
      return idSucursal || 'Sucursal desconocida';
    }
    return (cadena.nombreCadena || idSucursal) + (cadena.sucursal ? ' – ' + cadena.sucursal : '');
  }

  // Consolidado para el tablero de acopio.
  // registros: manifiestos o registros de bitacora con { folioDonacion, idSucursal, estatusSync, lotes }.
  // catalogos: { categorias, cadenas }
  function consolidarAcopio(registros, catalogos) {
    var fuentes = catalogos || {};
    var mapaCategorias = indexarPor(fuentes.categorias, 'idCategoria');
    var mapaCadenas = indexarPor(fuentes.cadenas, 'idSucursal');
    var porCategoria = {};
    var porCadena = {};
    var totales = {
      manifiestos: 0,
      sincronizados: 0,
      pendientes: 0,
      sinDonacion: 0,
      lotes: 0,
      cajas: 0,
      pesoBrutoKg: 0,
      pesoMermaKg: 0,
      pesoNetoAprovechableKg: 0,
      porcentajeMerma: 0
    };
    var porSemaforo = nuevoConteoSemaforo();

    function entradaCategoria(idCategoria) {
      if (!porCategoria[idCategoria]) {
        var categoria = mapaCategorias[idCategoria];
        porCategoria[idCategoria] = {
          idCategoria: idCategoria,
          nombre: formatearNombreCategoria(categoria ? categoria.nombreCategoria : idCategoria),
          requiereRefrigeracion: requiereCadenaFrio(categoria),
          lotes: 0,
          cajas: 0,
          pesoBrutoKg: 0,
          pesoMermaKg: 0,
          pesoNetoAprovechableKg: 0,
          netoConsumoInmediatoKg: 0,
          porcentajeDelTotal: 0
        };
      }
      return porCategoria[idCategoria];
    }

    (Array.isArray(fuentes.categorias) ? fuentes.categorias : []).forEach(function (categoria) {
      if (categoria && esTexto(categoria.idCategoria)) {
        entradaCategoria(categoria.idCategoria);
      }
    });

    (Array.isArray(registros) ? registros : []).forEach(function (registro) {
      if (!registro || registro.estatusSync === 'en_carga') {
        return;
      }

      var lotes = Array.isArray(registro.lotes) ? registro.lotes : [];
      totales.manifiestos += 1;
      if (registro.estatusSync === 'pendiente') {
        totales.pendientes += 1;
      } else {
        totales.sincronizados += 1;
      }
      if (!lotes.length) {
        totales.sinDonacion += 1;
      }

      var idSucursal = registro.idSucursal || 'SIN_SUCURSAL';
      if (!porCadena[idSucursal]) {
        porCadena[idSucursal] = {
          idSucursal: idSucursal,
          nombre: nombreSucursal(mapaCadenas[idSucursal], idSucursal),
          manifiestos: 0,
          lotes: 0,
          pesoBrutoKg: 0,
          pesoMermaKg: 0,
          pesoNetoAprovechableKg: 0,
          porcentajeMerma: 0
        };
      }
      var cadena = porCadena[idSucursal];
      cadena.manifiestos += 1;

      lotes.forEach(function (lote) {
        if (!lote) {
          return;
        }
        var bruto = numeroSeguro(lote.pesoBrutoKg);
        var merma = numeroSeguro(lote.pesoMermaKg);
        var neto = netoDeLote(lote);
        var info = obtenerInfoEstado(lote.estadoSanitario);
        var categoria = entradaCategoria(lote.idCategoria || 'SIN_CATEGORIA');

        totales.lotes += 1;
        totales.cajas += numeroSeguro(lote.cantidadCajas);
        totales.pesoBrutoKg += bruto;
        totales.pesoMermaKg += merma;
        totales.pesoNetoAprovechableKg += neto;
        porSemaforo[info.semaforo] += 1;

        categoria.lotes += 1;
        categoria.cajas += numeroSeguro(lote.cantidadCajas);
        categoria.pesoBrutoKg += bruto;
        categoria.pesoMermaKg += merma;
        categoria.pesoNetoAprovechableKg += neto;
        if (info.semaforo === 'amarillo') {
          categoria.netoConsumoInmediatoKg += neto;
        }

        cadena.lotes += 1;
        cadena.pesoBrutoKg += bruto;
        cadena.pesoMermaKg += merma;
        cadena.pesoNetoAprovechableKg += neto;
      });
    });

    totales.pesoBrutoKg = redondear(totales.pesoBrutoKg);
    totales.pesoMermaKg = redondear(totales.pesoMermaKg);
    totales.pesoNetoAprovechableKg = redondear(totales.pesoNetoAprovechableKg);
    totales.porcentajeMerma = totales.pesoBrutoKg > 0
      ? redondear((totales.pesoMermaKg / totales.pesoBrutoKg) * 100)
      : 0;

    var listaCategorias = Object.keys(porCategoria).map(function (clave) {
      var item = porCategoria[clave];
      item.pesoBrutoKg = redondear(item.pesoBrutoKg);
      item.pesoMermaKg = redondear(item.pesoMermaKg);
      item.pesoNetoAprovechableKg = redondear(item.pesoNetoAprovechableKg);
      item.netoConsumoInmediatoKg = redondear(item.netoConsumoInmediatoKg);
      item.porcentajeDelTotal = totales.pesoNetoAprovechableKg > 0
        ? redondear((item.pesoNetoAprovechableKg / totales.pesoNetoAprovechableKg) * 100)
        : 0;
      return item;
    }).sort(function (a, b) {
      return b.pesoNetoAprovechableKg - a.pesoNetoAprovechableKg || a.nombre.localeCompare(b.nombre);
    });

    var listaCadenas = Object.keys(porCadena).map(function (clave) {
      var item = porCadena[clave];
      item.pesoBrutoKg = redondear(item.pesoBrutoKg);
      item.pesoMermaKg = redondear(item.pesoMermaKg);
      item.pesoNetoAprovechableKg = redondear(item.pesoNetoAprovechableKg);
      item.porcentajeMerma = item.pesoBrutoKg > 0
        ? redondear((item.pesoMermaKg / item.pesoBrutoKg) * 100)
        : 0;
      return item;
    }).sort(function (a, b) {
      return b.porcentajeMerma - a.porcentajeMerma || b.pesoMermaKg - a.pesoMermaKg;
    });

    return {
      totales: totales,
      porSemaforo: porSemaforo,
      porCategoria: listaCategorias,
      porCadena: listaCadenas
    };
  }

  // Reparto equitativo del peso neto aprovechable de cada categoria entre N comunidades.
  // Se redondea hacia abajo para no repartir mas de lo disponible; el sobrante queda como remanente.
  function calcularDistribucionEquitativa(porCategoria, comunidades) {
    var total = Math.floor(convertirNumero(comunidades));
    if (!isFinite(total) || total < 1) {
      total = 1;
    }

    return (Array.isArray(porCategoria) ? porCategoria : []).map(function (categoria) {
      var neto = numeroSeguro(categoria.pesoNetoAprovechableKg);
      var kgPorComunidad = Math.floor((neto / total) * 100) / 100;
      return {
        idCategoria: categoria.idCategoria,
        nombre: categoria.nombre,
        pesoNetoAprovechableKg: neto,
        porcentajeDelTotal: numeroSeguro(categoria.porcentajeDelTotal),
        netoConsumoInmediatoKg: numeroSeguro(categoria.netoConsumoInmediatoKg),
        requiereRefrigeracion: Boolean(categoria.requiereRefrigeracion),
        comunidades: total,
        kgPorComunidad: kgPorComunidad,
        remanenteKg: redondear(neto - kgPorComunidad * total)
      };
    });
  }

  ReglasNegocio.UMBRAL_MERMA_EVIDENCIA_PCT = UMBRAL_MERMA_EVIDENCIA_PCT;
  ReglasNegocio.LONGITUD_MINIMA_OBSERVACION = LONGITUD_MINIMA_OBSERVACION;
  ReglasNegocio.LONGITUD_MINIMA_JUSTIFICACION = LONGITUD_MINIMA_JUSTIFICACION;
  ReglasNegocio.PESO_MAXIMO_LOTE_KG = PESO_MAXIMO_LOTE_KG;
  ReglasNegocio.CAJAS_MAXIMAS_LOTE = CAJAS_MAXIMAS_LOTE;
  ReglasNegocio.ESTADOS_SANITARIOS = JSON.parse(JSON.stringify(ESTADOS_SANITARIOS));
  ReglasNegocio.calcularDiasRestantes = calcularDiasRestantes;
  ReglasNegocio.obtenerInfoEstado = obtenerInfoEstado;
  ReglasNegocio.requiereCadenaFrio = requiereCadenaFrio;
  ReglasNegocio.clasificarSemaforo = clasificarSemaforo;
  ReglasNegocio.calcularPesos = calcularPesos;
  ReglasNegocio.validarEntradaLote = validarEntradaLote;
  ReglasNegocio.evaluarLote = evaluarLote;
  ReglasNegocio.resumirLotes = resumirLotes;
  ReglasNegocio.calcularConfirmacionCadenaFrio = calcularConfirmacionCadenaFrio;
  ReglasNegocio.validarCierre = validarCierre;
  ReglasNegocio.formatearNombreCategoria = formatearNombreCategoria;
  ReglasNegocio.consolidarAcopio = consolidarAcopio;
  ReglasNegocio.calcularDistribucionEquitativa = calcularDistribucionEquitativa;

  contextoGlobal.ReglasNegocio = ReglasNegocio;
})(typeof globalThis !== 'undefined' ? globalThis : self);
