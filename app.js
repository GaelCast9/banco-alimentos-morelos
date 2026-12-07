// Registro del Service Worker (ruta relativa)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .then((registro) => {
      console.log('[SW] Registrado con scope:', registro.scope);
    })
    .catch((error) => {
      console.error('[SW] Error al registrar Service Worker:', error);
    });
}

// Instalacion diferida en Android / Chrome (beforeinstallprompt)
let eventoInstalacionDiferido = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  eventoInstalacionDiferido = event;

  const btnInstalar = document.getElementById('btn-instalar');
  if (btnInstalar) {
    btnInstalar.hidden = false;
  }
});

document.getElementById('btn-instalar').addEventListener('click', () => {
  if (!eventoInstalacionDiferido) return;

  eventoInstalacionDiferido.prompt();
  eventoInstalacionDiferido.userChoice
    .then((resultado) => {
      if (resultado.outcome === 'accepted') {
        document.getElementById('btn-instalar').hidden = true;
      }
    })
    .finally(() => {
      eventoInstalacionDiferido = null;
    });
});

// Deteccion de iOS y modo standalone
function verificarEntornoIOS() {
  const esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const estaInstalada = window.navigator.standalone === true ||
                        window.matchMedia('(display-mode: standalone)').matches;

  if (esIOS && !estaInstalada) {
    const guiaIOS = document.getElementById('instrucciones-ios');
    if (guiaIOS) {
      guiaIOS.hidden = false;
    }
  }
}

// Indicador visual de red (En Linea / Sin Conexion)
function actualizarBadgeRed() {
  const badge = document.getElementById('badge-red');
  if (!badge) return;

  if (navigator.onLine) {
    badge.textContent = 'En Línea';
    badge.className = 'badge badge-online';
  } else {
    badge.textContent = 'Sin Conexión';
    badge.className = 'badge badge-offline';
  }
}

window.addEventListener('online', actualizarBadgeRed);
window.addEventListener('offline', actualizarBadgeRed);

// Navegacion entre vistas del App Shell
function inicializarNavegacion() {
  const botonesTab = document.querySelectorAll('.tab-btn');
  const vistas = document.querySelectorAll('.vista');

  botonesTab.forEach((boton) => {
    boton.addEventListener('click', () => {
      const idObjetivo = boton.getAttribute('data-vista');

      botonesTab.forEach((b) => b.classList.remove('activo'));
      boton.classList.add('activo');

      vistas.forEach((vista) => {
        vista.hidden = vista.id !== idObjetivo;
      });
    });
  });
}

// Carga de catalogos (Cache First con TTL)
function obtenerJsonConMeta(url) {
  return fetch(url)
    .then((respuesta) => {
      if (!respuesta.ok) {
        throw new Error(`Error HTTP ${respuesta.status} al cargar ${url}`);
      }
      const timestampSW = respuesta.headers.get('x-sw-timestamp');
      return respuesta.json().then((datos) => ({
        datos: datos,
        desdeCacheTTL: Boolean(timestampSW)
      }));
    });
}

function procedenciaLectura(resultado) {
  return resultado.desdeCacheTTL ? 'cache' : 'red';
}

function persistirSiHayHelper(guardar, datos, procedencia) {
  if (typeof guardar !== 'function') {
    return Promise.resolve({ ok: true, datos: datos, procedencia: procedencia });
  }

  return guardar(datos)
    .then(() => ({ ok: true, datos: datos, procedencia: procedencia }))
    .catch((error) => {
      console.error('[App] No se pudo persistir el catálogo:', error && error.codigo ? error.codigo : error);
      return { ok: true, datos: datos, procedencia: procedencia };
    });
}

function cargarCadenasConRespaldo() {
  return obtenerJsonConMeta('./data/cadenas-comerciales.json')
    .then((resultado) => persistirSiHayHelper(
      DBHelper.guardarCadenasTiendas,
      resultado.datos,
      procedenciaLectura(resultado)
    ))
    .catch(() => DBHelper.obtenerCadenasTiendas()
      .then((datos) => {
        if (!datos || !datos.length) {
          return { ok: false, datos: [], procedencia: 'ninguna' };
        }
        return { ok: true, datos: datos, procedencia: 'indexeddb' };
      })
      .catch(() => ({ ok: false, datos: [], procedencia: 'ninguna' })));
}

function cargarCategoriasConRespaldo() {
  return obtenerJsonConMeta('./data/categorias-producto.json')
    .then((resultado) => persistirSiHayHelper(
      DBHelper.guardarCategoriasAlimento,
      resultado.datos,
      procedenciaLectura(resultado)
    ))
    .catch(() => DBHelper.obtenerCategoriasAlimento()
      .then((datos) => {
        if (!datos || !datos.length) {
          return { ok: false, datos: [], procedencia: 'ninguna' };
        }
        return { ok: true, datos: datos, procedencia: 'indexeddb' };
      })
      .catch(() => ({ ok: false, datos: [], procedencia: 'ninguna' })));
}

function cargarRecolectores() {
  return obtenerJsonConMeta('./data/recolectores.json')
    .then((resultado) => ({
      ok: true,
      datos: resultado.datos,
      procedencia: procedenciaLectura(resultado)
    }))
    .catch(() => ({ ok: false, datos: [], procedencia: 'ninguna' }));
}

function textoProcedencia(procedencia) {
  if (procedencia === 'red') return 'red';
  if (procedencia === 'cache') return 'Cache API (TTL 24h)';
  if (procedencia === 'indexeddb') return 'IndexedDB';
  return 'no disponible';
}

function describirFuenteCatalogos(cadenas, categorias) {
  if (!cadenas.ok && !categorias.ok) {
    return 'Catálogos no disponibles offline';
  }
  if (cadenas.ok && categorias.ok && cadenas.procedencia === categorias.procedencia) {
    if (cadenas.procedencia === 'red') return 'Catálogos: descargados de red';
    if (cadenas.procedencia === 'cache') return 'Catálogos: desde Cache API (TTL 24h)';
    if (cadenas.procedencia === 'indexeddb') return 'Catálogos: desde IndexedDB';
  }
  return 'Sucursales: ' + textoProcedencia(cadenas.procedencia) +
    ' · Categorías: ' + textoProcedencia(categorias.procedencia);
}

function cargarCatalogosIniciales() {
  return Promise.all([
    cargarCadenasConRespaldo(),
    cargarRecolectores(),
    cargarCategoriasConRespaldo()
  ])
    .then((resultados) => {
      const cadenas = resultados[0];
      const recolectores = resultados[1];
      const categorias = resultados[2];

      if (cadenas.ok) {
        poblarSelectSucursales(cadenas.datos);
      } else {
        const selectSucursal = document.getElementById('select-sucursal');
        if (selectSucursal) {
          selectSucursal.innerHTML = '<option value="">Sucursales no disponibles</option>';
        }
      }
      if (recolectores.ok) {
        poblarSelectRecolectores(recolectores.datos);
      } else {
        const selectRecolector = document.getElementById('select-recolector');
        if (selectRecolector) {
          selectRecolector.innerHTML = '<option value="">Recolectores no disponibles</option>';
        }
      }
      if (categorias.ok) {
        poblarSelectCategorias(categorias.datos);
      } else {
        const selectCategoria = document.getElementById('select-categoria');
        if (selectCategoria) {
          selectCategoria.innerHTML = '<option value="">Categorías no disponibles</option>';
        }
      }

      const etiquetaFuente = document.getElementById('fuente-catalogos');
      if (etiquetaFuente) {
        etiquetaFuente.textContent = describirFuenteCatalogos(cadenas, categorias);
      }

      const mSuc = document.getElementById('metrica-sucursales');
      const mCat = document.getElementById('metrica-categorias');
      if (mSuc && cadenas.ok) mSuc.textContent = cadenas.datos.length;
      if (mCat && categorias.ok) mCat.textContent = categorias.datos.length;

      guardarCatalogosNegocio(cadenas, categorias);
    })
    .catch((error) => {
      console.error('[App] Error cargando catálogos:', error);
      const etiquetaFuente = document.getElementById('fuente-catalogos');
      if (etiquetaFuente && etiquetaFuente.textContent === 'Catálogos: cargando...') {
        etiquetaFuente.textContent = 'Catálogos no disponibles offline';
      }
    });
}

function poblarSelectSucursales(cadenas) {
  const select = document.getElementById('select-sucursal');
  if (!select) return;
  select.innerHTML = '<option value="">-- Selecciona sucursal --</option>';
  cadenas.forEach((item) => {
    if (!item.activa) return;
    const opt = document.createElement('option');
    opt.value = item.idSucursal;
    opt.textContent = `${item.nombreCadena} – ${item.sucursal}`;
    opt.dataset.latitudAnden = item.latitudAnden;
    opt.dataset.longitudAnden = item.longitudAnden;
    opt.dataset.requiereCadenaFrio = item.requiereCadenaFrio ? 'true' : 'false';
    select.appendChild(opt);
  });
}

function poblarSelectRecolectores(recolectores) {
  const select = document.getElementById('select-recolector');
  if (!select) return;
  select.innerHTML = '<option value="">-- Selecciona recolector --</option>';
  recolectores.forEach((item) => {
    const opt = document.createElement('option');
    opt.value = item.idRecolector;
    opt.textContent = `${item.nombreCompleto} (${item.numeroUnidad} / ${item.turno})`;
    select.appendChild(opt);
  });
}

function poblarSelectCategorias(categorias) {
  const select = document.getElementById('select-categoria');
  if (!select) return;
  select.innerHTML = '<option value="">-- Selecciona categoría --</option>';
  categorias.forEach((item) => {
    const opt = document.createElement('option');
    opt.value = item.idCategoria;
    opt.textContent = item.requiereRefrigeracion
      ? `${item.nombreCategoria} (Requiere frío)`
      : item.nombreCategoria;
    select.appendChild(opt);
  });
}

// Carga del historial local: solo manifiestos sincronizados en IndexedDB.
function cargarHistorialManifiestos() {
  const estado = document.getElementById('estado-historial');
  const lista = document.getElementById('lista-historial-manifiestos');
  if (estado) estado.textContent = 'Consultando historial local...';

  if (!window.DBHelper || typeof DBHelper.obtenerSincronizados !== 'function') {
    if (estado) estado.textContent = 'IndexedDB no está disponible para cargar el historial.';
    if (lista) lista.innerHTML = '';
    return Promise.resolve();
  }

  return DBHelper.obtenerSincronizados()
    .then((manifiestos) => {
      const sincronizados = (Array.isArray(manifiestos) ? manifiestos : [])
        .filter((m) => m && m.estatusSync === 'sincronizado')
        .sort((a, b) => {
          const fechaA = Date.parse(a.timestampCierre || a.timestampLlegada || '') || 0;
          const fechaB = Date.parse(b.timestampCierre || b.timestampLlegada || '') || 0;
          return fechaB - fechaA;
        });

      if (estado) {
        estado.textContent = `Historial local: ${sincronizados.length} manifiestos sincronizados.`;
      }
      if (!lista) return;

      lista.innerHTML = '';
      if (!sincronizados.length) {
        const vacio = document.createElement('li');
        vacio.className = 'item-vacio';
        vacio.textContent = 'Sin manifiestos sincronizados en IndexedDB.';
        lista.appendChild(vacio);
        return;
      }

      sincronizados.forEach((m) => {
        const li = document.createElement('li');
        const cantidadLotes = Array.isArray(m.lotes) ? m.lotes.length : 0;
        li.textContent = `${m.folioDonacion} | Sucursal: ${m.idSucursal} | Lotes: ${cantidadLotes} | Estado: ${m.estatusSync}`;
        lista.appendChild(li);
      });
    })
    .catch((error) => {
      if (estado) {
        estado.textContent = `No se pudo obtener el historial local: ${error && error.message ? error.message : 'error desconocido'}.`;
      }
      console.error('[App] No se pudo consultar el historial local:', error && error.codigo ? error.codigo : error);
    });
}

function importarSemillaHistorial() {
  if (!window.DBHelper || typeof DBHelper.importarManifiestosSincronizados !== 'function') {
    return Promise.resolve({ importados: 0, omitidos: 0, invalidos: 0 });
  }

  return fetch('./data/manifiestos.json')
    .then((respuesta) => {
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
      return respuesta.json();
    })
    .then((datos) => {
      const sincronizados = (Array.isArray(datos) ? datos : [])
        .filter((m) => m && m.estatusSync === 'sincronizado');

      if (!sincronizados.length) {
        return { importados: 0, omitidos: 0, invalidos: 0 };
      }
      return DBHelper.importarManifiestosSincronizados(sincronizados);
    })
    .catch((error) => {
      console.warn('[App] No se pudo importar la semilla del historial:', error && error.codigo ? error.codigo : error);
      return { importados: 0, omitidos: 0, invalidos: 0 };
    });
}

// ---------------------------------------------------------------------------
// Modulo 3: geolocalizacion, camara y borrador de recoleccion
// ---------------------------------------------------------------------------

let borradorActivo = null;
let promesaCreacionBorrador = null;

function crearErrorApp(codigo, mensaje) {
  const error = new Error(mensaje);
  error.codigo = codigo;
  return error;
}

function obtenerIdSeleccionado(idElemento) {
  const select = document.getElementById(idElemento);
  return select ? select.value : '';
}

function obtenerOpcionSeleccionada(idElemento) {
  const select = document.getElementById(idElemento);
  if (!select || !select.value) {
    return null;
  }
  return select.options[select.selectedIndex] || null;
}

function obtenerDatosSucursalSeleccionadaSync() {
  const idSucursal = obtenerIdSeleccionado('select-sucursal');
  if (!idSucursal) {
    return null;
  }

  const opcion = obtenerOpcionSeleccionada('select-sucursal');
  const latitud = opcion ? Number(opcion.dataset.latitudAnden) : NaN;
  const longitud = opcion ? Number(opcion.dataset.longitudAnden) : NaN;

  if (!isFinite(latitud) || !isFinite(longitud)) {
    return null;
  }

  return {
    idSucursal: idSucursal,
    latitudAnden: latitud,
    longitudAnden: longitud,
    requiereCadenaFrio: opcion.dataset.requiereCadenaFrio === 'true'
  };
}

function obtenerDatosSucursalSeleccionada() {
  const idSucursal = obtenerIdSeleccionado('select-sucursal');
  if (!idSucursal) {
    return Promise.reject(crearErrorApp(
      'SELECCION_REQUERIDA',
      'Selecciona una sucursal antes de validar la llegada.'
    ));
  }

  const sucursalSync = obtenerDatosSucursalSeleccionadaSync();
  if (sucursalSync) {
    return Promise.resolve(sucursalSync);
  }

  if (window.DBHelper && typeof DBHelper.obtenerCadenaTienda === 'function') {
    return DBHelper.obtenerCadenaTienda(idSucursal).then(function (cadena) {
      if (!cadena) {
        throw crearErrorApp(
          'SUCURSAL_NO_ENCONTRADA',
          'No se encontraron los datos de la sucursal seleccionada.'
        );
      }
      return cadena;
    });
  }

  return Promise.reject(crearErrorApp(
    'SUCURSAL_SIN_COORDENADAS',
    'La sucursal seleccionada no tiene coordenadas de andén.'
  ));
}

function actualizarEstadoBorrador() {
  actualizarPanelBorrador();
  const etiqueta = document.getElementById('estado-borrador');
  if (!etiqueta) {
    return;
  }

  if (!borradorActivo) {
    etiqueta.textContent = 'Borrador: sin iniciar';
    return;
  }

  const cantidadLotes = borradorActivo.lotes ? borradorActivo.lotes.length : 0;
  etiqueta.textContent = 'Borrador: ' + borradorActivo.folioDonacion +
    ' · ' + borradorActivo.idSucursal +
    ' · ' + (borradorActivo.estatusSync || 'en_carga') +
    ' · ' + cantidadLotes + ' lote(s)';
}

function asegurarBorradorActivo() {
  if (promesaCreacionBorrador) {
    return promesaCreacionBorrador;
  }

  const idSucursal = obtenerIdSeleccionado('select-sucursal');
  const idRecolector = obtenerIdSeleccionado('select-recolector');

  if (!idSucursal || !idRecolector) {
    return Promise.reject(crearErrorApp(
      'SELECCION_REQUERIDA',
      'Selecciona sucursal y recolector para iniciar el borrador de recolección.'
    ));
  }

  if (borradorActivo && borradorActivo.estatusSync === 'en_carga') {
    if (borradorActivo.idSucursal !== idSucursal ||
        borradorActivo.idRecolector !== idRecolector) {
      return Promise.reject(crearErrorApp(
        'BORRADOR_OTRA_SUCURSAL',
        'El borrador activo ' + borradorActivo.folioDonacion +
          ' pertenece a ' + borradorActivo.idSucursal + '/' + borradorActivo.idRecolector +
          '. Termínalo o recarga la aplicación antes de iniciar otro.'
      ));
    }
    return Promise.resolve(borradorActivo);
  }

  if (!window.DBHelper || typeof DBHelper.crearManifiesto !== 'function') {
    return Promise.reject(crearErrorApp(
      'DB_NO_DISPONIBLE',
      'El almacenamiento local no está disponible para crear el borrador.'
    ));
  }

  promesaCreacionBorrador = DBHelper.crearManifiesto({
    idSucursal: idSucursal,
    idRecolector: idRecolector
  })
    .then(function (manifiesto) {
      borradorActivo = manifiesto;
      promesaCreacionBorrador = null;
      actualizarEstadoBorrador();
      return manifiesto;
    })
    .catch(function (error) {
      promesaCreacionBorrador = null;
      throw error;
    });

  return promesaCreacionBorrador;
}

function guardarCambiosBorrador(cambios) {
  return asegurarBorradorActivo()
    .then(function (manifiesto) {
      if (!window.DBHelper || typeof DBHelper.actualizarBorrador !== 'function') {
        throw crearErrorApp('DB_NO_DISPONIBLE', 'El almacenamiento local no está disponible.');
      }
      return DBHelper.actualizarBorrador(manifiesto.folioDonacion, cambios);
    })
    .then(function (manifiesto) {
      borradorActivo = manifiesto;
      actualizarEstadoBorrador();
      return manifiesto;
    });
}

function mostrarBloque(idElemento, visible) {
  const bloque = document.getElementById(idElemento);
  if (bloque) {
    bloque.hidden = !visible;
  }
}

function mostrarEstadoGps(texto, tipo) {
  const estado = document.getElementById('estado-gps');
  if (!estado) {
    return;
  }
  estado.textContent = texto;
  estado.className = 'estado-texto' + (tipo ? ' ' + tipo : '');
}

function mostrarEstadoCamara(texto, tipo) {
  const estado = document.getElementById('estado-camara');
  if (!estado) {
    return;
  }
  estado.textContent = texto;
  estado.className = 'estado-texto' + (tipo ? ' ' + tipo : '');
}

function restaurarEstadoHardwareDesdeBorrador(manifiesto) {
  if (!manifiesto) {
    return;
  }

  if (manifiesto.evidenciaFotoBase64) {
    const preview = document.getElementById('preview-evidencia');
    const btnPreparar = document.getElementById('btn-preparar-camara');
    if (preview) {
      preview.src = manifiesto.evidenciaFotoBase64;
      preview.hidden = false;
    }
    if (btnPreparar) {
      btnPreparar.textContent = 'Tomar otra evidencia';
    }
    mostrarEstadoCamara(
      'Evidencia recuperada del borrador ' + manifiesto.folioDonacion + '.',
      'exito'
    );
  }

  if (manifiesto.validacionUbicacion === 'en_anden') {
    const precision = manifiesto.coordenadasAnden
      ? manifiesto.coordenadasAnden.precisionMetros
      : null;
    mostrarEstadoGps(
      'Ubicación validada previamente (en_anden' +
        (precision != null ? ', precisión ' + precision + ' m' : '') + ').',
      'exito'
    );
  } else if (manifiesto.validacionUbicacion === 'fuera_rango') {
    mostrarBloque('bloque-justificacion-gps', true);
    const inputJustificacion = document.getElementById('input-justificacion-ubicacion');
    if (inputJustificacion && manifiesto.justificacionUbicacion) {
      inputJustificacion.value = manifiesto.justificacionUbicacion;
    }
    mostrarEstadoGps(
      'Borrador recuperado con ubicación fuera de rango. Revisa o captura la justificación.',
      'alerta'
    );
  } else if (manifiesto.validacionUbicacion === 'manual_anden') {
    mostrarBloque('bloque-plan-b-gps', true);
    const inputFolio = document.getElementById('input-folio-anden');
    if (inputFolio && manifiesto.folioFisicoAnden) {
      inputFolio.value = manifiesto.folioFisicoAnden;
    }
    mostrarEstadoGps(
      'Borrador recuperado con Plan B manual. Revisa el folio físico.',
      'alerta'
    );
  }
}

function recuperarBorradorActivo() {
  if (!window.DBHelper || typeof DBHelper.obtenerBorradores !== 'function') {
    return;
  }

  DBHelper.obtenerBorradores()
    .then(function (borradores) {
      if (!borradores || !borradores.length) {
        actualizarEstadoBorrador();
        return;
      }

      const ordenados = borradores.slice().sort(function (a, b) {
        return String(b.timestampLlegada || '').localeCompare(String(a.timestampLlegada || ''));
      });
      const seleccionSucursal = obtenerIdSeleccionado('select-sucursal');
      const seleccionRecolector = obtenerIdSeleccionado('select-recolector');
      let elegido = ordenados[0];

      if (seleccionSucursal && seleccionRecolector) {
        const coincidencia = ordenados.find(function (manifiesto) {
          return manifiesto.idSucursal === seleccionSucursal &&
            manifiesto.idRecolector === seleccionRecolector;
        });
        if (coincidencia) {
          elegido = coincidencia;
        }
      }

      borradorActivo = elegido;

      const selectSucursal = document.getElementById('select-sucursal');
      const selectRecolector = document.getElementById('select-recolector');
      if (selectSucursal && !selectSucursal.value) {
        selectSucursal.value = elegido.idSucursal;
      }
      if (selectRecolector && !selectRecolector.value) {
        selectRecolector.value = elegido.idRecolector;
      }

      actualizarEstadoBorrador();
      restaurarEstadoHardwareDesdeBorrador(elegido);
    })
    .catch(function (error) {
      console.warn(
        '[App] No se pudo recuperar el borrador activo:',
        error && error.codigo ? error.codigo : error
      );
    });
}

function aplicarResultadoUbicacion(resultado) {
  const inputFolio = document.getElementById('input-folio-anden');
  const inputJustificacion = document.getElementById('input-justificacion-ubicacion');

  if (resultado.validacionUbicacion === 'en_anden') {
    mostrarBloque('bloque-plan-b-gps', false);
    mostrarBloque('bloque-justificacion-gps', false);
    if (inputFolio) {
      inputFolio.value = '';
    }
    if (inputJustificacion) {
      inputJustificacion.value = '';
    }
    mostrarEstadoGps(
      'Llegada validada: en andén · ' + resultado.distanciaMetros + ' m · ' +
        resultado.etiquetaPrecision + ' (' + resultado.precisionMetros + ' m).',
      'exito'
    );
    return;
  }

  if (resultado.validacionUbicacion === 'fuera_rango') {
    mostrarBloque('bloque-plan-b-gps', false);
    mostrarBloque('bloque-justificacion-gps', true);
    if (inputFolio) {
      inputFolio.value = '';
    }
    if (inputJustificacion && borradorActivo && borradorActivo.justificacionUbicacion) {
      inputJustificacion.value = borradorActivo.justificacionUbicacion;
    }
    mostrarEstadoGps(
      'Fuera de rango: ' + resultado.distanciaMetros + ' m del andén · ' +
        resultado.etiquetaPrecision + '. Captura la justificación escrita.',
      'alerta'
    );
    if (inputJustificacion && !inputJustificacion.value) {
      inputJustificacion.focus();
    }
    return;
  }

  mostrarBloque('bloque-justificacion-gps', false);
  mostrarBloque('bloque-plan-b-gps', true);
  if (inputJustificacion) {
    inputJustificacion.value = '';
  }
  mostrarEstadoGps(
    'Plan B manual: ' + (resultado.mensaje || 'No fue posible validar el GPS.') +
      ' Captura el folio físico de acceso.',
    'alerta'
  );
  if (inputFolio) {
    inputFolio.value = borradorActivo && borradorActivo.folioFisicoAnden
      ? borradorActivo.folioFisicoAnden
      : '';
    inputFolio.focus();
  }
}

function validarYGuardarLlegada() {
  const idSucursal = obtenerIdSeleccionado('select-sucursal');
  const idRecolector = obtenerIdSeleccionado('select-recolector');

  if (!idSucursal || !idRecolector) {
    mostrarEstadoGps('Selecciona sucursal y recolector antes de validar la llegada.', 'error');
    return Promise.reject(crearErrorApp(
      'SELECCION_REQUERIDA',
      'Selecciona sucursal y recolector antes de validar la llegada.'
    ));
  }

  mostrarEstadoGps('Consultando ubicación del dispositivo...', '');

  // Si los datos ya están en el dataset, se invoca getCurrentPosition dentro del
  // mismo gesto de usuario. iOS es más estricto con las llamadas diferidas.
  const sucursalSync = obtenerDatosSucursalSeleccionadaSync();
  const promesaValidacion = sucursalSync
    ? GeoHelper.validarLlegadaAnden(sucursalSync)
    : obtenerDatosSucursalSeleccionada().then(function (sucursal) {
      return GeoHelper.validarLlegadaAnden(sucursal);
    });

  return promesaValidacion
    .then(function (resultado) {
      const inputJustificacion = document.getElementById('input-justificacion-ubicacion');
      const justificacionActual = (inputJustificacion && inputJustificacion.value.trim()) ||
        (borradorActivo && borradorActivo.justificacionUbicacion) ||
        '';

      return guardarCambiosBorrador({
        coordenadasAnden: resultado.coordenadasAnden || null,
        validacionUbicacion: resultado.validacionUbicacion,
        folioFisicoAnden: '',
        justificacionUbicacion: resultado.validacionUbicacion === 'fuera_rango'
          ? justificacionActual
          : ''
      }).then(function () {
        aplicarResultadoUbicacion(resultado);
        return resultado;
      });
    })
    .catch(function (error) {
      mostrarEstadoGps(
        error && error.message ? error.message : 'No fue posible validar la ubicación.',
        'error'
      );
      throw error;
    });
}

function guardarPlanBManual() {
  const inputFolio = document.getElementById('input-folio-anden');
  const valor = inputFolio ? inputFolio.value : '';

  mostrarEstadoGps('Validando folio físico del Plan B...', '');

  return GeoHelper.validarPlanB(valor)
    .then(function (resultado) {
      return guardarCambiosBorrador({
        validacionUbicacion: 'manual_anden',
        folioFisicoAnden: resultado.folioFisicoAnden,
        justificacionUbicacion: ''
      });
    })
    .then(function () {
      mostrarBloque('bloque-justificacion-gps', false);
      if (inputFolio) {
        inputFolio.value = valor.trim();
      }
      mostrarEstadoGps(
        'Plan B registrado: ' + valor.trim() + '. La llegada queda como manual_anden.',
        'exito'
      );
    })
    .catch(function (error) {
      mostrarEstadoGps(
        error && error.message ? error.message : 'No fue posible guardar el folio del Plan B.',
        'error'
      );
      throw error;
    });
}

function guardarJustificacionUbicacion() {
  const inputJustificacion = document.getElementById('input-justificacion-ubicacion');
  const valor = inputJustificacion ? inputJustificacion.value : '';

  mostrarEstadoGps('Guardando justificación de ubicación...', '');

  return GeoHelper.validarJustificacion(valor)
    .then(function (resultado) {
      return guardarCambiosBorrador({
        justificacionUbicacion: resultado.justificacionUbicacion
      });
    })
    .then(function () {
      mostrarEstadoGps(
        'Justificación guardada. El manifiesto sigue fuera de rango y listo para el cierre.',
        'exito'
      );
    })
    .catch(function (error) {
      mostrarEstadoGps(
        error && error.message ? error.message : 'No fue posible guardar la justificación.',
        'error'
      );
      throw error;
    });
}

function inicializarFlujoGPS() {
  const btnPreparar = document.getElementById('btn-preparar-gps');
  const btnConfirmar = document.getElementById('btn-confirmar-gps');
  const btnPlanB = document.getElementById('btn-guardar-plan-b');
  const btnJustificacion = document.getElementById('btn-guardar-justificacion');
  const aviso = document.getElementById('aviso-permiso-gps');

  if (!window.GeoHelper) {
    mostrarEstadoGps('El módulo de geolocalización no está disponible.', 'error');
    return;
  }

  if (btnPreparar) {
    btnPreparar.addEventListener('click', function () {
      const idSucursal = obtenerIdSeleccionado('select-sucursal');
      const idRecolector = obtenerIdSeleccionado('select-recolector');

      if (!idSucursal || !idRecolector) {
        mostrarEstadoGps('Selecciona sucursal y recolector antes de validar la llegada.', 'error');
        return;
      }

      GeoHelper.consultarEstadoPermisoGeo()
        .then(function (estado) {
          if (estado === 'granted') {
            if (aviso) {
              aviso.hidden = true;
            }
            return validarYGuardarLlegada();
          }

          if (estado === 'denied') {
            if (aviso) {
              aviso.hidden = true;
            }
            mostrarBloque('bloque-plan-b-gps', true);
            mostrarEstadoGps(
              'El permiso de ubicación está bloqueado. Usa el Plan B con el folio físico de acceso.',
              'alerta'
            );
            const inputFolio = document.getElementById('input-folio-anden');
            if (inputFolio) {
              inputFolio.focus();
            }
            return null;
          }

          if (aviso) {
            aviso.hidden = false;
          }
          mostrarEstadoGps(
            'Revisa el aviso y confirma la consulta de ubicación.',
            ''
          );
          return null;
        })
        .catch(function (error) {
          mostrarEstadoGps(
            error && error.message
              ? error.message
              : 'No fue posible consultar el permiso de ubicación.',
            'error'
          );
        });
    });
  }

  if (btnConfirmar) {
    btnConfirmar.addEventListener('click', function () {
      if (aviso) {
        aviso.hidden = true;
      }
      validarYGuardarLlegada().catch(function (error) {
        console.error(
          '[App] Error al validar la llegada:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }

  if (btnPlanB) {
    btnPlanB.addEventListener('click', function () {
      guardarPlanBManual().catch(function (error) {
        console.error(
          '[App] Error al guardar el Plan B:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }

  if (btnJustificacion) {
    btnJustificacion.addEventListener('click', function () {
      guardarJustificacionUbicacion().catch(function (error) {
        console.error(
          '[App] Error al guardar la justificación:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }
}

function formatearKilobytes(bytes) {
  const valor = Number(bytes);
  if (!isFinite(valor) || valor <= 0) {
    return '0 KB';
  }
  return (valor / 1024).toFixed(1) + ' KB';
}

function controlesCamaraActiva(activa) {
  const btnPreparar = document.getElementById('btn-preparar-camara');
  const btnCapturar = document.getElementById('btn-capturar-foto');
  const btnAlternar = document.getElementById('btn-alternar-camara');
  const btnApagar = document.getElementById('btn-apagar-camara');

  if (btnPreparar) {
    btnPreparar.hidden = activa;
  }
  if (btnCapturar) {
    btnCapturar.hidden = !activa;
  }
  if (btnAlternar) {
    btnAlternar.hidden = !activa;
  }
  if (btnApagar) {
    btnApagar.hidden = !activa;
  }
}

function encenderCamaraUI() {
  const visor = document.getElementById('visor-camara');

  if (!window.CameraHelper) {
    mostrarEstadoCamara('El módulo de cámara no está disponible.', 'error');
    return Promise.reject(crearErrorApp(
      'CAMARA_NO_DISPONIBLE',
      'El módulo de cámara no está disponible.'
    ));
  }

  mostrarEstadoCamara('Encendiendo cámara...', '');

  return CameraHelper.iniciarCamara('environment', visor)
    .then(function (info) {
      controlesCamaraActiva(true);
      mostrarEstadoCamara(
        'Cámara activa (' + info.etiqueta + '). Enfoca la evidencia y pulsa Capturar.',
        ''
      );
      return info;
    })
    .catch(function (error) {
      controlesCamaraActiva(false);
      mostrarEstadoCamara(
        error && error.message
          ? error.message
          : 'No fue posible encender la cámara.',
        'error'
      );
      throw error;
    });
}

function apagarCamaraUI() {
  const visor = document.getElementById('visor-camara');

  if (window.CameraHelper) {
    CameraHelper.detenerCamara(visor);
  }
  controlesCamaraAlApagar();
}

function controlesCamaraAlApagar() {
  const btnPreparar = document.getElementById('btn-preparar-camara');
  const preview = document.getElementById('preview-evidencia');
  const tieneEvidencia = preview && !preview.hidden;

  controlesCamaraActiva(false);
  if (btnPreparar) {
    btnPreparar.textContent = tieneEvidencia
      ? 'Tomar otra evidencia'
      : 'Solicitar Acceso a Cámara';
  }
  mostrarEstadoCamara(
    tieneEvidencia
      ? 'Cámara apagada. La evidencia capturada se conserva en el borrador.'
      : 'Cámara apagada.',
    ''
  );
}

function capturarEvidenciaUI() {
  const visor = document.getElementById('visor-camara');
  const canvas = document.getElementById('canvas-compresion');
  const btnCapturar = document.getElementById('btn-capturar-foto');
  const btnPreparar = document.getElementById('btn-preparar-camara');
  const preview = document.getElementById('preview-evidencia');

  if (!window.CameraHelper) {
    mostrarEstadoCamara('El módulo de cámara no está disponible.', 'error');
    return Promise.reject(crearErrorApp(
      'CAMARA_NO_DISPONIBLE',
      'El módulo de cámara no está disponible.'
    ));
  }

  if (btnCapturar) {
    btnCapturar.disabled = true;
  }
  mostrarEstadoCamara('Capturando y comprimiendo evidencia...', '');

  return CameraHelper.capturarEvidencia(visor, canvas)
    .then(function (evidencia) {
      return guardarCambiosBorrador({
        evidenciaFotoBase64: evidencia.dataUrl
      }).then(function () {
        if (preview) {
          preview.src = evidencia.dataUrl;
          preview.hidden = false;
        }
        controlesCamaraActiva(false);
        if (btnPreparar) {
          btnPreparar.textContent = 'Tomar otra evidencia';
        }
        mostrarEstadoCamara(
          'Evidencia guardada: ' + evidencia.ancho + 'x' + evidencia.alto +
            ' px · JPEG 0.7 · ~' + formatearKilobytes(evidencia.bytesAproximados) +
            '. Cámara apagada.',
          'exito'
        );
        return evidencia;
      });
    })
    .catch(function (error) {
      mostrarEstadoCamara(
        error && error.message
          ? error.message
          : 'No fue posible capturar la evidencia.',
        'error'
      );

      if (window.CameraHelper && CameraHelper.estaActiva()) {
        controlesCamaraActiva(true);
      } else {
        controlesCamaraActiva(false);
        if (btnPreparar) {
          btnPreparar.textContent = 'Solicitar Acceso a Cámara';
        }
      }

      throw error;
    })
    .finally(function () {
      if (btnCapturar) {
        btnCapturar.disabled = false;
      }
    });
}

function alternarCamaraUI() {
  const visor = document.getElementById('visor-camara');
  const btnAlternar = document.getElementById('btn-alternar-camara');

  if (!window.CameraHelper) {
    mostrarEstadoCamara('El módulo de cámara no está disponible.', 'error');
    return Promise.resolve(null);
  }

  if (btnAlternar) {
    btnAlternar.disabled = true;
  }
  mostrarEstadoCamara('Cambiando de cámara...', '');

  return CameraHelper.alternarCamara(visor)
    .then(function (info) {
      controlesCamaraActiva(true);
      mostrarEstadoCamara(
        'Cámara activa (' + info.etiqueta + '). Enfoca la evidencia y pulsa Capturar.',
        ''
      );
      return info;
    })
    .catch(function (error) {
      controlesCamaraActiva(false);
      mostrarEstadoCamara(
        error && error.message
          ? error.message
          : 'No fue posible cambiar de cámara.',
        'error'
      );
      throw error;
    })
    .finally(function () {
      if (btnAlternar) {
        btnAlternar.disabled = false;
      }
    });
}

function inicializarFlujoCamara() {
  const btnPreparar = document.getElementById('btn-preparar-camara');
  const btnConfirmar = document.getElementById('btn-confirmar-camara');
  const btnCapturar = document.getElementById('btn-capturar-foto');
  const btnAlternar = document.getElementById('btn-alternar-camara');
  const btnApagar = document.getElementById('btn-apagar-camara');
  const aviso = document.getElementById('aviso-permiso-camara');

  if (!window.CameraHelper) {
    mostrarEstadoCamara('El módulo de cámara no está disponible.', 'error');
    return;
  }

  if (btnPreparar) {
    btnPreparar.addEventListener('click', function () {
      CameraHelper.consultarEstadoPermisoCamara()
        .then(function (estado) {
          if (estado === 'denied') {
            mostrarEstadoCamara(
              'El permiso de cámara está bloqueado. Habilítalo en los ajustes del navegador para capturar la evidencia.',
              'error'
            );
            return;
          }

          if (aviso) {
            aviso.hidden = false;
          }
          mostrarEstadoCamara(
            'Revisa el aviso de privacidad y confirma el acceso a la cámara.',
            ''
          );
        })
        .catch(function () {
          if (aviso) {
            aviso.hidden = false;
          }
          mostrarEstadoCamara(
            'Revisa el aviso de privacidad y confirma el acceso a la cámara.',
            ''
          );
        });
    });
  }

  if (btnConfirmar) {
    btnConfirmar.addEventListener('click', function () {
      if (aviso) {
        aviso.hidden = true;
      }
      encenderCamaraUI().catch(function (error) {
        console.error(
          '[App] Error al encender la cámara:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }

  if (btnCapturar) {
    btnCapturar.addEventListener('click', function () {
      capturarEvidenciaUI().catch(function (error) {
        console.error(
          '[App] Error al capturar la evidencia:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }

  if (btnAlternar) {
    btnAlternar.addEventListener('click', function () {
      alternarCamaraUI().catch(function (error) {
        console.error(
          '[App] Error al alternar la cámara:',
          error && error.codigo ? error.codigo : error
        );
      });
    });
  }

  if (btnApagar) {
    btnApagar.addEventListener('click', apagarCamaraUI);
  }

  window.addEventListener('pagehide', function () {
    CameraHelper.detenerCamara(document.getElementById('visor-camara'));
  });
}

function inicializarHardware() {
  actualizarEstadoBorrador();
  inicializarFlujoGPS();
  inicializarFlujoCamara();
}

// ---------------------------------------------------------------------------
// Modulo 4: reglas sanitarias, captura de lotes, cierre y tablero de acopio
// ---------------------------------------------------------------------------

const catalogosNegocio = {
  categorias: [],
  cadenas: []
};

const TEXTO_SEMAFORO = {
  verde: '● VERDE',
  amarillo: '● AMARILLO',
  rojo: '● ROJO',
  sin_clasificar: '○ SIN CLASIFICAR'
};

const CAMPOS_FORMULARIO_LOTE = {
  idCategoria: 'select-categoria',
  descripcionProducto: 'input-descripcion',
  cantidadCajas: 'input-cajas',
  fechaCaducidad: 'input-caducidad',
  pesoBrutoKg: 'input-peso-bruto',
  pesoMermaKg: 'input-peso-merma'
};

let operacionLoteEnCurso = false;
let cierreEnCurso = false;
let solicitudTablero = 0;
let ultimoConsolidado = null;

function guardarCatalogosNegocio(cadenas, categorias) {
  if (cadenas && cadenas.ok && Array.isArray(cadenas.datos)) {
    catalogosNegocio.cadenas = cadenas.datos.slice();
  }
  if (categorias && categorias.ok && Array.isArray(categorias.datos)) {
    catalogosNegocio.categorias = categorias.datos.slice();
  }
  actualizarVistaPreviaLote();
  actualizarPanelBorrador();
}

function buscarCategoriaNegocio(idCategoria) {
  if (!idCategoria) return null;
  return catalogosNegocio.categorias.find(function (categoria) {
    return categoria.idCategoria === idCategoria;
  }) || null;
}

function nombreCategoriaNegocio(idCategoria) {
  const categoria = buscarCategoriaNegocio(idCategoria);
  return ReglasNegocio.formatearNombreCategoria(categoria ? categoria.nombreCategoria : idCategoria);
}

function formatearKg(valor) {
  const numero = Number(valor);
  const seguro = isFinite(numero) ? numero : 0;
  return seguro.toLocaleString('es-MX', { maximumFractionDigits: 2 }) + ' kg';
}

function formatearPorcentaje(valor) {
  const numero = Number(valor);
  const seguro = isFinite(numero) ? numero : 0;
  return seguro.toLocaleString('es-MX', { maximumFractionDigits: 1 }) + ' %';
}

function crearElemento(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto != null) elemento.textContent = texto;
  return elemento;
}

function crearChipSemaforo(semaforo) {
  return crearElemento(
    'span',
    'semaforo-chip semaforo-' + semaforo,
    TEXTO_SEMAFORO[semaforo] || TEXTO_SEMAFORO.sin_clasificar
  );
}

// Muestra un texto o una lista de mensajes en un contenedor de estado.
function mostrarMensajeNegocio(idElemento, contenido, tipo) {
  const contenedor = document.getElementById(idElemento);
  if (!contenedor) return;

  contenedor.innerHTML = '';
  contenedor.className = 'estado-texto' + (tipo ? ' ' + tipo : '');

  if (!contenido || (Array.isArray(contenido) && !contenido.length)) {
    contenedor.hidden = true;
    return;
  }

  if (Array.isArray(contenido)) {
    contenedor.appendChild(crearElemento('span', '', contenido[0]));
    const lista = crearElemento('ul', 'lista-errores');
    contenido.slice(1).forEach(function (mensaje) {
      lista.appendChild(crearElemento('li', '', mensaje));
    });
    contenedor.appendChild(lista);
  } else {
    contenedor.textContent = contenido;
  }
  contenedor.hidden = false;
}

function valorCampo(idElemento) {
  const campo = document.getElementById(idElemento);
  return campo ? campo.value : '';
}

function leerEntradaLote() {
  const checkFrio = document.getElementById('check-cadena-frio');
  return {
    idCategoria: valorCampo('select-categoria'),
    descripcionProducto: valorCampo('input-descripcion'),
    cantidadCajas: valorCampo('input-cajas'),
    fechaCaducidad: valorCampo('input-caducidad'),
    pesoBrutoKg: valorCampo('input-peso-bruto'),
    pesoMermaKg: valorCampo('input-peso-merma'),
    cadenaFrioConfirmada: Boolean(checkFrio && checkFrio.checked)
  };
}

function marcarCamposInvalidos(errores) {
  const camposConError = {};
  (errores || []).forEach(function (error) {
    if (error.campo) camposConError[error.campo] = true;
  });

  Object.keys(CAMPOS_FORMULARIO_LOTE).forEach(function (campo) {
    const elemento = document.getElementById(CAMPOS_FORMULARIO_LOTE[campo]);
    if (!elemento) return;
    if (camposConError[campo]) {
      elemento.setAttribute('aria-invalid', 'true');
    } else {
      elemento.removeAttribute('aria-invalid');
    }
  });

  const primerError = (errores || []).find(function (error) {
    return error.campo && CAMPOS_FORMULARIO_LOTE[error.campo];
  });
  if (primerError) {
    const elemento = document.getElementById(CAMPOS_FORMULARIO_LOTE[primerError.campo]);
    if (elemento) elemento.focus();
  }
}

// RN-04: el checkbox de cadena de frio solo aparece si la categoria requiere refrigeracion.
function actualizarCampoCadenaFrio(categoria) {
  const campo = document.getElementById('campo-cadena-frio');
  const check = document.getElementById('check-cadena-frio');
  const requiere = ReglasNegocio.requiereCadenaFrio(categoria);

  if (campo) campo.hidden = !requiere;
  if (!requiere && check) check.checked = false;
}

function pintarSemaforoPreview(semaforo, texto) {
  const preview = document.getElementById('semaforo-preview');
  if (!preview) return;
  preview.className = 'semaforo-preview' + (semaforo ? ' semaforo-' + semaforo : '');
  preview.textContent = texto;
}

// RN-02 y RN-03 en vivo mientras se captura el lote.
function actualizarVistaPreviaLote() {
  if (!window.ReglasNegocio) return;

  const entrada = leerEntradaLote();
  const categoria = buscarCategoriaNegocio(entrada.idCategoria);
  actualizarCampoCadenaFrio(categoria);

  if (!categoria || !entrada.fechaCaducidad) {
    pintarSemaforoPreview('', 'Semáforo sanitario: selecciona la categoría y la fecha de caducidad.');
    return;
  }

  const clasificacion = ReglasNegocio.clasificarSemaforo({
    fechaCaducidad: entrada.fechaCaducidad,
    categoria: categoria,
    cadenaFrioConfirmada: entrada.cadenaFrioConfirmada
  });

  if (!clasificacion) {
    pintarSemaforoPreview('', 'La fecha de caducidad no es válida.');
    return;
  }

  let texto = TEXTO_SEMAFORO[clasificacion.semaforo] + ' · ' + clasificacion.etiqueta + '. ' +
    clasificacion.motivo;
  const pesos = ReglasNegocio.calcularPesos(
    entrada.pesoBrutoKg,
    entrada.pesoMermaKg,
    clasificacion.estadoSanitario
  );

  if (pesos) {
    texto += ' Neto aprovechable: ' + formatearKg(pesos.pesoNetoAprovechableKg) +
      ' · Merma: ' + formatearKg(pesos.pesoMermaKg) +
      ' (' + formatearPorcentaje(pesos.porcentajeMerma) + ').';
  } else if (entrada.pesoBrutoKg !== '') {
    texto += ' Revisa los pesos: el bruto debe ser mayor a 0 kg y la merma no puede superarlo.';
  }

  pintarSemaforoPreview(clasificacion.semaforo, texto);
}

function limpiarFormularioLote() {
  const valores = {
    'input-descripcion': '',
    'input-cajas': '1',
    'input-caducidad': '',
    'input-peso-bruto': '',
    'input-peso-merma': '0'
  };
  Object.keys(valores).forEach(function (id) {
    const campo = document.getElementById(id);
    if (campo) campo.value = valores[id];
  });

  const check = document.getElementById('check-cadena-frio');
  if (check) check.checked = false;

  marcarCamposInvalidos([]);
  actualizarVistaPreviaLote();
}

function agregarLoteDesdeFormulario(evento) {
  evento.preventDefault();
  if (operacionLoteEnCurso || !window.ReglasNegocio) return;

  const entrada = leerEntradaLote();
  const categoria = buscarCategoriaNegocio(entrada.idCategoria);
  const evaluacion = ReglasNegocio.evaluarLote(entrada, categoria);

  if (!evaluacion.valido) {
    marcarCamposInvalidos(evaluacion.errores);
    mostrarMensajeNegocio(
      'estado-lote',
      ['Revisa el lote antes de agregarlo:'].concat(evaluacion.errores.map(function (error) {
        return error.mensaje;
      })),
      'error'
    );
    return;
  }

  if (!window.DBHelper || typeof DBHelper.agregarLote !== 'function') {
    mostrarMensajeNegocio('estado-lote', 'El almacenamiento local no está disponible.', 'error');
    return;
  }

  const boton = document.getElementById('btn-agregar-lote');
  operacionLoteEnCurso = true;
  if (boton) boton.disabled = true;
  marcarCamposInvalidos([]);

  asegurarBorradorActivo()
    .then(function (manifiesto) {
      return DBHelper.agregarLote(manifiesto.folioDonacion, evaluacion.lote);
    })
    .then(function (manifiesto) {
      borradorActivo = manifiesto;
      actualizarEstadoBorrador();
      limpiarFormularioLote();

      const clasificacion = evaluacion.clasificacion;
      mostrarMensajeNegocio(
        'estado-lote',
        'Lote agregado: ' + evaluacion.lote.descripcionProducto + ' · ' +
          TEXTO_SEMAFORO[clasificacion.semaforo] + ' ' + clasificacion.etiqueta +
          ' · neto ' + formatearKg(evaluacion.lote.pesoNetoAprovechableKg) + '.',
        clasificacion.semaforo === 'rojo' ? 'alerta' : 'exito'
      );
    })
    .catch(function (error) {
      mostrarMensajeNegocio(
        'estado-lote',
        error && error.message ? error.message : 'No se pudo agregar el lote.',
        'error'
      );
    })
    .finally(function () {
      operacionLoteEnCurso = false;
      if (boton) boton.disabled = false;
    });
}

function renderizarLotesBorrador() {
  const lista = document.getElementById('lista-lotes-borrador');
  if (!lista || !window.ReglasNegocio) return;

  lista.innerHTML = '';
  const lotes = borradorActivo && borradorActivo.estatusSync === 'en_carga' && Array.isArray(borradorActivo.lotes)
    ? borradorActivo.lotes
    : [];

  if (!lotes.length) {
    lista.appendChild(crearElemento('li', 'item-vacio', 'Aún no hay lotes agregados en borrador.'));
    return;
  }

  lotes.forEach(function (lote) {
    const info = ReglasNegocio.obtenerInfoEstado(lote.estadoSanitario);
    const dias = ReglasNegocio.calcularDiasRestantes(lote.fechaCaducidad);
    const item = crearElemento('li', 'lote-item borde-' + info.semaforo);

    const encabezado = crearElemento('div', 'lote-encabezado');
    encabezado.appendChild(crearChipSemaforo(info.semaforo));
    encabezado.appendChild(crearElemento('strong', '', lote.descripcionProducto || 'Producto sin descripción'));
    item.appendChild(encabezado);

    let textoCaducidad = 'caduca ' + (lote.fechaCaducidad || 'sin fecha');
    if (dias !== null) {
      textoCaducidad += dias < 0
        ? ' (caducado hace ' + Math.abs(dias) + ' d)'
        : ' (' + dias + ' d restantes)';
    }

    item.appendChild(crearElemento(
      'p',
      'lote-detalle',
      nombreCategoriaNegocio(lote.idCategoria) + ' · ' + (lote.cantidadCajas || 0) + ' caja(s) · ' +
        textoCaducidad + ' · ' + info.etiqueta
    ));
    item.appendChild(crearElemento(
      'p',
      'lote-detalle',
      'Bruto ' + formatearKg(lote.pesoBrutoKg) + ' · Merma ' + formatearKg(lote.pesoMermaKg) +
        ' · Neto ' + formatearKg(lote.pesoNetoAprovechableKg)
    ));

    const botonEliminar = crearElemento('button', 'btn btn-peligro btn-chico', 'Eliminar lote');
    botonEliminar.type = 'button';
    botonEliminar.dataset.idLote = lote.idLote;
    item.appendChild(botonEliminar);

    lista.appendChild(item);
  });
}

function eliminarLoteBorrador(idLote) {
  if (!borradorActivo || borradorActivo.estatusSync !== 'en_carga' || operacionLoteEnCurso) return;

  const lote = (borradorActivo.lotes || []).find(function (item) {
    return item.idLote === idLote;
  });
  const descripcion = lote ? lote.descripcionProducto : idLote;
  if (!window.confirm('¿Eliminar el lote "' + descripcion + '" del borrador?')) return;

  operacionLoteEnCurso = true;
  DBHelper.eliminarLote(borradorActivo.folioDonacion, idLote)
    .then(function (manifiesto) {
      borradorActivo = manifiesto;
      actualizarEstadoBorrador();
      mostrarMensajeNegocio('estado-lote', 'Lote eliminado: ' + descripcion + '.', '');
    })
    .catch(function (error) {
      mostrarMensajeNegocio(
        'estado-lote',
        error && error.message ? error.message : 'No se pudo eliminar el lote.',
        'error'
      );
    })
    .finally(function () {
      operacionLoteEnCurso = false;
    });
}

// Resumen del borrador y requisitos pendientes de RN-07 antes del cierre.
function actualizarResumenCierre() {
  const contenedor = document.getElementById('resumen-cierre');
  if (!contenedor || !window.ReglasNegocio) return;

  // Un error de cierre anterior deja de ser vigente cuando cambia el borrador.
  const estadoCierre = document.getElementById('estado-cierre');
  if (estadoCierre && estadoCierre.classList.contains('error')) {
    mostrarMensajeNegocio('estado-cierre', '', '');
  }

  contenedor.innerHTML = '';
  if (!borradorActivo || borradorActivo.estatusSync !== 'en_carga') {
    contenedor.textContent = 'Sin borrador activo. Valida la llegada o agrega un lote para iniciar.';
    return;
  }

  const validacion = ReglasNegocio.validarCierre(borradorActivo, {
    observaciones: valorCampo('input-observaciones'),
    categorias: catalogosNegocio.categorias
  });
  const resumen = validacion.resumen;

  contenedor.appendChild(crearElemento(
    'p',
    'resumen-linea',
    resumen.totalLotes + ' lote(s) · ' + resumen.totalCajas + ' caja(s) · Neto ' +
      formatearKg(resumen.pesoNetoAprovechableKg) + ' · Merma ' + formatearKg(resumen.pesoMermaKg) +
      ' (' + formatearPorcentaje(resumen.porcentajeMerma) + ')'
  ));

  const evidencia = validacion.requiereEvidencia
    ? (borradorActivo.evidenciaFotoBase64 ? 'requerida y capturada' : 'requerida')
    : (borradorActivo.evidenciaFotoBase64 ? 'capturada (opcional)' : 'no requerida');
  contenedor.appendChild(crearElemento(
    'p',
    'resumen-linea',
    'Ubicación: ' + (borradorActivo.validacionUbicacion || 'sin validar') + ' · Evidencia: ' + evidencia
  ));

  if (validacion.valido) {
    contenedor.appendChild(crearElemento('p', 'requisito-ok', '✔ Listo para cerrar y firmar.'));
    return;
  }

  contenedor.appendChild(crearElemento('p', 'requisito-pendiente', 'Pendiente antes de cerrar:'));
  const lista = crearElemento('ul', 'lista-errores');
  validacion.errores.forEach(function (error) {
    lista.appendChild(crearElemento('li', 'requisito-pendiente', error.mensaje));
  });
  contenedor.appendChild(lista);
}

function actualizarPanelBorrador() {
  renderizarLotesBorrador();
  actualizarResumenCierre();
}

// Deja la vista de recoleccion lista para la siguiente sucursal.
function reiniciarRecoleccionTrasCierre() {
  borradorActivo = null;

  if (window.CameraHelper) {
    CameraHelper.detenerCamara(document.getElementById('visor-camara'));
  }
  controlesCamaraActiva(false);

  const preview = document.getElementById('preview-evidencia');
  if (preview) {
    preview.removeAttribute('src');
    preview.hidden = true;
  }
  const btnPrepararCamara = document.getElementById('btn-preparar-camara');
  if (btnPrepararCamara) btnPrepararCamara.textContent = 'Solicitar Acceso a Cámara';
  mostrarEstadoCamara('Cámara inactiva.', '');

  mostrarBloque('aviso-permiso-camara', false);
  mostrarBloque('aviso-permiso-gps', false);
  mostrarBloque('bloque-plan-b-gps', false);
  mostrarBloque('bloque-justificacion-gps', false);
  mostrarEstadoGps('Ubicación sin validar.', '');

  ['input-folio-anden', 'input-justificacion-ubicacion', 'input-observaciones', 'select-sucursal']
    .forEach(function (id) {
      const campo = document.getElementById(id);
      if (campo) campo.value = '';
    });

  limpiarFormularioLote();
  mostrarMensajeNegocio('estado-lote', '', '');
  actualizarEstadoBorrador();
}

// RN-07: valida, confirma y cierra el manifiesto (en_carga -> pendiente).
function cerrarManifiestoActual() {
  if (cierreEnCurso || !window.ReglasNegocio) return;

  if (!borradorActivo || borradorActivo.estatusSync !== 'en_carga') {
    mostrarMensajeNegocio(
      'estado-cierre',
      'No hay un borrador en carga. Valida la llegada o agrega un lote antes de cerrar.',
      'error'
    );
    return;
  }

  const boton = document.getElementById('btn-cerrar-manifiesto');
  const observaciones = valorCampo('input-observaciones').trim();
  const folio = borradorActivo.folioDonacion;

  cierreEnCurso = true;
  if (boton) boton.disabled = true;
  mostrarMensajeNegocio('estado-cierre', 'Validando reglas de cierre...', '');

  DBHelper.obtenerManifiesto(folio)
    .then(function (manifiesto) {
      if (!manifiesto) {
        throw crearErrorApp('MANIFIESTO_NO_ENCONTRADO', 'No se encontró el manifiesto ' + folio + ' en IndexedDB.');
      }

      const validacion = ReglasNegocio.validarCierre(manifiesto, {
        observaciones: observaciones,
        categorias: catalogosNegocio.categorias
      });

      if (!validacion.valido) {
        mostrarMensajeNegocio(
          'estado-cierre',
          ['No se puede cerrar todavía:'].concat(validacion.errores.map(function (error) {
            return error.mensaje;
          })),
          'error'
        );
        return null;
      }

      const resumen = validacion.resumen;
      const confirmado = window.confirm(
        '¿Cerrar y firmar el manifiesto ' + folio + '?\n\n' +
        resumen.totalLotes + ' lote(s) · Neto ' + formatearKg(resumen.pesoNetoAprovechableKg) +
        ' · Merma ' + formatearKg(resumen.pesoMermaKg) + ' (' + formatearPorcentaje(resumen.porcentajeMerma) + ')\n\n' +
        'Después del cierre ya no se podrá modificar.'
      );
      if (!confirmado) {
        mostrarMensajeNegocio('estado-cierre', 'Cierre cancelado. El borrador sigue en carga.', '');
        return null;
      }

      return DBHelper.cerrarManifiesto(folio, {
        observacionesRecoleccion: observaciones,
        confirmacionCadenaFrio: validacion.confirmacionCadenaFrio
      }).then(function () {
        reiniciarRecoleccionTrasCierre();
        mostrarMensajeNegocio(
          'estado-cierre',
          'Manifiesto ' + folio + ' cerrado y pendiente de sincronizar. Se enviará automáticamente al haber conexión.',
          'exito'
        );
        cargarBandejaOutbox();
        actualizarTablero();
        // El envio puede tardar (respaldo online en Safari/iOS): no bloquea el siguiente cierre.
        if (window.SyncClient && typeof SyncClient.programarSiHayPendientes === 'function') {
          SyncClient.programarSiHayPendientes();
        }
        return null;
      });
    })
    .catch(function (error) {
      mostrarMensajeNegocio(
        'estado-cierre',
        error && error.message ? error.message : 'No se pudo cerrar el manifiesto.',
        'error'
      );
    })
    .finally(function () {
      cierreEnCurso = false;
      if (boton) boton.disabled = false;
    });
}

// Tablero: consolidado remoto (Network First) + bitacora local + pendientes del outbox.
function obtenerConsolidadoRemoto() {
  return fetch('./data/manifiestos.json')
    .then(function (respuesta) {
      return respuesta.ok ? respuesta.json() : [];
    })
    .then(function (datos) {
      return Array.isArray(datos) ? datos : [];
    })
    .catch(function () {
      return [];
    });
}

function leerLocalSeguro(nombreMetodo) {
  if (!window.DBHelper || typeof DBHelper[nombreMetodo] !== 'function') {
    return Promise.resolve([]);
  }
  return DBHelper[nombreMetodo]().catch(function (error) {
    console.warn('[App] No se pudo leer ' + nombreMetodo + ':', error && error.codigo ? error.codigo : error);
    return [];
  });
}

function obtenerRegistrosAcopio() {
  return Promise.all([
    obtenerConsolidadoRemoto(),
    leerLocalSeguro('obtenerBitacoraAcopio'),
    leerLocalSeguro('obtenerPendientes')
  ]).then(function (resultados) {
    const porFolio = {};
    const origen = { remotos: 0, bitacora: 0, pendientes: 0 };

    resultados[0].forEach(function (manifiesto) {
      if (!manifiesto || !manifiesto.folioDonacion || manifiesto.estatusSync === 'en_carga') return;
      porFolio[manifiesto.folioDonacion] = Object.assign({}, manifiesto, { estatusSync: 'sincronizado' });
      origen.remotos += 1;
    });
    resultados[1].forEach(function (registro) {
      if (!registro || !registro.folioDonacion) return;
      porFolio[registro.folioDonacion] = Object.assign({}, registro, { estatusSync: 'sincronizado' });
      origen.bitacora += 1;
    });
    resultados[2].forEach(function (manifiesto) {
      if (!manifiesto || !manifiesto.folioDonacion) return;
      porFolio[manifiesto.folioDonacion] = Object.assign({}, manifiesto, { estatusSync: 'pendiente' });
      origen.pendientes += 1;
    });

    return {
      registros: Object.keys(porFolio).map(function (folio) {
        return porFolio[folio];
      }),
      origen: origen
    };
  });
}

function asignarTexto(idElemento, texto) {
  const elemento = document.getElementById(idElemento);
  if (elemento) elemento.textContent = texto;
}

function obtenerComunidades() {
  const valor = Math.floor(Number(valorCampo('input-comunidades')));
  return isFinite(valor) && valor >= 1 ? Math.min(valor, 500) : 1;
}

function renderizarDistribucion() {
  const lista = document.getElementById('lista-distribucion');
  if (!lista || !ultimoConsolidado) return;

  lista.innerHTML = '';
  if (ultimoConsolidado.totales.pesoNetoAprovechableKg <= 0) {
    lista.appendChild(crearElemento('li', 'item-vacio', 'Sin kilos aprovechables para distribuir todavía.'));
    return;
  }

  const comunidades = obtenerComunidades();
  ReglasNegocio.calcularDistribucionEquitativa(ultimoConsolidado.porCategoria, comunidades)
    .forEach(function (categoria) {
      const item = crearElemento('li', 'fila-distribucion');
      const encabezado = crearElemento('div', 'fila-encabezado');
      encabezado.appendChild(crearElemento(
        'strong',
        '',
        categoria.nombre + (categoria.requiereRefrigeracion ? ' ❄' : '')
      ));
      encabezado.appendChild(crearElemento(
        'span',
        '',
        formatearKg(categoria.pesoNetoAprovechableKg) + ' · ' + formatearPorcentaje(categoria.porcentajeDelTotal)
      ));
      item.appendChild(encabezado);

      const barra = crearElemento('div', 'barra');
      barra.setAttribute('role', 'presentation');
      const relleno = crearElemento('div', 'barra-relleno');
      relleno.style.width = Math.min(categoria.porcentajeDelTotal, 100) + '%';
      barra.appendChild(relleno);
      item.appendChild(barra);

      let detalle = formatearKg(categoria.kgPorComunidad) + ' por comunidad (' + comunidades + ')';
      if (categoria.remanenteKg > 0) {
        detalle += ' · remanente ' + formatearKg(categoria.remanenteKg);
      }
      if (categoria.netoConsumoInmediatoKg > 0) {
        detalle += ' · consumo inmediato ' + formatearKg(categoria.netoConsumoInmediatoKg);
      }
      item.appendChild(crearElemento('p', 'lote-detalle', detalle));
      lista.appendChild(item);
    });
}

function renderizarMermasPorCadena() {
  const lista = document.getElementById('lista-mermas-cadena');
  if (!lista || !ultimoConsolidado) return;

  lista.innerHTML = '';
  if (!ultimoConsolidado.porCadena.length) {
    lista.appendChild(crearElemento('li', 'item-vacio', 'Sin manifiestos cerrados todavía.'));
    return;
  }

  ultimoConsolidado.porCadena.forEach(function (cadena) {
    const item = crearElemento('li', 'fila-distribucion');
    const encabezado = crearElemento('div', 'fila-encabezado');
    encabezado.appendChild(crearElemento('strong', '', cadena.nombre));
    encabezado.appendChild(crearElemento('span', '', formatearPorcentaje(cadena.porcentajeMerma) + ' merma'));
    item.appendChild(encabezado);

    const barra = crearElemento('div', 'barra');
    barra.setAttribute('role', 'presentation');
    const relleno = crearElemento('div', 'barra-relleno barra-merma');
    relleno.style.width = Math.min(cadena.porcentajeMerma, 100) + '%';
    barra.appendChild(relleno);
    item.appendChild(barra);

    item.appendChild(crearElemento(
      'p',
      'lote-detalle',
      cadena.manifiestos + ' manifiesto(s) · ' + cadena.lotes + ' lote(s) · Bruto ' +
        formatearKg(cadena.pesoBrutoKg) + ' · Merma ' + formatearKg(cadena.pesoMermaKg) +
        ' · Neto ' + formatearKg(cadena.pesoNetoAprovechableKg)
    ));
    lista.appendChild(item);
  });
}

function renderizarTablero(consolidado, origen) {
  const totales = consolidado.totales;

  asignarTexto('metrica-manifiestos', String(totales.manifiestos));
  asignarTexto(
    'metrica-manifiestos-detalle',
    totales.pendientes + ' pendientes de envío · ' + totales.sinDonacion + ' sin donación'
  );
  asignarTexto('metrica-lotes', String(totales.lotes));
  asignarTexto('metrica-lotes-detalle', totales.cajas + ' cajas');
  asignarTexto('metrica-kg-neto', formatearKg(totales.pesoNetoAprovechableKg));
  asignarTexto('metrica-kg-bruto', 'de ' + formatearKg(totales.pesoBrutoKg) + ' brutos');
  asignarTexto('metrica-kg-merma', formatearKg(totales.pesoMermaKg));
  asignarTexto('metrica-porcentaje-merma', formatearPorcentaje(totales.porcentajeMerma) + ' del peso bruto');
  asignarTexto('semaforo-total-verde', String(consolidado.porSemaforo.verde));
  asignarTexto('semaforo-total-amarillo', String(consolidado.porSemaforo.amarillo));
  asignarTexto('semaforo-total-rojo', String(consolidado.porSemaforo.rojo));

  const hora = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  asignarTexto(
    'estado-tablero',
    'Fuentes: ' + origen.remotos + ' consolidado(s) remoto(s) · ' + origen.bitacora +
      ' en bitácora local · ' + origen.pendientes + ' pendiente(s) · actualizado ' + hora
  );

  renderizarDistribucion();
  renderizarMermasPorCadena();
}

function actualizarTablero() {
  if (!window.ReglasNegocio) return Promise.resolve(null);

  solicitudTablero += 1;
  const solicitud = solicitudTablero;
  asignarTexto('estado-tablero', 'Consolidando acopio...');

  return obtenerRegistrosAcopio()
    .then(function (resultado) {
      if (solicitud !== solicitudTablero) return null;
      ultimoConsolidado = ReglasNegocio.consolidarAcopio(resultado.registros, catalogosNegocio);
      renderizarTablero(ultimoConsolidado, resultado.origen);
      return ultimoConsolidado;
    })
    .catch(function (error) {
      console.error('[App] No se pudo consolidar el tablero:', error);
      if (solicitud === solicitudTablero) {
        asignarTexto('estado-tablero', 'No se pudo consolidar el acopio.');
      }
      return null;
    });
}

function inicializarModuloNegocio() {
  if (!window.ReglasNegocio) {
    pintarSemaforoPreview('', 'El motor de reglas sanitarias no está disponible.');
    return;
  }

  const formulario = document.getElementById('form-lote');
  if (formulario) {
    formulario.addEventListener('submit', agregarLoteDesdeFormulario);
    formulario.addEventListener('input', actualizarVistaPreviaLote);
    formulario.addEventListener('change', actualizarVistaPreviaLote);
  }

  const listaLotes = document.getElementById('lista-lotes-borrador');
  if (listaLotes) {
    listaLotes.addEventListener('click', function (evento) {
      const boton = evento.target.closest('[data-id-lote]');
      if (boton) eliminarLoteBorrador(boton.dataset.idLote);
    });
  }

  const observaciones = document.getElementById('input-observaciones');
  if (observaciones) observaciones.addEventListener('input', actualizarResumenCierre);

  const btnCerrar = document.getElementById('btn-cerrar-manifiesto');
  if (btnCerrar) btnCerrar.addEventListener('click', cerrarManifiestoActual);

  const btnTablero = document.getElementById('btn-actualizar-tablero');
  if (btnTablero) btnTablero.addEventListener('click', actualizarTablero);

  const inputComunidades = document.getElementById('input-comunidades');
  if (inputComunidades) inputComunidades.addEventListener('input', renderizarDistribucion);

  document.querySelectorAll('.tab-btn').forEach(function (boton) {
    boton.addEventListener('click', function () {
      if (boton.getAttribute('data-vista') === 'vista-tablero') {
        actualizarTablero();
      }
    });
  });

  document.addEventListener('sync-estado', function (evento) {
    const tipo = evento.detail && evento.detail.tipo;
    if (tipo === 'MANIFIESTO_SINCRONIZADO' || tipo === 'SYNC_RESUMEN' || tipo === 'SYNC_FINALIZADO') {
      actualizarTablero();
    }
  });

  actualizarVistaPreviaLote();
}

inicializarModuloNegocio();

// Arranque inicial
inicializarHardware();
verificarEntornoIOS();
actualizarBadgeRed();
inicializarNavegacion();
cargarCatalogosIniciales().then(function () {
  recuperarBorradorActivo();
});
importarSemillaHistorial().then(function () {
  cargarHistorialManifiestos();
});

function renderizarOutbox(manifiestos) {
  const lista = document.getElementById('lista-outbox');
  if (!lista) return;

  lista.innerHTML = '';
  if (!manifiestos || !manifiestos.length) {
    const vacio = document.createElement('li');
    vacio.className = 'item-vacio';
    vacio.textContent = 'Sin manifiestos pendientes en IndexedDB.';
    lista.appendChild(vacio);
    return;
  }

  manifiestos.forEach((manifiesto) => {
    const item = document.createElement('li');
    const cantidadLotes = manifiesto.lotes ? manifiesto.lotes.length : 0;
    item.textContent = manifiesto.folioDonacion +
      ' | Sucursal: ' + manifiesto.idSucursal +
      ' | Lotes: ' + cantidadLotes +
      ' | Estado: ' + manifiesto.estatusSync;
    lista.appendChild(item);
  });
}

function cargarBandejaOutbox() {
  if (!window.DBHelper || typeof DBHelper.obtenerPendientes !== 'function') {
    return Promise.resolve();
  }

  return DBHelper.obtenerPendientes()
    .then(renderizarOutbox)
    .catch((error) => {
      console.error('[App] No se pudo consultar la bandeja local:', error && error.codigo ? error.codigo : error);
      const lista = document.getElementById('lista-outbox');
      if (!lista) return;
      lista.innerHTML = '';
      const item = document.createElement('li');
      item.className = 'item-vacio';
      item.textContent = 'No se pudo consultar la bandeja local.';
      lista.appendChild(item);
    });
}

document.getElementById('btn-recargar-historial').addEventListener('click', () => {
  cargarHistorialManifiestos();
  cargarBandejaOutbox();
});

document.querySelectorAll('.tab-btn').forEach((boton) => {
  boton.addEventListener('click', () => {
    if (boton.getAttribute('data-vista') === 'vista-historial') {
      cargarHistorialManifiestos();
      cargarBandejaOutbox();
    }
  });
});

cargarBandejaOutbox();

// ---------------------------------------------------------------------------
// Modulo 3: sincronizacion en segundo plano, respaldo online y estado en UI
// ---------------------------------------------------------------------------

function mostrarModoSync() {
  const etiqueta = document.getElementById('modo-sync');
  if (!etiqueta || !window.SyncClient) return;

  etiqueta.textContent = SyncClient.USAR_RESPALDO
    ? 'Modo: respaldo por evento online (sin SyncManager)'
    : 'Modo: Background Sync API (evento sync)';
}

function actualizarEstadoSync(mensaje) {
  const estado = document.getElementById('estado-sync');
  if (!estado) return;

  const tipo = mensaje && mensaje.tipo;
  let texto = '';
  let clase = '';

  if (tipo === 'SYNC_INICIADO') {
    texto = 'Sincronizando manifiestos pendientes...';
    clase = 'activo';
  } else if (tipo === 'SYNC_PROGRAMADO') {
    texto = 'Background Sync registrado. Se enviará al recuperar conexión.';
    clase = 'activo';
  } else if (tipo === 'MANIFIESTO_SINCRONIZADO') {
    texto = 'Manifiesto sincronizado: ' + mensaje.folioDonacion;
    clase = 'exito';
  } else if (tipo === 'MANIFIESTO_FALLIDO') {
    texto = 'Falló el manifiesto ' + mensaje.folioDonacion + ' (' +
      (mensaje.codigo || 'SYNC_FALLIDO') + '). Queda pendiente para reintento.';
    clase = 'error';
  } else if (tipo === 'SYNC_EN_ESPERA') {
    texto = 'Sin conexión. Los manifiestos se enviarán automáticamente al reconectar.';
    clase = 'activo';
  } else if (tipo === 'SIN_PENDIENTES') {
    texto = 'Sin manifiestos pendientes por sincronizar.';
    clase = 'exito';
  } else if (tipo === 'SYNC_RESUMEN' && mensaje.resumen) {
    texto = 'Resumen: ' + mensaje.resumen.exitos + ' sincronizados, ' +
      mensaje.resumen.fallos + ' pendientes de ' + mensaje.resumen.total + '.';
    clase = mensaje.resumen.fallos > 0 ? 'error' : 'exito';
  } else if (tipo === 'SYNC_FINALIZADO' && mensaje.resumen) {
    texto = 'Sincronización finalizada: ' + mensaje.resumen.exitos +
      ' de ' + mensaje.resumen.total + ' manifiestos.';
    clase = mensaje.resumen.fallos > 0 ? 'error' : 'exito';
  } else if (tipo === 'SYNC_ERROR' || tipo === 'SYNC_REGISTRO_FALLIDO') {
    texto = 'Error de sincronización: ' + (mensaje.mensaje || 'No se pudo completar.');
    clase = 'error';
  } else {
    return;
  }

  estado.textContent = texto;
  estado.className = 'estado-sync' + (clase ? ' ' + clase : '');
}

document.addEventListener('sync-estado', (evento) => {
  const mensaje = evento.detail || {};
  actualizarEstadoSync(mensaje);

  if (mensaje.tipo === 'MANIFIESTO_SINCRONIZADO' ||
      mensaje.tipo === 'SYNC_RESUMEN' ||
      mensaje.tipo === 'SYNC_FINALIZADO') {
    cargarHistorialManifiestos();
    cargarBandejaOutbox();
  }
});

function configurarBotonSincronizar() {
  const boton = document.getElementById('btn-sincronizar');
  if (!boton || !window.SyncClient) return;

  boton.addEventListener('click', () => {
    boton.disabled = true;
    actualizarEstadoSync({ tipo: 'SYNC_INICIADO' });

    SyncClient.solicitarSincronizacion()
      .catch((error) => {
        console.error('[App] Error al solicitar sincronización:', error && error.codigo ? error.codigo : error);
      })
      .finally(() => {
        boton.disabled = false;
      });
  });
}

function construirFechaIsoEnDias(dias) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + dias);
  return fecha.toISOString().slice(0, 10);
}

function configurarDemoPendiente() {
  const boton = document.getElementById('btn-crear-pendiente-demo');
  if (!boton) return;

  let esDemo = false;
  try {
    esDemo = new URLSearchParams(window.location.search).has('demo');
  } catch (error) {
    esDemo = false;
  }
  if (!esDemo) return;
  boton.hidden = false;

  boton.addEventListener('click', () => {
    if (!window.DBHelper) return;
    boton.disabled = true;
    let folioDemo = '';

    DBHelper.crearManifiesto({ idSucursal: 'SUC-001', idRecolector: 'REC-01' })
      .then((manifiesto) => {
        folioDemo = manifiesto.folioDonacion;
        return DBHelper.agregarLote(folioDemo, {
          idCategoria: 'CAT-PAN',
          descripcionProducto: 'Lote de prueba (demo Módulo 3)',
          cantidadCajas: 2,
          pesoBrutoKg: 12,
          pesoMermaKg: 1,
          pesoNetoAprovechableKg: 11,
          fechaCaducidad: construirFechaIsoEnDias(5),
          estadoSanitario: 'apto'
        });
      })
      .then(() => DBHelper.cerrarManifiesto(folioDemo, {
        observacionesRecoleccion: 'Manifiesto generado para probar la sincronización (demo Módulo 3).'
      }))
      .then(() => cargarBandejaOutbox())
      .then(() => SyncClient.programarSiHayPendientes())
      .catch((error) => {
        console.error('[App] No se pudo crear el pendiente de prueba:', error && error.codigo ? error.codigo : error);
      })
      .finally(() => {
        boton.disabled = false;
      });
  });
}

mostrarModoSync();
configurarBotonSincronizar();
configurarDemoPendiente();

if (window.SyncClient && typeof SyncClient.programarSiHayPendientes === 'function') {
  SyncClient.programarSiHayPendientes();
}
