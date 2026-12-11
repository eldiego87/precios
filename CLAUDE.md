# precios — Lista de precios + facturación (Casas TDA)

Sistema web propio de Diego (Factura C, ~110 ítems).
Reemplaza su Google Sheets "PRECIOS". Interfaz en español con voseo. Diego no es programador:
explicar simple y guiarlo paso a paso (ver `../form3/CLAUDE.md`, mismo esquema y forma de trabajo).

## Etapas
1. **Lista de precios web** ← actual. PC: 3 columnas (categorías | productos | cotización rápida). Celular/tablet (≤ 900 px): misma página adaptable.
2. Cotizaciones con cliente, ítems provisorios, guardado congelado y lista "línea de ensamblaje" ← hecho (11/11/2026)
3. Facturación real por **web service de ARCA (WSFE)** con certificado; primero homologación.
   Necesita parte servidor (Cloud Functions → plan Blaze: consultarlo con Diego antes).
4. Multiusuario para otros contribuyentes (delegación del servicio WSFE al CUIT de Diego), solo si funciona bien.

Descartado: embeber ARCA en un iframe (la política de mismo origen impide completar sus campos).

## Archivos
| Archivo | Qué es |
|---|---|
| `index.html`, `estilos.css` | Página única (claro/oscuro, apta iPhone). |
| `app.js` | Interfaz: búsqueda, filtros por categoría/favoritos, editor, cotización, importar/exportar. |
| `calculo.js` | Precios, búsqueda sin tildes, `leerNumero` ("1.535" = 1535). Sin dependencias. |
| `datos.js` | Firebase (SDK web 12.4.0 de gstatic, sin build). |
| `dolar.js` | Dólar actual BNA billete venta: CriptoYa (`bancostodos` → `bna.ask`), si falla DolarApi (`oficial`). |
| `arca.js` | "Copiar para ARCA" (texto `ARCA-ITEMS1{json}`) + código del marcador (bookmarklet) "Pegar en ARCA". |
| `pdf.js` + `logo.png` | PDF de cotización guardada (jsPDF 2.5.1 de cdnjs, carga diferida). Logo recortado del fondo de form3. |
| `excel.js` | Importa la planilla de Diego / exporta copia. SheetJS 0.18.5 de cdnjs, carga diferida. |
| `facturas.html`, `facturas.js`, `facturas.css` | Página aparte "Facturas": carga de PDF de ARCA, lista con filtros, clientes por grupo. |
| `leer-factura.js` | Lee el PDF de un comprobante de ARCA (pdf.js 5.4.394 de cdnjs, carga diferida). `interpretar()` es pura. |
| `exportar.js` | Facturas → Excel/CSV (SheetJS de `excel.js`): lista filtrada y respaldo completo. |
| `abonos.js` | Pestaña Abonos de Facturas: control de abonos sin facturar (+ ajuste por inflación). |
| `retenciones.js` | Pestaña Retenciones de Facturas: carga manual de certificados y marca en cada factura. |
| `clientes.js` | Compartido precios/facturas: `CONDICIONES_IVA`, `fmtCuit`, grupos (`limpiarGrupo`, `gruposDe`, `opcionesGrupo`). |
| `firestore.rules` | Diego las pega a mano en la consola. Lista de emails permitidos dentro. |
| `firebase-config.js` | Config pública; `null` = muestra "falta configurar". |
| `_prueba/` | **No se sube** (.gitignore). Stubs de Firebase en memoria + `control.js` que importa `PRECIOS.xlsx` y conduce la app por `?paso=`; `servidor.py` (puerto 8765, `/demora` retrasa el load para las capturas). |

## Firebase
Proyecto `casastda-precios` (cuenta eldiego87@gmail.com), plan Spark gratis, Firestore `southamerica-east1`,
Auth Google, dominios `localhost` + `eldiego87.github.io`. Nunca pasar a Blaze sin que Diego lo pida.

## Modelo de datos (Firestore)
- `usuarios/{uid}`: última cotización BNA obtenida (`cotizacion`, `cotizacionFecha` = publicación, `cotizacionVia`). Respaldo si falla la consulta.
- `usuarios/{uid}/clientes/{id}`, `usuarios/{uid}/cotizaciones/{id}`: ver sección Cotizaciones.
- Reglas: `match /usuarios/{uid}/{coleccion}/{id}` con lista blanca de colecciones; al sumar una, actualizar reglas.
- `usuarios/{uid}/productos/{id}`: `codigo`, `descripcion`, `categoria` (MAYÚSCULAS, conserva Ñ), `proveedor`,
  `moneda` (`USD`|`ARS`), `precioUSD` o `precioARS` (**sin IVA**), `costoUSD`, `margen` (informativos;
  costo × margen = precioUSD), `favorito`, `actualizado`.
- Ficha, precio fijo en pesos: campos vinculados "sin IVA" ↔ "final (con 21%)"; se guarda `precioARS` sin IVA
  (con 6 decimales si se cargó el final, para que el final dé exacto).
- Final = sin IVA × 1,21. **Decisión de Diego**: aunque es monotributista sigue sumando 21% (costumbre de
  cuando era RI y proveedores con "precio + IVA"); ese final es lo que factura. No re-discutir.
- Datos de negocio (costos, márgenes, proveedores) **nunca** en el repo (es público para Pages).

## Interfaz (pedidos de Diego)
- Uso principal en PC, horizontal. Categorías a la izquierda: ★ Favoritos, Servicios, ─, Todas, resto alfabético (`CATEGORIAS_ARRIBA`).
- Lista: precio final en $ grande y **US$ final** chico (el "+ IVA" solo en la ficha interna).
- Ficha de producto en **solo lectura**; se edita tildando "Habilitar edición".
- Cotización rápida (derecha): Agregar → cantidad (1 por defecto, admite decimales) en el ítem y en la tabla;
  columnas Cant. | Ítem | Costo total | Precio de venta + totales y diferencia. Costo = costoUSD × dólar × 1,21
  (con IVA: el monotributista no lo recupera). Se guarda en localStorage del navegador.

## Dólar (decisión de Diego)
- Usa **Banco Nación, billete, VENTA**. Al abrir se trae el actual; arriba muestra valor + fecha/hora de publicación.
- **Manual temporal**: no se guarda en Firebase, dura hasta "Obtener cotización" o recargar; se ve en amarillo "MANUAL".
- El dólar del Excel importado se ignora.
- bna.com.ar no tiene CORS. Historial por fecha: `GET /Cotizador/HistoricoPrincipales?id=billetes&fecha=dd/mm/aaaa&idMoneda=22`
  (tabla HTML Compra/Venta/Fecha). Para usarlo hace falta intermediario (Cloudflare Worker sugerido; o Cloud Functions/Blaze).
  **ArgentinaDatos NO sirve**: difería del BNA (1/10/2026: 1540 vs 1545 BNA). Diego vio 1535 para el 1/10 (pendiente aclarar).
- Idea pendiente: calendario + botón "primer día hábil del mes" (feriados en api.argentinadatos.com/v1/feriados/AAAA).

## Celular (≤ 900 px, mismo código)
- Barra fija arriba con buscador a todo el ancho; "+ Nuevo producto" pasa al menú ⋯.
- Categorías en `<select>` con el mismo orden que la columna de PC.
- Cotización: barra fija abajo (ítems, venta, costo); al tocarla se abre a pantalla completa
  (`body.cot-abierta`, `history.pushState` para que "atrás" la cierre). La tabla se vuelve tarjetas.
- Firefox headless no avanza transiciones: `control.js` las desactiva en el paso `movil-cot-abierta`.

## Cotizaciones (decisiones de Diego)
- Cliente: **código** (campo `nombre`; referencia propia, ARCA trae la razón social del CUIT), **CUIT/DNI** (se copia
  sin guiones), **condición frente al IVA** (guardada, no se muestra), **domicilio** (Nº 1–5 de la lista de domicilios
  que ARCA trae para el CUIT; default 1; para clientes que comparten CUIT). Colección `clientes`.
- En la cotización se **escribe el código exacto + Enter** (sin desplegable; compara sin mayúsculas/tildes). Si no existe:
  "Crear cliente" con el código ya puesto. A la vista solo código y CUIT. Carga masiva de clientes: más adelante.
- Productos con precio 0 = "sin cargo": se muestran "$ 0,00 · sin cargo" y se pueden agregar (ítems que van en
  la factura pero no se cobran; pedido de Diego 12/11/2026).
- **Línea del cliente** (pedido de Diego 10/12/2026): al elegir un cliente con `razonSocial` **y la casilla "En la factura"
  tildada** (`razonEnFactura`, al lado de la razón social; para razones sociales con varias clínicas; sin tildar por defecto), se agrega como PRIMER ítem
  una línea fija `lineaCliente: true` (razón social, `otras unidades` 98, precio 0, cant. 1). Cambiar el cliente la
  reemplaza (no duplica); cliente sin razón social o sin la casilla = sin línea. Se guarda en `items` y va a ARCA; **el PDF la saltea**
  (ya muestra la razón social en el recuadro del cliente). Se puede quitar a mano como cualquier ítem.
- "+ Agregar ítem" = ítem provisorio (descripción, unidad, cantidad, precio unitario final $), solo para esa cotización.
- Unidades: solo `unidades` (7), `otras unidades` (98), `kilogramos` (1), `litros` (5). Diego elige a mano por producto.
- **Guardar cotización** = "pantallazo": colección `cotizaciones` con `numero` (máx+1), `fecha`, `estado`
  (`pendiente`|`facturada`), `facturadaEn`, `cliente` (copia), `dolar` {valor, fuente, fecha}, `items`
  [{productoId, codigo, descripcion, unidad, precio, costo, cantidad}] y `totales`. Precios congelados; NO hay
  "actualizar a hoy" (Diego lo pidió así: si quiere cambiar algo lo edita él).
- Al abrir una guardada, sus líneas son "fijas" (`fija: true`); se pueden editar cantidades, quitar, agregar
  productos (precio de hoy) o provisorios, y "Guardar cambios" conserva número, fecha y dólar originales.
- Lista "Cotizaciones" (línea de ensamblaje): Pendientes/Facturadas/Todas; por fila: copiar CUIT, 📋 Copiar
  (para el marcador), ✓ Facturada / deshacer, Abrir, borrar.
- Ítems reordenables arrastrando la manija ⠿ (pointer events: mouse y dedo); el orden se guarda y se usa en PDF y ARCA.
- La cotización abierta (líneas, cliente, edición) se recuerda en localStorage `precios.cotizador.v2`.
- **Fecha de factura** (`fechaFactura` AAAA-MM-DD, local): por defecto hoy; rango hoy−5 … hoy+5 (RCEL, Productos).
  Fuera de rango: en rojo en la lista y aviso al copiar. El marcador la pone en la pantalla de emisión.
- **Cambiar el cliente de una cotización guardada abierta = cotización nueva** con mismos ítems/precios/fecha
  (la guardada no se toca). Casilla "Corregir el cliente de la Nº…" en el diálogo para editar la existente.
  Pensado para facturar el mismo mantenimiento a varias clínicas: cambiar cliente → Guardar → repetir.

## Facturas (`facturas.html`, empezado 10/12/2026)
Pedido de Diego: cargar las facturas de venta emitidas para después filtrar y buscar. Página aparte dentro de
precios (botón "Facturas" en la barra; en celular, en el menú ⋯), mismo Firebase, mismos clientes. **Solo Diego** por
ahora (la chica que factura podría sumarse después: habría que darle acceso a `clientes`+`facturas` y NO a productos).
- **Fuente: el PDF que descarga ARCA** (no el TXT del Libro IVA Digital: VENTAS.txt solo trae encabezado, razón social
  cortada a 30 caracteres; ALICUOTAS.txt en Factura C es todo 0). PDF: 3 copias (ORIGINAL/DUPLICADO/TRIPLICADO), se lee
  el ORIGINAL ("Pág. 1/N"). Ítems por columnas según la posición de los títulos; la cantidad es el ancla de cada ítem.
  Control: suma de ítems = total (si no, aviso). Probado con 15 facturas reales (Nº 218–232): todas bien.
- Carga: 1) tipo **ABONO | EXTRAS | VENTAS ESPECIALES** (+ mes y año si es abono; por defecto el mes pasado);
  2) elegir/arrastrar PDF; 3) revisar (por fila: cliente, tipo, período) y Guardar. Cambiar el tipo/mes de arriba
  lo aplica a toda la carga. Si el texto dice otro mes ("Correspondiente a Agosto 2026") avisa y ofrece usarlo
  (uno o todos). Cargar de nuevo la misma factura la reemplaza (id `TTT-PPPPP-NNNNNNNN`).
- **Cliente de cada factura**: mismo CUIT + primer ítem a $ 0 (la "línea de la clínica") = `razonSocial` del cliente
  (comparación sin tildes/símbolos). Si la factura nombra una clínica que no coincide, NO se adivina (queda sin cliente,
  "+ crear" lo arma con CUIT, clínica, condición y grupo del mismo CUIT). Sin línea: el único cliente del CUIT que no la usa.
- Colección `facturas`: datos del PDF (tipo, tipoNombre, letra, puntoVenta, numero, fecha, emisorCuit, receptor
  {tipoDoc, doc, razonSocial, condicionIva, domicilio}, condicionVenta, items [{codigo, descripcion, cantidad, unidad,
  precio, bonifPct, bonif, subtotal}], total, cae, vtoCae) + `clienteId`, `clinica`, `categoria`, `periodo` (AAAA-MM,
  solo ABONO), `periodoTexto`, `archivo`, `cargada`. El PDF no se guarda (Storage exige Blaze).
- Cliente: campo nuevo **`grupo`** (grupo de empresas, MAYÚSCULAS; en la ficha de precios y en Facturas → Clientes).
  El grupo de una factura se toma del cliente en el momento (cambiar el grupo reagrupa todo).
- Lista: buscar (cliente, razón social, CUIT, Nº, texto de ítems, período), tipo, grupo, cliente, fechas; total filtrado.
  Detalle: datos + ítems; se corrigen cliente, tipo y período; "Borrar de la lista".
- **Anular** (pedido de Diego 10/12/2026): botón por fila → motivo (texto libre con sugerencias) + **Nº de Nota de
  Crédito** obligatorio ("15" = mismo punto de venta de la factura; "3-15" o "00003-00000015") + fecha (hoy).
  Se guarda `anulada: { motivo, notaCredito: 'PPPPP-NNNNNNNN', fecha, en }`. La factura queda en la lista tachada
  con "ANULADA"; **no suma** en totales (lista ni clientes). Filtro "Solo vigentes / Solo anuladas". Se puede
  deshacer desde el detalle. Avisa si esa NC ya anula otra. (Las NC no se cargan como PDF por ahora.)
- **Cobrada** (pedido de Diego 10/12/2026): botón por fila o **tildar varias** (casilla por fila + "tildar todas las
  que se ven"; solo pendientes) → barra "N tildadas · $ · Marcar como cobradas". Diálogo: **medio de pago** (texto
  libre con sugerencias) + **fecha de pago** (hoy). Se guarda `cobrada: { medio, fecha, en }`. Deshacer desde el detalle.
- **Vencimiento** = emisión + 35 días corridos. Fondo de la celda según días desde la emisión: 0–28 verde, 29–35
  amarillo, 36+ rojo; solo mientras está pendiente (cobradas y anuladas sin color). Debajo: "faltan N días / vence hoy /
  vencida hace N días".
- Columna **Pago** (vacía hasta cobrar): "N días antes/después del vencimiento"; letras verdes si se cobró a los
  0–35 días de la emisión, rojas desde 36. Filtro de estado: pendientes de cobro, vencidas sin cobrar, cobradas,
  no anuladas, anuladas. Resumen: total y pendiente de cobro.
- **Abonos** (pestaña, `abonos.js`, pedido de Diego 11/12/2026): en el cliente `abono: { activo, moneda 'ARS'|'USD',
  monto (final), desde (AAAA-MM-DD), cotizacion (dólar de ese día, solo USD), controlarDesde 'AAAA-MM',
  noFacturables { 'AAAA-MM': motivo } }` (ficha del cliente en Facturas; precios conserva el campo al guardar).
  Se controla el **mes anterior** al actual y los anteriores desde `controlarDesde`: facturado = factura ABONO del cliente
  con ese `periodo` (no anulada, no NC). Del 1 al 10 lo que falta = amarillo "por facturar"; desde el 11 = rojo "sin facturar"
  (meses viejos siempre rojo). "No facturable" (motivo) lo apaga; se deshace. **Un grupo viene atrasado** (factura de a
  dos meses, una factura por mes, se pone al día en marzo 2027): se usa "Controlar todo el grupo desde" (feb 2027).
  Número en la pestaña (rojo/amarillo). "Tienen facturas de ABONO pero no están marcados" → Marcar (precio de la última).
- **Ajuste por inflación** (en Abonos, 11/12/2026): inflación mensual INDEC de `api.argentinadatos.com/v1/finanzas/indices/inflacion`
  (CORS ok; se guarda 1 día en localStorage). Precio puesto en el mes M → inflación de M+1 … último publicado (viene con
  ~1 mes de atraso). "Debería costar" = precio en pesos de entonces × inflación; se compara con la última factura de abono.
  En pesos, el precio vigente **se actualiza solo** con las facturas (`precioVigente`): si la última factura de abono tiene otro
  monto que la ficha, vale ese monto desde el mes de la primera factura con ese monto. En U$S: pesos de entonces =
  U$S × dólar del día (el que cargó Diego, o el oficial de argentinadatos `/v1/cotizaciones/dolares/oficial/AAAA/MM/DD`,
  marcado "aprox."); muestra también cuánto subió en pesos.
- **Notas de Crédito por PDF** (11/12/2026): se cargan igual que las facturas (sin tipo/período; `esNC`, tipo 3/8/13/53).
  El PDF dice a qué factura corresponde ("Fac. C: 00003-00000217" → `asociados [{tipo, puntoVenta, numero}]`,
  `comprobantesAsociados()` en leer-factura.js; probado con una NC real). Al guardar, `aplicarNotasCredito()`:
  si la NC cubre el total de lo que nombra → la factura queda `anulada` (motivo = texto de la NC, `nc: id`); si es por menos
  → `creditos [{nc, notaCredito, importe, fecha}]`. Si la factura todavía no está cargada, se aplica cuando se carga (corre
  en cada Guardar). Borrar la NC deshace lo que hizo. Las NC **nunca suman**: `neto(f)` (analisis.js) = 0 si anulada o NC,
  si no total − créditos; usar `neto` en toda suma. En la lista: fila rojiza "− $" + qué hace; filtro "Notas de crédito".
  En el Excel las NC van en negativo (sumar la columna = facturas − NC, como ARCA).
- **Facturas faltantes** (pedido de Diego 11/12/2026): por tipo + punto de venta, los números salteados entre la primera
  y la última cargadas (`faltantes()`). Aviso amarillo arriba de la lista con todos, y en la lista "cruda" (sin buscar
  ni filtros, salvo fechas) una fila "Falta Factura C 00003-…" debajo de la factura que sigue al hueco. Las NC tienen su propia numeración.
- **Análisis** (pestaña, `analisis.js`, 10/12/2026; inspirado en un tablero de Gemini que Diego mostró):
  filtros arriba (período con atajos o meses elegidos, grupo, cliente, agrupar **por clínica / razón social (CUIT) /
  grupo**, contar por **mes de emisión / mes del servicio** = `periodo` de los abonos). Anuladas nunca suman.
  - **Conceptos por ítem** (no por factura): "mantenimiento preventivo" en el texto = Mantenimiento preventivo;
    si no, unidad "otras unidades" = Trabajos especiales; "unidades" = Repuestos e insumos (`conceptoDeItem`).
  - Tarjetas: total (+ % vs período anterior del mismo largo) y los 3 conceptos con %. Columnas apiladas por mes
    y barras horizontales por clínica/razón social/grupo (hover con tooltip; "Ver tabla" con los números).
    Colores: categóricos 1–3 de la paleta validada del skill dataviz (azul/naranja/aqua, claro y oscuro).
  - **Cobranzas** (lo pendiente HOY, no depende del período): tramos Vencido / 0–7 / 8–15 / 16–35 días con
    colores de estado + ícono + texto; tabla "Quién debe" (clic abre la factura más vieja).
  - **Monotributo** (todas las facturas; 11/12/2026 corregido para contar como ARCA): para la próxima recategorización
    (enero → cuenta enero–diciembre del año; julio → julio–junio), facturas − NC (`neto`), proyección al cierre (promedio de
    los últimos 3 meses), y últimos 12 meses. Tope en config `monotributo: { tope, categoria }`; si no hay, el formulario
    viene con lo que mostraba ARCA el 10/12/2026: **categoría D, tope $ 30.628.651,43** (próxima recategorización: enero 2027). Los topes cambian 2 veces por año.
  - **Puntaje de pago** (facturas del período): por factura 100 si se cobró ≤ 28 días, −2 por día desde el 29
    (35 = 86, ≥ 78 = 0); vencidas sin cobrar cuentan con los días que van; promedio por fila. Excelente ≥ 90,
    Bueno ≥ 75, Regular ≥ 50, Malo. Columnas: días promedio, pagadas en término, vencidas sin cobrar.
- **Retenciones** (pestaña, `retenciones.js`, pedido de Diego 11/12/2026): llegan como capturas de pantalla → carga manual.
  Colección `retenciones` (**sumada a las reglas**): `{ clienteId, documento, fecha, impuesto (opcional), facturas: [{ numero:
  'PPPPP-NNNNNNNN', importe|null }] (hasta 8), total, totalManual, cargada }`. Nº de factura: "230" toma el punto de venta de la
  factura cargada con ese número (o el habitual); avisa si no está cargada, es de otro cliente o está anulada. Total = suma de los
  importes por factura, o escrito a mano (avisa si no coincide). La factura se vincula **por número** (sirve aunque se cargue
  después): en la lista "ret. − $ X" debajo del total, en el detalle un recuadro + "+ cargar una retención de esta factura".
  Si las reglas no están publicadas, la carga de retenciones falla sola y la pestaña lo avisa (el resto funciona). No cambia `neto`.
  Excel: columna "Retención" y hoja Retenciones en "Descargar todo". Pendiente: liquidación IIBB (Convenio Multilateral).
- **Exportar** (11/12/2026): en la lista, "⬇ Excel" (hojas Facturas + Items de lo filtrado) y "⬇ CSV" (`;`, coma decimal,
  fechas dd/mm/aaaa, BOM: para Excel en castellano). Menú ⋯ → "Descargar todo": facturas, ítems, clientes y cotizaciones.
  Fechas como fecha real de Excel (mediodía local). Conceptos por factura con `porConcepto` de analisis.js.
- Pendiente / ideas: más filtros y búsquedas (pedido para después), marcar cotización "Facturada" al cargar, acceso
  para la chica, TXT para avisar facturas sin PDF.

## PDF "ESTIMACIÓN COMERCIAL" (pedido de Diego: NO es cotización formal)
- Botón 📄 PDF en la lista de cotizaciones y en la cotización guardada abierta (usa lo GUARDADO; avisa si hay cambios).
- Estilo de la orden de servicio (form3): azul (0,74,146), fondo (245,248,251), recuadros redondeados, logo.
  Dibujado con jsPDF (no imagen de fondo) → la tabla pagina sola, repite encabezado y numera páginas.
- Título "ESTIMACIÓN COMERCIAL" (2 renglones). Nº = `codigo` AAMMDDHHMM del primer guardado (único: si choca, +1 min;
  viejas sin `codigo` → desde `fecha`). El Nº 0001 interno sigue en la app. Archivo:
  "ESTIMACION COMERCIAL - <codigo> - <razón social>.pdf". Cliente: `razonSocial` (manual; no hay servicio gratuito
  de padrón con CORS — tangofactura fuera de servicio) o el código. Leyenda "IMPORTANTE: …" (texto exacto de Diego) debajo del total.
- Contenido: fecha de factura, cliente (razón social + CUIT + condición IVA), Cant. (kg/l si corresponde),
  Descripción, Precio unit., Total por ítem y TOTAL. "Precios finales en pesos argentinos."
- Prueba: paso `pdf` / `pdf-largo` en `_prueba/control.js` (intercepta `jsPDF.API.save` y manda el PDF al
  servidor de prueba → `_prueba/salida.pdf`; ver con `pdftoppm -r 70 -png`).

## Abonos (pestaña "Abonos")
- Productos de SERVICIOS con `abono: true`, `plantilla` (texto con `{PERIODO}`, `{FECHA}`, `{USD}`, `{PESOS}`, `{COTIZACION}`,
  admite saltos de línea) y precio final en **U$S (`usdAbono`) o en PESOS (`pesosAbono`)**, uno de los dos (pedido de Diego
  10/12/2026; escribir en una casilla borra la otra; 0 = no se usa). Datos comunes en config `abonos` {periodo, fecha (texto), cotizacion}.
- "Actualizar valores": completa la plantilla en TODOS y pone precio final $ = U$S × cotización, o los PESOS tal cual
  (se guarda `precioARS` sin IVA = final/1,21 con 6 decimales). La cotización solo es obligatoria si hay algún abono en U$S. Números en el texto: sin separador de miles (ej. "$1570").
- En la ficha normal, texto y precio de un abono están bloqueados (`leerFicha` conserva los campos de abono).
- Importar Excel conserva los abonos. Buscar "abono" los encuentra a todos. Saltos de línea: CSS `pre-line`.
- Primer abono de Diego: SANCAESTERILIZACION (viene precargado como ejemplo si no hay abonos).

## Puente con ARCA (marcador "Pegar en ARCA")
- "📋 Copiar" (panel o lista) pone en el portapapeles `ARCA-COT1{"c":{cuit,iva},"f":"DD/MM/AAAA","i":[[desc,cant,unidad,precio]]}`.
  El marcador acepta también el formato viejo `ARCA-ITEMS1` (solo ítems).
- **Un toque por pantalla** (cada carga de página corta el script). Reconoce la pantalla y completa + "Continuar"
  (`validarCampos()` de la página):
  menú (`#btn_gen_cmp`) → punto de venta (el único; si hay varios pide elegir) + "Factura C" (lista por ajax) →
  emisión: `#fc` = fecha, `#idconcepto` = 1 Productos → receptor: `#idivareceptor` (texto de la condición del cliente),
  `#idtipodocreceptor` 80 CUIT / 96 DNI, `#nrodocreceptor` (change → ajax razón social; espera hasta 12 s),
  domicilio Nº `dom` (si ARCA trae menos, se frena y avisa), checkbox `formaDePago` value 96 = Cuenta Corriente → ítems (filas con `insertarFilaDetalle()`).
  **En ítems NO continúa solo** (pedido de Diego: si ARCA da error y se vuelve atrás, borra los ítems): carga y avisa.
  En el resumen final (paso 4) NO hace nada: confirma Diego.
- La pantalla de ítems tiene `#idivareceptor`, `#nrodocreceptor`, etc. como **inputs ocultos**: detectar ítems antes que receptor.
- Fecha (concepto Productos): RCEL acepta hoy −5 … hoy +5.
- Probado contra copias guardadas de cada pantalla (11/11/2026) con un servidor que simula `ajax.do`
  (`tiposcomp`, `datosreceptor2`) y `form.submit` interceptado. **Falta probar en el ARCA real.**
- Campos de ítems: `textarea[name=detalleDescripcion]`, `detalleCantidad`, `detalleMedida` ("seleccionar..." y
  "unidades" valen 7), `detallePrecio`; punto decimal, 2 decimales (`#numdecimalescantidad` admite 4/6). Por fila, no por id.

## Planilla original (PRECIOS.xlsx)
Hoja "Tabla Original": CAEGORIA(sic), CODIGO, PRODUCTO, PRECIO U$S (=COSTO×%), IVA, FINAL, PROVEEDOR,
COSTO, %, PRECIO (=U$S×cotización, o fijo en $ si U$S=0), IVA, FINAL. Cotización en " Busqueda"!D2.
Importador: descarta filas "caca*", unifica proveedores por mayúsculas/espacios, avisa sin precio/descr./categoría.

## Pruebas
`python3 -I _prueba/servidor.py &` y `firefox --headless --window-size=1600,900 --screenshot ~/carpeta/x.png
"http://127.0.0.1:8765/_prueba/index.html?paso=lista|importar|buscar|buscar2|ficha|ficha-editar|cotizar|cotizar-cat|dolar|dolar-manual|dolar-falla|movil-cot-lista|movil-cot-abierta|arca|cliente|flujo|flujo-guardado|cots|cots-mov|serie|serie-lista|serie-reuso|cliente-no|cliente-form|razon|razon-cambio|razon-sin|razon-no|razon-form|pdf|pdf-largo|ars-final|ars-guardado|abonos|abonos-cot|abonos-ficha|ordenar|cero|vacio"`
(Firefox es snap: guardar capturas en el home, no en /tmp). `_prueba/index.html` se genera desde `index.html`
(import map + base href): regenerarlo si cambia el HTML. Para frenar el servidor: `kill` por PID
(no `pkill -f` con la ruta: mata al propio shell).
Facturas: `_prueba/facturas.html?paso=tipo|cargar|cargar-pocos|crear|creado|meses|revisado|guardado|lista|lista-buscar|lista-imde|lista-extras|detalle|anular|anulada|anulada-filtro|anulada-detalle|cobro|cobro-tildadas|cobro-dialogo|cobro-hecho|cobro-vencidas|cobro-detalle|cobro-faltan|cobro-an|cobro-an-razon|cobro-an-grupo|cobro-an-servicio|cobro-an-tope|exportar|nc-cargar|nc-guardado|nc-anula-cargar|nc-anula|nc-anula-detalle|nc-parcial|nc-borrada|nc-anula-borrada|abonos|abonos-nofact|abonos-nofact-hecho|abonos-ficha|abonos-marcar|abonos-grupo|ret-sin-reglas|ret-nueva|ret-guardada|ret-lista|ret-detalle|ret-manual|ret-detalle-manual|ret-desde-factura|clientes|cliente-editar|vacio&pdf=1`
(`exportar` manda las descargas a `_prueba/salida-<archivo>` vía POST `/salida/<nombre>`.) (`&pdf=1` alarga la demora de la captura a 18 s). Usa los PDF reales copiados en `_prueba/facturas/` (+ `lista.json`)
y clientes de ejemplo sembrados en el stub. Los `nc*` cargan la NC real de `_prueba/nc/` (con `anula`/`parcial` siembran una
factura 217 del cliente de la NC, por el total o por más). `_prueba/leer-nc.html` lee la NC → `_prueba/salida-nc.json`. Los pasos `cobro*` siembran las 15 facturas de `salida.json` con fechas
variadas (el stub de login espera `window.__semilla`). `_prueba/leer.html` lee todos y manda el resultado a `_prueba/salida.json`.
