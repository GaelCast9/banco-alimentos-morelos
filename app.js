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

function cargarCatalogosIniciales() {
  return Promise.all([
    obtenerJsonConMeta('./data/cadenas-comerciales.json'),
    obtenerJsonConMeta('./data/recolectores.json'),
    obtenerJsonConMeta('./data/categorias-producto.json')
  ])
    .then((resultados) => {
      const cadenas = resultados[0].datos;
      const recolectores = resultados[1].datos;
      const categorias = resultados[2].datos;
      const usoCache = resultados[0].desdeCacheTTL;

      poblarSelectSucursales(cadenas);
      poblarSelectRecolectores(recolectores);
      poblarSelectCategorias(categorias);

      const etiquetaFuente = document.getElementById('fuente-catalogos');
      if (etiquetaFuente) {
        etiquetaFuente.textContent = usoCache
          ? 'Catálogos: desde Cache API (TTL 24h)'
          : 'Catálogos: descargados de red';
      }

      const mSuc = document.getElementById('metrica-sucursales');
      const mCat = document.getElementById('metrica-categorias');
      if (mSuc) mSuc.textContent = cadenas.length;
      if (mCat) mCat.textContent = categorias.length;
    })
    .catch((error) => {
      console.error('[App] Error cargando catálogos:', error);
      const etiquetaFuente = document.getElementById('fuente-catalogos');
      if (etiquetaFuente) {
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

document.getElementById('btn-recargar-historial').addEventListener('click', cargarHistorialManifiestos);
