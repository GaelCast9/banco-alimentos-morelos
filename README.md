# BancoAlimentos Morelos – Plataforma PWA de Trazabilidad

Aplicación Web Progresiva (PWA) **Offline-First** desarrollada 100% en JavaScript Vanilla (sin frameworks, sin librerías externas y sin `async/await`), desplegada en GitHub Pages con rutas relativas (`./`).

## Equipo

- Gael Castañeda Beltrán
- Rosales García Josue Manuel
- Victor Javier Brito Vega
- Martín Antonio Joaquín Landa
- Juan Manuel Chávez Arredondo

## Estrategias de Caché (`sw.js`)

| Caché | Recurso | Estrategia | Control de Frescura / Cuota |
| :--- | :--- | :--- | :--- |
| `ba-static-v1` | App Shell (`index.html`, `styles.css`, `manifest.json`, módulos JS, iconos `192x192` y `512x512`) | **Cache First** | Versionado de caché y limpieza automática en `activate`. |
| `ba-catalogos-v1` | Catálogos (`cadenas-comerciales`, `recolectores`, `categorias-producto`) | **Cache First con TTL** | Cabecera personalizada `x-sw-timestamp` con vigencia de **24 horas** y respaldo offline si falla la red. |
| `ba-manifiestos-v1` | Historial consolidado de manifiestos | **Network First con Fallback a Caché** | Cuota dinámica limitada a **30 manifiestos** con expulsión **FIFO**. |

## Esquema de Object Stores (`IndexedDB`)

- `cadenas_tiendas` *(por documentar – Integrante 2)*
- `categorias_alimento` *(por documentar – Integrante 2)*
- `outbox_donaciones` *(por documentar – Integrante 2)*
- `bitacora_acopio` *(por documentar – Integrante 2)*

## Reglas Sanitarias y de Negocio

- **RN-01 a RN-07** *(por documentar – Integrantes 3 y 4)*
