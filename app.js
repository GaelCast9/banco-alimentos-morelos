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

// Carga de historial de manifiestos (Network First + FIFO)
function cargarHistorialManifiestos() {
  const estado = document.getElementById('estado-historial');
  const lista = document.getElementById('lista-historial-manifiestos');
  if (estado) estado.textContent = 'Consultando manifiestos...';

  return fetch('./data/manifiestos.json')
    .then((respuesta) => {
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
      return respuesta.json();
    })
    .then((manifiestos) => {
      if (estado) {
        estado.textContent = `Se cargaron ${manifiestos.length} manifiestos consolidados.`;
      }
      if (!lista) return;
      lista.innerHTML = '';

      manifiestos.forEach((m) => {
        const li = document.createElement('li');
        li.textContent = `${m.folioDonacion} | Sucursal: ${m.idSucursal} | Lotes: ${m.lotes.length} | Estado: ${m.estatusSync}`;
        lista.appendChild(li);
      });
    })
    .catch((error) => {
      if (estado) {
        estado.textContent = `No se pudo obtener historial: ${error.message}`;
      }
    });
}

// Arranque inicial
verificarEntornoIOS();
actualizarBadgeRed();
inicializarNavegacion();
cargarCatalogosIniciales();
cargarHistorialManifiestos();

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
