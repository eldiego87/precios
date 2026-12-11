// Facturas de venta: carga de los PDF que descarga ARCA, lista con filtros y clientes con GRUPO.
// Usa el mismo Firebase y los mismos clientes que la lista de precios.
//   usuarios/{uid}/facturas/{TTT-PPPPP-NNNNNNNN}  (tipo-punto de venta-número: cargar dos veces la misma la reemplaza)
import * as datos from './datos.js';
import { normalizar, pesos } from './calculo.js';
import { CONDICIONES_IVA, fmtCuit, limpiarGrupo, gruposDe, opcionesGrupo } from './clientes.js';
import { iniciarAnalisis, dibujarAnalisis, esNC, neto } from './analisis.js';
import { excelLista, csvLista, excelTodo } from './exportar.js';
import { iniciarAbonos, dibujarAbonos, mesAControlar } from './abonos.js';
import { numeroAr } from './leer-factura.js';
import { iniciarRetenciones, iniciarDialogoRetencion, dibujarRetenciones, abrirRetencion, retencionesDe, textoRetencion, nroFactura } from './retenciones.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
/** Para comparar nombres de clínicas: sin tildes, mayúsculas, puntos, guiones ni espacios. */
const compacto = (t) => normalizar(t).replace(/[^a-z0-9ñ]/g, '');

export const CATEGORIAS = ['ABONO', 'EXTRAS', 'VENTAS ESPECIALES'];
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const dos = (n) => String(n).padStart(2, '0');
const fmtFecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
/** '2026-07' → 'Julio 2026' */
const fmtPeriodo = (p) => { if (!p) return ''; const [a, m] = p.split('-'); return `${MESES[Number(m) - 1]} ${a}`; };
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const idFactura = (f) => `${String(f.tipo).padStart(3, '0')}-${String(f.puntoVenta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}`;
const letraDe = (f) => (/ ([ABCM])$/.exec(f.tipoNombre || '') || [])[1] || '';
const fmtComprobante = (f) => `${f.tipoNombre || 'Comprobante'} ${String(f.puntoVenta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}`;

const estado = {
  clientes: [],
  facturas: [], // guardadas
  lote: [], // filas de la carga en curso
  config: {}, // usuarios/{uid}: config compartida con precios (acá: monotributo)
  retenciones: [],
  retencionesOk: true, // false = las reglas de Firebase todavía no incluyen 'retenciones'
};

// ---------------------------------------------------------------- inicio
function mostrarMensaje(texto, conBoton = false) {
  $('app').hidden = true;
  $('pantalla-mensaje').hidden = false;
  $('mensaje-texto').textContent = texto;
  $('btn-entrar').hidden = !conBoton;
}

if (!datos.configurado()) {
  mostrarMensaje('Falta conectar la base de datos (Firebase). Completá firebase-config.js.');
} else {
  datos.iniciar(async (usuario) => {
    if (!usuario) { mostrarMensaje('Iniciá sesión para ver tus facturas.', true); return; }
    mostrarMensaje('Cargando…');
    try {
      const [clientes, facturas, config] = await Promise.all([datos.cargarColeccion('clientes'), datos.cargarColeccion('facturas'), datos.cargarConfig()]);
      estado.clientes = clientes;
      estado.facturas = facturas;
      estado.config = config || {};
      // Aparte: si las reglas nuevas no están publicadas, el resto de la página funciona igual.
      try { estado.retenciones = await datos.cargarColeccion('retenciones'); estado.retencionesOk = true; } catch (e) {
        console.warn('retenciones:', e); estado.retenciones = []; estado.retencionesOk = false;
      }
      iniciarRetenciones({
        get facturas() { return estado.facturas; }, get clientes() { return estado.clientes; },
        get retenciones() { return estado.retenciones; }, get disponible() { return estado.retencionesOk; },
        guardar: guardarRetencion, borrar: borrarRetencion, clientePorId, abrirFactura, aviso,
      });
      iniciarAnalisis({
        get facturas() { return estado.facturas; }, get clientes() { return estado.clientes; }, config: estado.config,
        guardarConfig: datos.guardarConfig, clientePorId, abrirFactura,
      });
      iniciarAbonos({
        get facturas() { return estado.facturas; }, get clientes() { return estado.clientes; },
        guardarCliente, abrirCliente: (c) => abrirCliente(c), aviso,
      });
      $('usuario-email').textContent = usuario.email;
      $('pantalla-mensaje').hidden = true;
      $('app').hidden = false;
      dibujarTodo();
    } catch (e) {
      console.error(e);
      const sinPermiso = e?.code === 'permission-denied';
      mostrarMensaje(sinPermiso
        ? `La cuenta ${usuario.email} no tiene acceso (o faltan publicar las reglas nuevas de Firebase).`
        : 'No se pudo cargar. Revisá la conexión y recargá la página.', true);
      $('btn-entrar').textContent = sinPermiso ? 'Entrar con otra cuenta' : 'Reintentar';
    }
  });
}
$('btn-entrar').addEventListener('click', async () => {
  try {
    if ($('btn-entrar').textContent.startsWith('Entrar con otra')) await datos.salir();
    await datos.entrar();
  } catch (e) {
    if (e?.code !== 'auth/popup-closed-by-user') aviso('No se pudo iniciar sesión: ' + (e?.message || e));
  }
});
$('btn-salir').addEventListener('click', () => datos.salir());

function dibujarTodo() {
  dibujarLote();
  dibujarFiltros();
  dibujarFacturas();
  dibujarClientes();
  dibujarAbonos();
  dibujarRetenciones();
  $('cuenta-ret').textContent = estado.retenciones.length || '';
  dibujarAnalisis();
}

async function guardarRetencion(r) {
  const id = await datos.guardarEn('retenciones', r);
  const guardada = { ...r, id };
  const i = estado.retenciones.findIndex((x) => x.id === id);
  if (i >= 0) estado.retenciones[i] = guardada; else estado.retenciones.push(guardada);
  dibujarTodo();
}
async function borrarRetencion(r) {
  await datos.borrarDe('retenciones', r.id);
  estado.retenciones = estado.retenciones.filter((x) => x.id !== r.id);
  dibujarTodo();
}
iniciarDialogoRetencion();

/** Guarda un cliente (desde Abonos) y redibuja. `mensaje` null = sin aviso. */
async function guardarCliente(c, mensaje) {
  try {
    await datos.guardarEn('clientes', c);
    const i = estado.clientes.findIndex((x) => x.id === c.id);
    if (i >= 0) estado.clientes[i] = c; else estado.clientes.push(c);
    dibujarTodo();
    if (mensaje) aviso(mensaje);
  } catch (err) { console.error(err); aviso('No se pudo guardar. Revisá la conexión.'); }
}

// ---------------------------------------------------------------- pestañas
document.querySelector('.pestanas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pestana]');
  if (!b) return;
  document.querySelectorAll('.pestana').forEach((x) => x.classList.toggle('activa', x === b));
  document.querySelectorAll('.pagina').forEach((p) => { p.hidden = p.id !== 'pes-' + b.dataset.pestana; });
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-cerrar]')) e.target.closest('dialog').close();
  const menu = document.querySelector('.menu');
  if (menu.open && !menu.contains(e.target)) menu.open = false;
});

// ---------------------------------------------------------------- clientes: reconocer el de cada factura
/** Texto de la "línea del cliente": el primer ítem, si va sin cargo (lo pone precios para las razones sociales con varias clínicas). */
const clinicaDe = (f) => { const p = f.items?.[0]; return p && !p.precio && !p.subtotal ? p.descripcion : null; };

/**
 * Cliente de una factura: entre los del mismo CUIT, el que tiene como razón social el texto de la línea de la
 * clínica; si el CUIT tiene un solo cliente, ese. Si no se puede decidir, null (se elige a mano).
 */
function detectarCliente(f) {
  const doc = soloDigitos(f.receptor?.doc);
  const mismos = doc ? estado.clientes.filter((c) => soloDigitos(c.cuit) === doc) : [];
  const clinica = clinicaDe(f);
  if (clinica) {
    const k = compacto(clinica);
    const c = mismos.find((x) => compacto(x.razonSocial) === k) || mismos.find((x) => compacto(x.nombre) === k);
    if (c) return c;
  }
  // Si la factura nombra una clínica que no es la de ningún cliente, no se adivina: puede ser una clínica nueva
  // del mismo CUIT (se elige o se crea a mano). Solo se acepta un cliente que no usa la línea de clínica.
  const candidatos = clinica ? mismos.filter((x) => !x.razonEnFactura) : mismos;
  if (candidatos.length === 1) return candidatos[0];
  // Varias clínicas con el mismo CUIT y factura sin línea de clínica: la única que no la lleva.
  const sinLinea = candidatos.filter((x) => !x.razonEnFactura);
  if (!clinica && sinLinea.length === 1) return sinLinea[0];
  return null;
}
const clientePorId = (id) => estado.clientes.find((c) => c.id === id) || null;
const grupoDe = (f) => limpiarGrupo(clientePorId(f.clienteId)?.grupo);

/** Período escrito en los ítems ("Correspondiente a Julio 2026") → '2026-07'. */
function periodoDelTexto(f) {
  const texto = (f.items || []).map((i) => i.descripcion).join(' ');
  const re = new RegExp(`(${MESES.join('|')}|Setiembre)\\s+(?:de\\s+|del\\s+)?(20\\d\\d)`, 'i');
  const m = re.exec(normalizar(texto).replace(/setiembre/, 'septiembre'));
  if (!m) return null;
  const mes = MESES.findIndex((x) => normalizar(x) === m[1].toLowerCase()) + 1;
  return mes ? `${m[2]}-${dos(mes)}` : null;
}

// ---------------------------------------------------------------- CARGAR
const hoy = new Date();
const anterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1); // por defecto, el mes pasado
$('sel-mes').innerHTML = MESES.map((m, i) => `<option value="${dos(i + 1)}" ${i === anterior.getMonth() ? 'selected' : ''}>${m}</option>`).join('');
$('sel-anio').innerHTML = [-3, -2, -1, 0, 1].map((d) => hoy.getFullYear() + d)
  .map((a) => `<option ${a === anterior.getFullYear() ? 'selected' : ''}>${a}</option>`).join('');

const categoriaElegida = () => document.querySelector('input[name=categoria]:checked')?.value || '';
const periodoElegido = () => `${$('sel-anio').value}-${$('sel-mes').value}`;

/** Cambiar el tipo o el mes de arriba lo aplica a todas las facturas de la carga. */
function aplicarAlLote() {
  const cat = categoriaElegida();
  $('periodo-abono').hidden = cat !== 'ABONO';
  document.querySelectorAll('.tipo').forEach((l) => l.classList.toggle('elegido', l.querySelector('input').checked));
  for (const fila of estado.lote) {
    fila.categoria = cat;
    fila.periodo = cat === 'ABONO' ? periodoElegido() : null;
  }
  dibujarLote();
}
$('tipos').addEventListener('change', aplicarAlLote);
$('sel-mes').addEventListener('change', aplicarAlLote);
$('sel-anio').addEventListener('change', aplicarAlLote);

// Elegir o arrastrar archivos
$('archivos').addEventListener('change', (e) => { agregarArchivos([...e.target.files]); e.target.value = ''; });
const zona = $('zona');
['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add('encima'); }));
['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('encima')));
zona.addEventListener('drop', (e) => { e.preventDefault(); agregarArchivos([...e.dataTransfer.files]); });

let leyendo = Promise.resolve();
async function agregarArchivos(archivos) {
  const pdfs = archivos.filter((a) => /\.pdf$/i.test(a.name) || a.type === 'application/pdf');
  if (archivos.length && !pdfs.length) { aviso('Elegí archivos PDF.'); return; }
  const cat = categoriaElegida();
  const filas = pdfs.map((a) => ({ archivo: a.name, estado: 'leyendo', categoria: cat, periodo: cat === 'ABONO' ? periodoElegido() : null, _file: a }));
  estado.lote.push(...filas);
  dibujarLote();
  // De a uno (pdf.js usa un solo proceso de fondo); en orden de llegada.
  leyendo = leyendo.then(async () => {
    const { leerFacturaPdf } = await import('./leer-factura.js');
    for (const fila of filas) {
      try {
        const r = await leerFacturaPdf(await fila._file.arrayBuffer());
        if (!r.ok) throw new Error(r.error);
        const f = r.factura;
        fila.factura = f;
        fila.id = idFactura(f);
        if (esNC(f)) {
          fila.categoria = null; fila.periodo = null;
          fila.clienteId = asociadasDe(f).map((a) => a.factura?.clienteId).find(Boolean) || detectarCliente(f)?.id || null;
        } else {
          fila.clienteId = detectarCliente(f)?.id || null;
          fila.periodoTexto = periodoDelTexto(f);
        }
        fila.estado = 'ok';
      } catch (err) {
        console.warn(fila.archivo, err);
        fila.estado = 'error';
        fila.error = /Invalid PDF|PDF header/i.test(err.message) ? 'No es un PDF válido.' : err.message;
      }
      delete fila._file;
      dibujarLote();
    }
  }).catch((err) => { console.error(err); aviso('No se pudo cargar el lector de PDF. Revisá la conexión.'); });
}

/** Emisor más común entre las facturas guardadas: si una nueva es de otro CUIT, se avisa. */
function emisorHabitual() {
  const cuenta = {};
  estado.facturas.forEach((f) => { if (f.emisorCuit) cuenta[f.emisorCuit] = (cuenta[f.emisorCuit] || 0) + 1; });
  return Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/** Avisos de una fila (no impiden guardar, salvo los de "bloquea"). */
function revisarFila(fila, i) {
  const out = [];
  if (fila.estado !== 'ok') return out;
  const f = fila.factura;
  if (estado.lote.findIndex((x) => x.id === fila.id) !== i) out.push({ t: 'Repetida en esta carga: no se guarda.', bloquea: true, repetida: true });
  else if (estado.facturas.some((x) => x.id === fila.id)) out.push({ t: 'Ya estaba cargada: se actualiza.' });
  if (esNC(f)) {
    out.push(...efectoNC(f, estado.lote.filter((x) => x.estado === 'ok').map((x) => x.factura)).map((t) => ({ t, info: true })));
  } else {
    if (!fila.categoria) out.push({ t: 'Elegí el tipo (arriba o acá).', bloquea: true });
    const nc = notasQueAnulan(f, estado.lote.filter((x) => x.estado === 'ok').map((x) => x.factura));
    if (nc.length) out.push({ t: `La ${nc.map(fmtComprobante).join(' y la ')} la anula o descuenta.`, info: true });
  }
  if (fila.categoria === 'ABONO' && fila.periodoTexto && fila.periodoTexto !== fila.periodo) {
    out.push({ t: `El texto dice ${fmtPeriodo(fila.periodoTexto)}.`, usarPeriodo: fila.periodoTexto });
  }
  if (!fila.clienteId) out.push({ t: 'Elegí el cliente (o crealo).' });
  (f.avisos || []).forEach((t) => out.push({ t }));
  const emisor = emisorHabitual();
  if (emisor && f.emisorCuit && f.emisorCuit !== emisor) out.push({ t: `Emitida por otro CUIT (${fmtCuit(f.emisorCuit)}).` });
  return out;
}

function opcionesCliente(f, elegido) {
  const doc = soloDigitos(f.receptor?.doc);
  const orden = (a, b) => a.nombre.localeCompare(b.nombre, 'es');
  const mismos = estado.clientes.filter((c) => doc && soloDigitos(c.cuit) === doc).sort(orden);
  const otros = estado.clientes.filter((c) => !mismos.includes(c)).sort(orden);
  const opt = (c) => `<option value="${esc(c.id)}" ${c.id === elegido ? 'selected' : ''}>${esc(c.nombre)}${c.razonSocial ? ' · ' + esc(c.razonSocial) : ''}</option>`;
  return `<option value="">— sin cliente —</option>`
    + (mismos.length ? `<optgroup label="Mismo CUIT">${mismos.map(opt).join('')}</optgroup>` : '')
    + (otros.length ? `<optgroup label="Otros clientes">${otros.map(opt).join('')}</optgroup>` : '');
}
const opcionesCategoria = (elegida) => `<option value="">— tipo —</option>` + CATEGORIAS.map((c) => `<option ${c === elegida ? 'selected' : ''}>${c}</option>`).join('');
function selectsPeriodo(p) {
  const [a, m] = (p || periodoElegido()).split('-');
  const anios = new Set([-3, -2, -1, 0, 1].map((d) => String(hoy.getFullYear() + d)).concat(a));
  return `<select data-f="mes" aria-label="Mes">${MESES.map((x, i) => `<option value="${dos(i + 1)}" ${dos(i + 1) === m ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <select data-f="anio" aria-label="Año">${[...anios].sort().map((x) => `<option ${x === a ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
}

function dibujarLote() {
  $('paso-revisar').hidden = !estado.lote.length;
  if (!estado.lote.length) return;
  const filas = estado.lote.map((fila, i) => {
    if (fila.estado === 'leyendo') return `<tr class="leyendo"><td colspan="6">${esc(fila.archivo)}</td><td class="nota">leyendo…</td></tr>`;
    if (fila.estado === 'error') {
      return `<tr class="con-error" data-i="${i}"><td colspan="5"><strong>${esc(fila.archivo)}</strong><br><span class="error">${esc(fila.error)}</span></td>
        <td><span class="marca mal">No se pudo leer</span></td><td><button class="quitar" data-quitar title="Quitar de la carga">×</button></td></tr>`;
    }
    const f = fila.factura;
    const avisos = revisarFila(fila, i);
    const clinica = clinicaDe(f);
    const marca = avisos.some((a) => a.repetida) ? '<span class="marca mal">Repetida</span>'
      : avisos.some((a) => a.bloquea) ? '<span class="marca alerta">Falta el tipo</span>'
        : estado.facturas.some((x) => x.id === fila.id) ? '<span class="marca">Se actualiza</span>' : '<span class="marca bien">Nueva</span>';
    return `<tr data-i="${i}">
      <td><strong>${esc(fmtComprobante(f))}</strong><small>${esc(fila.archivo)}</small></td>
      <td>${esc(fmtFecha(f.fecha))}</td>
      <td class="celda-cliente">
        <div class="cli-fila"><select data-f="cliente">${opcionesCliente(f, fila.clienteId)}</select>
        ${fila.clienteId ? '' : '<button class="enlace" data-crear-cliente type="button">+ crear</button>'}</div>
        <small>${esc(f.receptor?.razonSocial || '')}${f.receptor?.doc ? ' · ' + esc(fmtCuit(f.receptor.doc)) : ''}${clinica ? ' · <em>' + esc(clinica) + '</em>' : ''}</small>
      </td>
      <td class="celda-tipo">${esNC(f) ? '<span class="chip nc">NOTA DE CRÉDITO</span>' : `<select data-f="categoria">${opcionesCategoria(fila.categoria)}</select>
        ${fila.categoria === 'ABONO' ? `<div class="periodo-fila">${selectsPeriodo(fila.periodo)}</div>` : ''}`}</td>
      <td class="num">${esc(pesos(f.total))}<small>${f.items.length} ${f.items.length === 1 ? 'ítem' : 'ítems'}</small></td>
      <td>${marca}${avisos.filter((a) => !a.repetida).map((a) => `<small class="${a.bloquea ? 'error' : a.info ? 'info-txt' : 'alerta-txt'}">${esc(a.t)}${a.usarPeriodo ? ` <button class="enlace" data-usar-periodo="${a.usarPeriodo}" type="button">usar ${esc(fmtPeriodo(a.usarPeriodo))}</button>` : ''}</small>`).join('')}</td>
      <td><button class="quitar" data-quitar title="Quitar de la carga">×</button></td>
    </tr>`;
  });
  $('tabla-revisar').tBodies[0].innerHTML = filas.join('');
  const ok = filasParaGuardar();
  const leyendo = estado.lote.filter((x) => x.estado === 'leyendo').length;
  const errores = estado.lote.filter((x) => x.estado === 'error').length;
  const total = ok.reduce((s, x) => s + (esNC(x.factura) ? 0 : x.factura.total || 0), 0);
  $('revisar-resumen').textContent = [
    `${ok.length} para guardar (${pesos(total)})`,
    leyendo ? `${leyendo} leyendo` : '',
    errores ? `${errores} sin leer` : '',
  ].filter(Boolean).join(' · ');
  // Abonos cuyo texto dice otro mes: corregirlos todos de una vez.
  const distintos = estado.lote.filter((x) => x.estado === 'ok' && x.categoria === 'ABONO' && x.periodoTexto && x.periodoTexto !== x.periodo);
  $('btn-usar-meses').hidden = distintos.length < 2;
  $('btn-usar-meses').textContent = `usar el mes que dice el texto en las ${distintos.length} que no coinciden`;
  $('btn-guardar').disabled = !!leyendo || !ok.length;
  const palabra = ok.some((x) => esNC(x.factura)) ? ['comprobante', 'comprobantes'] : ['factura', 'facturas'];
  $('btn-guardar').textContent = ok.length ? `Guardar ${ok.length} ${palabra[ok.length === 1 ? 0 : 1]}` : 'Guardar';
}
const filasParaGuardar = () => estado.lote.filter((x, i) => x.estado === 'ok' && !revisarFila(x, i).some((a) => a.repetida));

$('tabla-revisar').addEventListener('change', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const fila = estado.lote[Number(tr.dataset.i)];
  const f = e.target.dataset.f;
  if (f === 'cliente') fila.clienteId = e.target.value || null;
  if (f === 'categoria') { fila.categoria = e.target.value; fila.periodo = fila.categoria === 'ABONO' ? (fila.periodo || periodoElegido()) : null; }
  if (f === 'mes' || f === 'anio') fila.periodo = `${tr.querySelector('[data-f=anio]').value}-${tr.querySelector('[data-f=mes]').value}`;
  dibujarLote();
});
$('tabla-revisar').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const i = Number(tr.dataset.i);
  const fila = estado.lote[i];
  if (e.target.closest('[data-quitar]')) { estado.lote.splice(i, 1); dibujarLote(); return; }
  if (e.target.closest('[data-usar-periodo]')) { fila.periodo = e.target.dataset.usarPeriodo; dibujarLote(); return; }
  if (e.target.closest('[data-crear-cliente]')) abrirCliente(null, clienteSugerido(fila.factura));
});
$('btn-usar-meses').addEventListener('click', () => {
  estado.lote.forEach((x) => { if (x.estado === 'ok' && x.categoria === 'ABONO' && x.periodoTexto) x.periodo = x.periodoTexto; });
  dibujarLote();
});
$('btn-descartar').addEventListener('click', () => {
  if (estado.lote.length && !confirm('¿Descartar las facturas leídas sin guardarlas?')) return;
  estado.lote = [];
  dibujarLote();
});

/** Datos para crear un cliente desde una factura. */
function clienteSugerido(f) {
  const clinica = clinicaDe(f);
  const cond = CONDICIONES_IVA.find((c) => normalizar(c) === normalizar(f.receptor?.condicionIva)) || 'Consumidor Final';
  const mismoCuit = estado.clientes.find((c) => soloDigitos(c.cuit) === soloDigitos(f.receptor?.doc));
  return {
    nombre: '', razonSocial: clinica || f.receptor?.razonSocial || '', razonEnFactura: !!clinica,
    cuit: f.receptor?.doc || '', condicionIva: cond, domicilio: 1, grupo: mismoCuit?.grupo || '',
  };
}

$('btn-guardar').addEventListener('click', async () => {
  const filas = filasParaGuardar();
  const sinTipo = filas.filter((x) => !x.categoria && !esNC(x.factura));
  if (sinTipo.length) { errorCarga(`Falta elegir el tipo en ${sinTipo.length} ${sinTipo.length === 1 ? 'factura' : 'facturas'}.`); return; }
  const sinCliente = filas.filter((x) => !x.clienteId).length;
  if (sinCliente && !confirm(`${sinCliente} ${sinCliente === 1 ? 'factura queda' : 'facturas quedan'} sin cliente (se pueden asignar después). ¿Guardar igual?`)) return;
  errorCarga('');
  const boton = $('btn-guardar');
  boton.disabled = true;
  let n = 0;
  try {
    for (const fila of filas) {
      const doc = armarFactura(fila);
      await datos.guardarEn('facturas', doc);
      const i = estado.facturas.findIndex((x) => x.id === doc.id);
      if (i >= 0) estado.facturas[i] = doc; else estado.facturas.push(doc);
      n++;
    }
    estado.lote = [];
    const cambios = await aplicarNotasCredito();
    aviso(`${n} ${n === 1 ? 'comprobante guardado' : 'comprobantes guardados'}.`
      + (cambios.length ? ` Notas de crédito aplicadas: ${cambios.join(' · ')}.` : ''));
    dibujarTodo();
  } catch (err) {
    console.error(err);
    estado.lote = estado.lote.filter((x) => !filas.slice(0, n).includes(x));
    errorCarga(`Se guardaron ${n} de ${filas.length}. No se pudo seguir: revisá la conexión y volvé a tocar Guardar.`);
    dibujarTodo();
  } finally { boton.disabled = false; }
});
function errorCarga(m) { $('cargar-error').textContent = m; $('cargar-error').hidden = !m; }

/** Documento que se guarda: los datos leídos del PDF + cliente, clínica, tipo y período. */
function armarFactura(fila) {
  const { avisos, ...f } = fila.factura;
  return {
    ...f,
    id: fila.id,
    letra: letraDe(f),
    clienteId: fila.clienteId || null,
    clinica: clinicaDe(f),
    ...(esNC(f) ? { esNC: true, clinica: null } : {}),
    categoria: esNC(f) ? null : fila.categoria,
    periodo: !esNC(f) && fila.categoria === 'ABONO' ? fila.periodo : null,
    periodoTexto: fila.periodoTexto || null,
    archivo: fila.archivo,
    cargada: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- NOTAS DE CRÉDITO
// La NC dice a qué factura corresponde ("Fac. C: 00003-00000217" → `asociados`). Si anula el total, la factura queda
// anulada sola; si es por menos, se descuenta (`creditos`). Si la factura todavía no está cargada, se aplica cuando se cargue.
const idDe = (tipo, pv, nro) => idFactura({ tipo, puntoVenta: pv, numero: nro });
const nroNC = (n) => `${String(n.puntoVenta).padStart(5, '0')}-${String(n.numero).padStart(8, '0')}`;
/** Facturas que nombra la NC: [{ id, texto, factura (guardada o de la carga) | null }]. */
function asociadasDe(n, enCarga = []) {
  return (n.asociados || []).map((a) => {
    const id = idDe(a.tipo, a.puntoVenta, a.numero);
    const factura = estado.facturas.find((x) => x.id === id) || enCarga.find((x) => idFactura(x) === id) || null;
    return { id, factura, texto: `${({ 1: 'Factura A', 6: 'Factura B', 11: 'Factura C', 51: 'Factura M' })[a.tipo] || 'Comprobante'} ${String(a.puntoVenta).padStart(5, '0')}-${String(a.numero).padStart(8, '0')}` };
  });
}
/** Qué hace la NC: 'anula' (cubre el total de las facturas que nombra), 'descuenta' (menos) o null (no nombra ninguna). */
function tipoEfecto(n, asociadas) {
  if (!asociadas.length) return null;
  const cargadas = asociadas.filter((a) => a.factura);
  const suma = cargadas.reduce((s, a) => s + (a.factura.total || 0), 0);
  if (cargadas.length < asociadas.length) return 'pendiente';
  return n.total >= suma - 0.01 ? 'anula' : 'descuenta';
}
/** Textos para la revisión de la carga y el detalle. */
function efectoNC(n, enCarga = []) {
  const as = asociadasDe(n, enCarga);
  if (!as.length) return ['No dice a qué factura corresponde: anulá la factura a mano (botón Anular).'];
  const ef = tipoEfecto(n, as);
  const nombres = as.map((a) => a.texto).join(' y ');
  if (ef === 'anula') return [`Anula la ${nombres}.`];
  if (ef === 'descuenta') return [`Descuenta ${pesos(n.total)} de la ${nombres}.`];
  const faltan = as.filter((a) => !a.factura).map((a) => a.texto);
  return [as.length === 1 ? `Corresponde a la ${nombres}, que todavía no está cargada: se aplica cuando la cargues.`
    : `Corresponde a la ${nombres}. Falta cargar ${faltan.join(' y ')}: se aplica cuando estén todas.`];
}
/** NC (guardadas o en la carga) que nombran a esta factura. */
function notasQueAnulan(f, enCarga = []) {
  const id = idFactura(f);
  return [...estado.facturas, ...enCarga].filter((n) => esNC(n) && (n.asociados || []).some((a) => idDe(a.tipo, a.puntoVenta, a.numero) === id));
}
/** Recorre las NC guardadas y deja cada factura nombrada anulada o con su descuento. Devuelve textos de lo que cambió. */
async function aplicarNotasCredito() {
  const hechos = [];
  for (const n of estado.facturas.filter(esNC)) {
    const as = asociadasDe(n);
    const ef = tipoEfecto(n, as);
    if (ef !== 'anula' && ef !== 'descuenta') continue;
    for (const { factura: f } of as) {
      let nueva = null;
      if (ef === 'anula' && !f.anulada) {
        nueva = { ...f, anulada: { motivo: n.items?.[0]?.descripcion || 'Nota de crédito', notaCredito: nroNC(n), fecha: n.fecha, en: new Date().toISOString(), nc: n.id } };
        delete nueva.creditos;
      } else if (ef === 'descuenta' && !(f.creditos || []).some((c) => c.nc === n.id)) {
        nueva = { ...f, creditos: [...(f.creditos || []), { nc: n.id, notaCredito: nroNC(n), importe: n.total, fecha: n.fecha }] };
      }
      if (!nueva) continue;
      await datos.guardarEn('facturas', nueva);
      estado.facturas[estado.facturas.indexOf(f)] = nueva;
      hechos.push(`${fmtComprobante(f)} ${ef === 'anula' ? 'anulada' : `con ${pesos(n.total)} descontados`}`);
    }
  }
  return hechos;
}
/** Al borrar una NC: sacar lo que había hecho en sus facturas. */
async function deshacerNC(n) {
  for (const f of [...estado.facturas]) {
    let nueva = null;
    if (f.anulada?.nc === n.id) { const { anulada, ...x } = f; nueva = x; }
    else if ((f.creditos || []).some((c) => c.nc === n.id)) nueva = { ...f, creditos: f.creditos.filter((c) => c.nc !== n.id) };
    if (!nueva) continue;
    await datos.guardarEn('facturas', nueva);
    estado.facturas[estado.facturas.indexOf(f)] = nueva;
  }
}

// ---------------------------------------------------------------- LISTA
function dibujarFiltros() {
  const g = $('f-grupo').value, c = $('f-cliente').value;
  $('f-grupo').innerHTML = '<option value="">Todos los grupos</option>' + gruposDe(estado.clientes).map((x) => `<option ${x === g ? 'selected' : ''}>${esc(x)}</option>`).join('')
    + `<option value="-" ${g === '-' ? 'selected' : ''}>(sin grupo)</option>`;
  $('f-cliente').innerHTML = '<option value="">Todos los clientes</option>'
    + [...estado.clientes].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map((x) => `<option value="${esc(x.id)}" ${x.id === c ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')
    + `<option value="-" ${c === '-' ? 'selected' : ''}>(sin cliente)</option>`;
  $('cuenta-facturas').textContent = estado.facturas.length || '';
  $('cuenta-clientes').textContent = estado.clientes.length || '';
}

function textoDeFactura(f) {
  const c = clientePorId(f.clienteId);
  return normalizar([
    c?.nombre, c?.razonSocial, c?.grupo, f.receptor?.razonSocial, f.receptor?.doc, f.clinica, f.categoria, fmtPeriodo(f.periodo),
    f.numero, String(f.numero).padStart(8, '0'), fmtComprobante(f), fmtFecha(f.fecha), ...(f.items || []).map((i) => i.descripcion),
    esNC(f) ? `nota de credito ${asociadasDe(f).map((a) => a.texto).join(' ')}` : f.cobrada ? `cobrada ${f.cobrada.medio}` : 'pendiente',
    f.anulada ? `anulada ${f.anulada.motivo} nota de credito ${f.anulada.notaCredito} ${Number(f.anulada.notaCredito.split('-')[1])}` : '',
  ].join(' '));
}

function facturasFiltradas() {
  const palabras = normalizar($('f-buscar').value).split(' ').filter(Boolean);
  const cat = $('f-categoria').value, grupo = $('f-grupo').value, cli = $('f-cliente').value;
  const desde = $('f-desde').value, hasta = $('f-hasta').value, est = $('f-estado').value;
  return estado.facturas.filter((f) => {
    if (est === 'vigentes' && (f.anulada || esNC(f))) return false;
    if (est === 'notas' && !esNC(f)) return false;
    if (est === 'anuladas' && !f.anulada) return false;
    if (est === 'cobradas' && (!f.cobrada || f.anulada || esNC(f))) return false;
    if (est === 'pendientes' && !pendiente(f)) return false;
    if (est === 'vencidas' && !(pendiente(f) && colorVencimiento(f) === 'rojo')) return false;
    if (cat && f.categoria !== cat) return false;
    if (grupo === '-' ? grupoDe(f) : grupo && grupoDe(f) !== grupo) return false;
    if (cli === '-' ? f.clienteId : cli && f.clienteId !== cli) return false;
    if (desde && f.fecha < desde) return false;
    if (hasta && f.fecha > hasta) return false;
    if (palabras.length) { const t = textoDeFactura(f); if (!palabras.every((w) => t.includes(w))) return false; }
    return true;
  }).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.numero - a.numero);
}

// ---- Vencimiento y cobro
const PLAZO = 35; // días corridos desde la emisión
const DIAS_VERDE = 28; // 0–28 verde · 29–35 amarillo · 36+ rojo
const diaUTC = (iso) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };
const diasEntre = (desde, hasta) => Math.round((diaUTC(hasta) - diaUTC(desde)) / 86400000);
const sumarDias = (iso, n) => new Date(diaUTC(iso) + n * 86400000).toISOString().slice(0, 10);
const vencimientoDe = (f) => (f.fecha ? sumarDias(f.fecha, PLAZO) : null);
const pendiente = (f) => !f.anulada && !f.cobrada && !esNC(f);
/** Color del vencimiento según los días desde la emisión (solo mientras está pendiente de cobro). */
function colorVencimiento(f) {
  if (!pendiente(f) || !f.fecha) return '';
  const d = diasEntre(f.fecha, hoyISO());
  return d <= DIAS_VERDE ? 'verde' : d <= PLAZO ? 'amarillo' : 'rojo';
}
/** Celda "Pago": días antes/después del vencimiento; verde si se cobró dentro de los 35 días, rojo si no. */
function celdaPago(f) {
  if (!f.cobrada || f.anulada || esNC(f)) return '<td></td>';
  const respecto = diasEntre(vencimientoDe(f), f.cobrada.fecha); // negativo = antes del vencimiento
  const enTermino = diasEntre(f.fecha, f.cobrada.fecha) <= PLAZO;
  const n = Math.abs(respecto);
  const texto = respecto === 0 ? 'el día del vencimiento' : `${n} ${n === 1 ? 'día' : 'días'} ${respecto < 0 ? 'antes' : 'después'}`;
  return `<td class="celda-pago ${enTermino ? 'en-termino' : 'tarde'}"><strong>${esc(texto)}</strong><small>${esc(fmtFecha(f.cobrada.fecha))} · ${esc(f.cobrada.medio)}</small></td>`;
}
const seleccion = new Set(); // ids tildados para cobrar juntos

/** Números salteados: por tipo + punto de venta, entre la primera y la última cargadas.
 *  Devuelve Map id-de-factura → { desde, hasta } (lo que falta justo antes de esa factura). */
function faltantes() {
  const series = new Map();
  for (const f of estado.facturas) {
    if (!f.numero) continue;
    const k = `${f.tipo}-${f.puntoVenta}`;
    if (!series.has(k)) series.set(k, []);
    series.get(k).push(f);
  }
  const huecos = new Map();
  for (const fs of series.values()) {
    fs.sort((a, b) => a.numero - b.numero);
    for (let i = 1; i < fs.length; i++) {
      if (fs[i].numero - fs[i - 1].numero > 1) huecos.set(fs[i].id, { desde: fs[i - 1].numero + 1, hasta: fs[i].numero - 1, f: fs[i] });
    }
  }
  return huecos;
}
const textoHueco = (h) => {
  const n = (x) => String(x).padStart(8, '0');
  const pv = String(h.f.puntoVenta).padStart(5, '0');
  const cant = h.hasta - h.desde + 1;
  return cant === 1 ? `Falta ${h.f.tipoNombre || 'Comprobante'} ${pv}-${n(h.desde)}`
    : `Faltan ${cant}: ${h.f.tipoNombre || 'Comprobante'} ${pv}-${n(h.desde)} a ${n(h.hasta)}`;
};

function dibujarFacturas() {
  const lista = facturasFiltradas();
  const total = lista.reduce((s, f) => s + neto(f), 0);
  const porCobrar = lista.reduce((s, f) => s + (pendiente(f) ? neto(f) : 0), 0);
  const anuladas = lista.filter((f) => f.anulada).length;
  $('lista-resumen').textContent = estado.facturas.length
    ? `${lista.length} de ${estado.facturas.length} ${estado.facturas.length === 1 ? 'factura' : 'facturas'} · total ${pesos(total)} · pendiente de cobro ${pesos(porCobrar)}`
      + (anuladas ? ` (${anuladas} ${anuladas === 1 ? 'anulada no suma' : 'anuladas no suman'})` : '')
      + (lista.some(esNC) ? ' · las notas de crédito no suman: ya restan en su factura' : '')
    : 'Todavía no cargaste facturas: andá a «Cargar».';
  const huecos = faltantes();
  const cantFaltan = [...huecos.values()].reduce((s, h) => s + h.hasta - h.desde + 1, 0);
  $('lista-faltan').hidden = !cantFaltan;
  $('lista-faltan').textContent = cantFaltan
    ? `⚠ ${cantFaltan === 1 ? 'Falta 1 factura' : `Faltan ${cantFaltan} facturas`} en la numeración: ${[...huecos.values()].map(textoHueco).join(' · ')}`
    : '';
  // Las filas de aviso van en la lista "cruda" (sin filtros que achiquen la lista, salvo fechas).
  const cruda = !$('f-buscar').value.trim() && !$('f-categoria').value && !$('f-grupo').value && !$('f-cliente').value && !$('f-estado').value;
  // La selección solo guarda pendientes que existen.
  [...seleccion].forEach((id) => { const f = estado.facturas.find((x) => x.id === id); if (!f || !pendiente(f)) seleccion.delete(id); });
  $('tabla-facturas').tBodies[0].innerHTML = lista.map((f) => {
    if (esNC(f)) return filaNC(f);
    const c = clientePorId(f.clienteId);
    const a = f.anulada;
    const venc = vencimientoDe(f);
    return `<tr data-id="${esc(f.id)}" class="clic ${a ? 'anulada' : ''} ${seleccion.has(f.id) ? 'tildada' : ''}">
      <td class="celda-tilde">${pendiente(f) ? `<input type="checkbox" data-tilde ${seleccion.has(f.id) ? 'checked' : ''} aria-label="Tildar">` : ''}</td>
      <td>${esc(fmtFecha(f.fecha))}</td>
      <td>${esc(fmtComprobante(f))}</td>
      <td>${c ? `<strong>${esc(c.nombre)}</strong>` : '<span class="alerta-txt">sin cliente</span>'}<small>${esc(f.clinica || f.receptor?.razonSocial || '')}</small></td>
      <td>${esc(grupoDe(f))}</td>
      <td><span class="chip ${esc((f.categoria || '').split(' ')[0].toLowerCase())}">${esc(f.categoria || '—')}</span>${f.periodo ? `<small>${esc(fmtPeriodo(f.periodo))}</small>` : ''}</td>
      <td class="num"><span class="importe">${esc(pesos(f.total))}</span>${a ? `<small>NC ${esc(a.notaCredito)}</small>` : ''}${(f.creditos || []).map((x) => `<small>− ${esc(pesos(x.importe))} NC ${esc(x.notaCredito)}</small>`).join('')}${retencionesDe(f).map(({ ret, importe, cuantas }) => `<small class="ret-txt" title="Retención doc. ${esc(ret.documento)} del ${esc(fmtFecha(ret.fecha))}">ret. ${importe != null ? '− ' + esc(pesos(importe)) : cuantas === 1 ? '− ' + esc(pesos(ret.total)) : 'sin detalle'}</small>`).join('')}</td>
      <td class="celda-venc ${colorVencimiento(f)}">${esc(fmtFecha(venc))}${pendiente(f) && venc ? `<small>${esc(textoDias(f))}</small>` : ''}</td>
      ${celdaPago(f)}
      <td class="celda-anular">${a
    ? `<span class="marca mal" title="${esc(a.motivo)} · ${esc(fmtFecha(a.fecha))}">ANULADA</span><small>${esc(a.motivo)}</small>`
    : f.cobrada ? '<span class="marca bien">COBRADA</span>'
      : '<button class="btn chico" data-cobrar type="button">Cobrada</button> <button class="btn chico peligro" data-anular type="button">Anular</button>'}</td>
    </tr>${cruda && huecos.has(f.id) ? `<tr class="fila-falta"><td></td><td colspan="9"><b class="ic-falta" aria-hidden="true">!</b> ${esc(textoHueco(huecos.get(f.id)))} <small>número salteado: no está cargada</small></td></tr>` : ''}`;
  }).join('');
  const visibles = lista.filter(pendiente);
  $('tilde-todas').checked = visibles.length > 0 && visibles.every((f) => seleccion.has(f.id));
  $('tilde-todas').disabled = !visibles.length;
  dibujarSeleccion();
}
function filaNC(n) {
  const c = clientePorId(n.clienteId);
  const as = asociadasDe(n);
  const ef = tipoEfecto(n, as);
  const queHace = !as.length ? '<small class="alerta-txt">no dice qué factura</small>'
    : ef === 'anula' ? `anula la ${as.map((a) => esc(a.texto)).join(' y la ')}`
      : ef === 'descuenta' ? `descuenta de la ${as.map((a) => esc(a.texto)).join(' y la ')}`
        : `${as.map((a) => esc(a.texto)).join(' y ')} <small class="alerta-txt">no está cargada</small>`;
  return `<tr data-id="${esc(n.id)}" class="clic fila-nc">
      <td class="celda-tilde"></td>
      <td>${esc(fmtFecha(n.fecha))}</td>
      <td>${esc(fmtComprobante(n))}</td>
      <td>${c ? `<strong>${esc(c.nombre)}</strong>` : '<span class="alerta-txt">sin cliente</span>'}<small>${esc(n.receptor?.razonSocial || '')}</small></td>
      <td>${esc(grupoDe(n))}</td>
      <td><span class="chip nc">NOTA DE CRÉDITO</span></td>
      <td class="num"><span class="importe">− ${esc(pesos(n.total))}</span></td>
      <td colspan="3" class="celda-nc">${queHace}</td>
    </tr>`;
}
/** "faltan 12 días" / "vence hoy" / "vencida hace 3 días" */
function textoDias(f) {
  const d = diasEntre(hoyISO(), vencimientoDe(f));
  if (d === 0) return 'vence hoy';
  return d > 0 ? `faltan ${d} ${d === 1 ? 'día' : 'días'}` : `vencida hace ${-d} ${d === -1 ? 'día' : 'días'}`;
}
function dibujarSeleccion() {
  const sel = estado.facturas.filter((f) => seleccion.has(f.id));
  $('barra-seleccion').hidden = !sel.length;
  const total = sel.reduce((s, f) => s + neto(f), 0);
  const clientes = new Set(sel.map((f) => clientePorId(f.clienteId)?.nombre || f.receptor?.razonSocial));
  $('sel-texto').textContent = `${sel.length} ${sel.length === 1 ? 'factura tildada' : 'facturas tildadas'} · ${pesos(total)}`
    + (clientes.size > 1 ? ` · ${clientes.size} clientes distintos` : '');
}
['f-buscar', 'f-categoria', 'f-grupo', 'f-cliente', 'f-estado', 'f-desde', 'f-hasta'].forEach((id) => $(id).addEventListener('input', dibujarFacturas));
$('f-limpiar').addEventListener('click', () => {
  ['f-buscar', 'f-categoria', 'f-grupo', 'f-cliente', 'f-estado', 'f-desde', 'f-hasta'].forEach((id) => { $(id).value = ''; });
  dibujarFacturas();
});
$('tabla-facturas').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  const f = estado.facturas.find((x) => x.id === tr.dataset.id);
  if (e.target.closest('[data-tilde]')) {
    if (e.target.checked) seleccion.add(f.id); else seleccion.delete(f.id);
    tr.classList.toggle('tildada', e.target.checked);
    const visibles = facturasFiltradas().filter(pendiente);
    $('tilde-todas').checked = visibles.every((x) => seleccion.has(x.id));
    dibujarSeleccion();
  } else if (e.target.closest('.celda-tilde')) {
    // un clic al lado de la casilla no abre la factura
  } else if (e.target.closest('[data-cobrar]')) abrirCobrar([f]);
  else if (e.target.closest('[data-anular]')) abrirAnular(f);
  else abrirFactura(f);
});
$('tilde-todas').addEventListener('change', (e) => {
  facturasFiltradas().filter(pendiente).forEach((f) => { if (e.target.checked) seleccion.add(f.id); else seleccion.delete(f.id); });
  dibujarFacturas();
});
$('btn-sel-quitar').addEventListener('click', () => { seleccion.clear(); dibujarFacturas(); });
$('btn-sel-cobrar').addEventListener('click', () => abrirCobrar(estado.facturas.filter((f) => seleccion.has(f.id))));

// ---- Cobrar: medio y fecha de pago, para una o varias facturas a la vez
const fcob = $('form-cobrar');
let cobrando = [];
function abrirCobrar(facturas) {
  cobrando = facturas.filter(pendiente);
  if (!cobrando.length) return;
  fcob.reset();
  const n = cobrando.length;
  const total = cobrando.reduce((s, f) => s + neto(f), 0);
  $('cobrar-titulo').textContent = n === 1 ? `Cobrada: ${fmtComprobante(cobrando[0])}` : `Marcar ${n} facturas como cobradas`;
  $('cobrar-datos').textContent = n === 1
    ? `${fmtFecha(cobrando[0].fecha)} · ${clientePorId(cobrando[0].clienteId)?.nombre || cobrando[0].receptor?.razonSocial || ''} · ${pesos(total)}`
    : `${cobrando.map((f) => 'Nº ' + f.numero).join(', ')} · total ${pesos(total)}`;
  $('btn-cobrar-ok').textContent = n === 1 ? 'Marcar como cobrada' : `Marcar ${n} como cobradas`;
  fcob.fecha.value = hoyISO();
  $('cobrar-error').hidden = true;
  $('dlg-cobrar').showModal();
  fcob.medio.focus();
}
fcob.addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = (m) => { $('cobrar-error').textContent = m; $('cobrar-error').hidden = false; };
  const medio = fcob.medio.value.trim();
  const fecha = fcob.fecha.value;
  if (!medio) return error('Elegí o escribí el medio de pago.');
  if (!fecha) return error('Poné la fecha de pago.');
  const antes = cobrando.filter((f) => f.fecha && fecha < f.fecha);
  if (antes.length && !confirm(`La fecha de pago es anterior a la emisión de ${antes.length === 1 ? 'la factura' : antes.length + ' facturas'}. ¿Seguir igual?`)) return;
  const boton = $('btn-cobrar-ok');
  boton.disabled = true;
  let n = 0;
  try {
    for (const f of cobrando) {
      const nueva = { ...f, cobrada: { medio, fecha, en: new Date().toISOString() } };
      await datos.guardarEn('facturas', nueva);
      estado.facturas[estado.facturas.indexOf(f)] = nueva;
      seleccion.delete(f.id);
      n++;
    }
    $('dlg-cobrar').close();
    aviso(n === 1 ? `${fmtComprobante(cobrando[0])} cobrada.` : `${n} facturas marcadas como cobradas.`);
  } catch (err) {
    console.error(err);
    error(`Se guardaron ${n} de ${cobrando.length}. Revisá la conexión y probá de nuevo.`);
    cobrando = cobrando.slice(n);
  } finally {
    boton.disabled = false;
    dibujarTodo();
  }
});

// ---- Anular: motivo + Nº de la Nota de Crédito (la factura queda en la lista, marcada, y no suma en los totales)
const fa = $('form-anular');
let facturaAnulando = null;
function abrirAnular(f) {
  facturaAnulando = f;
  fa.reset();
  $('anular-titulo').textContent = fmtComprobante(f);
  const c = clientePorId(f.clienteId);
  $('anular-datos').textContent = `${fmtFecha(f.fecha)} · ${c?.nombre || f.receptor?.razonSocial || ''} · ${pesos(f.total)}`;
  fa.fecha.value = hoyISO();
  $('anular-error').hidden = true;
  $('dlg-anular').showModal();
  fa.motivo.focus();
}
/** "15" → "00003-00000015" (punto de venta de la factura); "3-15" o "00003-00000015" → "00003-00000015". */
function numeroNotaCredito(texto, pvFactura) {
  const partes = String(texto || '').trim().split(/[-\s/]+/).filter(Boolean);
  if (!partes.length || partes.length > 2 || !partes.every((p) => /^\d+$/.test(p))) return null;
  const [pv, n] = partes.length === 2 ? partes : [pvFactura, partes[0]];
  if (!Number(n) || String(Number(pv)).length > 5 || String(Number(n)).length > 8) return null;
  return `${String(Number(pv)).padStart(5, '0')}-${String(Number(n)).padStart(8, '0')}`;
}
fa.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = facturaAnulando;
  const error = (m) => { $('anular-error').textContent = m; $('anular-error').hidden = false; };
  const motivo = fa.motivo.value.trim();
  const notaCredito = numeroNotaCredito(fa.notaCredito.value, f.puntoVenta);
  if (!motivo) return error('Escribí o elegí el motivo.');
  if (!notaCredito) return error('Escribí el número de la Nota de Crédito (ej. 15, 3-15 o 00003-00000015).');
  if (!fa.fecha.value) return error('Poné la fecha de anulación.');
  const otra = estado.facturas.find((x) => x !== f && x.anulada?.notaCredito === notaCredito);
  if (otra && !confirm(`La Nota de Crédito ${notaCredito} ya anula la ${fmtComprobante(otra)}. ¿Usarla igual?`)) return;
  const nueva = { ...f, anulada: { motivo, notaCredito, fecha: fa.fecha.value, en: new Date().toISOString() } };
  try {
    await datos.guardarEn('facturas', nueva);
    estado.facturas[estado.facturas.indexOf(f)] = nueva;
    $('dlg-anular').close();
    dibujarTodo();
    aviso(`${fmtComprobante(f)} anulada con la NC ${notaCredito}.`);
  } catch (err) { console.error(err); error('No se pudo guardar. Revisá la conexión.'); }
});

// Detalle de una factura (se puede corregir cliente, tipo y período)
let facturaAbierta = null;
function abrirFactura(f) {
  if (!f) return;
  facturaAbierta = f;
  $('fac-titulo').textContent = fmtComprobante(f);
  const r = f.receptor || {};
  $('fac-cuerpo').innerHTML = `
    <div class="fac-datos">
      <div><span>Fecha</span>${esc(fmtFecha(f.fecha))}</div>
      <div><span>Receptor</span>${esc(r.razonSocial || '')}<small>${esc(r.tipoDoc || '')} ${esc(fmtCuit(r.doc))} · ${esc(r.condicionIva || '')}</small><small>${esc(r.domicilio || '')}</small></div>
      <div><span>Condición de venta</span>${esc(f.condicionVenta || '')}</div>
      <div><span>CAE</span>${esc(f.cae || '')}<small>vence ${esc(fmtFecha(f.vtoCae))}</small></div>
    </div>
    ${f.cobrada && !f.anulada ? `<div class="fac-cobrada"><strong>COBRADA</strong> el ${esc(fmtFecha(f.cobrada.fecha))} · ${esc(f.cobrada.medio)}
      · vencía el ${esc(fmtFecha(vencimientoDe(f)))} <button type="button" class="enlace" id="btn-descobrar">deshacer el cobro</button></div>` : ''}
    ${f.anulada ? `<div class="fac-anulada"><strong>ANULADA</strong> con la Nota de Crédito ${esc(f.anulada.notaCredito)} el ${esc(fmtFecha(f.anulada.fecha))}${f.anulada.nc ? ' (cargada: se anuló sola)' : ''}.
      <br>Motivo: ${esc(f.anulada.motivo)} <button type="button" class="enlace" id="btn-desanular">deshacer la anulación</button></div>` : ''}
    ${(f.creditos || []).map((x) => `<div class="fac-anulada"><strong>NOTA DE CRÉDITO ${esc(x.notaCredito)}</strong> del ${esc(fmtFecha(x.fecha))}: descuenta ${esc(pesos(x.importe))}. Queda ${esc(pesos(neto(f)))}.</div>`).join('')}
    ${retencionesDe(f).map(({ ret, importe, cuantas }) => `<div class="fac-ret"><strong>RETENCIÓN${ret.impuesto ? ' ' + esc(ret.impuesto) : ''}</strong>
      · documento ${esc(ret.documento)} del ${esc(fmtFecha(ret.fecha))}:
      ${importe != null ? `<strong>${esc(pesos(importe))}</strong> en esta factura${cuantas > 1 ? ` (total ${esc(pesos(ret.total))} entre ${cuantas} facturas)` : ''}`
    : cuantas === 1 ? `<strong>${esc(pesos(ret.total))}</strong>` : `${esc(pesos(ret.total))} entre ${cuantas} facturas (el certificado no dice cuánto de cada una)`}
      <button type="button" class="enlace" data-abrir-ret="${esc(ret.id)}">ver la retención</button></div>`).join('')}
    ${esNC(f) ? `<div class="fac-nc">${efectoNC(f).map(esc).join(' ')} ${asociadasDe(f).filter((a) => a.factura).map((a) => `<button type="button" class="enlace" data-abrir-asociada="${esc(a.id)}">ver ${esc(a.texto)}</button>`).join(' ')}</div>` : ''}
    <div class="fac-editar">
      <label>Cliente <select data-f="cliente">${opcionesCliente(f, f.clienteId)}</select></label>
      ${esNC(f) ? '' : `<label>Tipo <select data-f="categoria">${opcionesCategoria(f.categoria)}</select></label>
      <label data-periodo ${f.categoria === 'ABONO' ? '' : 'hidden'}>Período del abono <span class="periodo-fila">${selectsPeriodo(f.periodo)}</span></label>`}
    </div>
    <table class="tabla-f items-f">
      <thead><tr><th class="num">Cant.</th><th>Descripción</th><th>Unidad</th><th class="num">Precio unit.</th><th class="num">Subtotal</th></tr></thead>
      <tbody>${(f.items || []).map((i) => `<tr><td class="num">${esc(String(i.cantidad).replace('.', ','))}</td><td>${esc(i.descripcion)}</td><td>${esc(i.unidad)}</td><td class="num">${esc(pesos(i.precio))}</td><td class="num">${esc(pesos(i.subtotal))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td colspan="3">Total</td><td class="num">${esc(pesos(f.total))}</td></tr></tfoot>
    </table>
    <p class="nota">Archivo: ${esc(f.archivo || '')}${esNC(f) || f.anulada ? '' : ' · <button type="button" class="enlace" id="btn-fac-ret">+ cargar una retención de esta factura</button>'}</p>`;
  $('dlg-factura').showModal();
}
$('fac-cuerpo').addEventListener('click', async (e) => {
  const ret = e.target.closest('[data-abrir-ret]');
  if (ret) { $('dlg-factura').close(); abrirRetencion(estado.retenciones.find((x) => x.id === ret.dataset.abrirRet)); return; }
  if (e.target.id === 'btn-fac-ret') { const f = facturaAbierta; $('dlg-factura').close(); abrirRetencion(null, { clienteId: f.clienteId || '', numeros: [nroFactura(f)] }); return; }
  const asociada = e.target.closest('[data-abrir-asociada]');
  if (asociada) { $('dlg-factura').close(); abrirFactura(estado.facturas.find((x) => x.id === asociada.dataset.abrirAsociada)); return; }
  if (e.target.id === 'btn-descobrar') {
    const f = facturaAbierta;
    if (!confirm(`¿Deshacer el cobro de la ${fmtComprobante(f)}? Vuelve a quedar pendiente.`)) return;
    const { cobrada, ...nueva } = f;
    try {
      await datos.guardarEn('facturas', nueva);
      estado.facturas[estado.facturas.indexOf(f)] = nueva;
      $('dlg-factura').close();
      dibujarTodo();
      aviso('Cobro deshecho.');
    } catch (err) { console.error(err); aviso('No se pudo guardar. Revisá la conexión.'); }
    return;
  }
  if (e.target.id !== 'btn-desanular') return;
  const f = facturaAbierta;
  if (!confirm(`¿Deshacer la anulación de la ${fmtComprobante(f)}? Vuelve a sumar en los totales.`)) return;
  const { anulada, ...nueva } = f;
  try {
    await datos.guardarEn('facturas', nueva);
    estado.facturas[estado.facturas.indexOf(f)] = nueva;
    $('dlg-factura').close();
    dibujarTodo();
    aviso('Anulación deshecha.');
  } catch (err) { console.error(err); aviso('No se pudo guardar. Revisá la conexión.'); }
});
$('fac-cuerpo').addEventListener('change', (e) => {
  if (e.target.dataset.f === 'categoria') $('fac-cuerpo').querySelector('[data-periodo]').hidden = e.target.value !== 'ABONO';
});
$('btn-fac-guardar').addEventListener('click', async () => {
  const f = facturaAbierta;
  const q = (s) => $('fac-cuerpo').querySelector(s);
  const cat = esNC(f) ? null : q('[data-f=categoria]').value;
  if (!esNC(f) && !cat) { aviso('Elegí el tipo.'); return; }
  const nueva = {
    ...f, clienteId: q('[data-f=cliente]').value || null, categoria: cat,
    periodo: cat === 'ABONO' ? `${q('[data-f=anio]').value}-${q('[data-f=mes]').value}` : null,
  };
  try {
    await datos.guardarEn('facturas', nueva);
    estado.facturas[estado.facturas.indexOf(f)] = nueva;
    $('dlg-factura').close();
    dibujarTodo();
    aviso('Cambios guardados.');
  } catch (err) { console.error(err); aviso('No se pudo guardar. Revisá la conexión.'); }
});
$('btn-fac-borrar').addEventListener('click', async () => {
  const f = facturaAbierta;
  if (!confirm(`¿Borrar la ${fmtComprobante(f)} de esta lista? (En ARCA no cambia nada.)`
    + (esNC(f) ? ' Lo que hizo en su factura (anulación o descuento) se deshace.' : ''))) return;
  try {
    if (esNC(f)) await deshacerNC(f);
    await datos.borrarDe('facturas', f.id);
    estado.facturas = estado.facturas.filter((x) => x !== f);
    $('dlg-factura').close();
    dibujarTodo();
  } catch { aviso('No se pudo borrar.'); }
});

// ---------------------------------------------------------------- CLIENTES
function dibujarClientes() {
  const palabras = normalizar($('c-buscar').value).split(' ').filter(Boolean);
  const porCliente = {};
  estado.facturas.forEach((f) => { if (f.clienteId && !f.anulada && !esNC(f)) { const x = (porCliente[f.clienteId] ||= { n: 0, total: 0 }); x.n++; x.total += neto(f); } });
  const lista = estado.clientes.filter((c) => {
    const t = normalizar([c.nombre, c.razonSocial, c.cuit, c.grupo].join(' '));
    return palabras.every((w) => t.includes(w));
  });
  const grupos = new Map();
  for (const c of lista) {
    const g = limpiarGrupo(c.grupo) || '';
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(c);
  }
  const orden = [...grupos.keys()].sort((a, b) => (!a) - (!b) || a.localeCompare(b, 'es'));
  $('clientes-grupos').innerHTML = !estado.clientes.length
    ? '<p class="cot-vacia">Todavía no hay clientes. Creálos acá o desde la cotización de la lista de precios.</p>'
    : !lista.length ? '<p class="cot-vacia">Ningún cliente coincide.</p>'
      : orden.map((g) => {
        const cs = grupos.get(g).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        const tot = cs.reduce((s, c) => s + (porCliente[c.id]?.total || 0), 0);
        return `<section class="grupo-f">
          <h3>${g ? esc(g) : '<span class="nota">Sin grupo</span>'} <small>${cs.length} ${cs.length === 1 ? 'cliente' : 'clientes'}${tot ? ' · facturado ' + esc(pesos(tot)) : ''}</small></h3>
          <table class="tabla-f"><thead><tr><th>Código</th><th>Razón social / clínica</th><th>CUIT</th><th>Condición IVA</th><th class="num">Facturas</th><th class="num">Total</th></tr></thead>
          <tbody>${cs.map((c) => `<tr data-cli="${esc(c.id)}" class="clic">
            <td><strong>${esc(c.nombre)}</strong></td>
            <td>${esc(c.razonSocial || '')}${c.razonEnFactura ? ' <span class="chip">en la factura</span>' : ''}</td>
            <td>${esc(fmtCuit(c.cuit))}</td><td>${esc(c.condicionIva || '')}</td>
            <td class="num">${porCliente[c.id]?.n || ''}</td><td class="num">${porCliente[c.id] ? esc(pesos(porCliente[c.id].total)) : ''}</td>
          </tr>`).join('')}</tbody></table>
        </section>`;
      }).join('');
}
$('c-buscar').addEventListener('input', dibujarClientes);
$('clientes-grupos').addEventListener('click', (e) => {
  const tr = e.target.closest('[data-cli]');
  if (tr) abrirCliente(clientePorId(tr.dataset.cli));
});
$('btn-cliente-nuevo').addEventListener('click', () => abrirCliente(null));

const fc = $('form-cliente');
$('sel-condicion').innerHTML = CONDICIONES_IVA.map((c) => `<option>${esc(c)}</option>`).join('');
let clienteEditando = null;
function abrirCliente(c, sugerido = null) {
  clienteEditando = c;
  const d = c || sugerido || {};
  fc.reset();
  $('cli-titulo').textContent = c ? `Cliente ${c.nombre}` : 'Nuevo cliente';
  fc.nombre.value = d.nombre || '';
  fc.razonSocial.value = d.razonSocial || '';
  fc.razonEnFactura.checked = !!d.razonEnFactura;
  fc.cuit.value = fmtCuit(d.cuit);
  fc.condicionIva.value = d.condicionIva || 'Consumidor Final';
  fc.domicilio.value = String(d.domicilio || 1);
  fc.grupo.value = d.grupo || '';
  $('lista-grupos').innerHTML = opcionesGrupo(estado.clientes);
  const ab = d.abono || {};
  fc.abonoActivo.checked = !!ab.activo;
  fc.abonoMoneda.value = ab.moneda || 'ARS';
  fc.abonoMonto.value = ab.monto ? String(ab.monto).replace('.', ',') : '';
  fc.abonoDesde.value = ab.desde || '';
  fc.abonoCotizacion.value = ab.cotizacion ? String(ab.cotizacion).replace('.', ',') : '';
  $('abono-controlar').innerHTML = selectsPeriodo(ab.controlarDesde || mesAControlar());
  mostrarCamposAbono();
  $('btn-cli-borrar').hidden = !c;
  $('cli-error').hidden = true;
  $('dlg-cliente').showModal();
  fc.nombre.focus();
}
fc.addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = (m) => { $('cli-error').textContent = m; $('cli-error').hidden = false; };
  const nombre = fc.nombre.value.trim();
  const cuit = soloDigitos(fc.cuit.value);
  if (!nombre) return error('Escribí el código de cliente.');
  const repetido = estado.clientes.find((x) => x.id !== clienteEditando?.id && normalizar(x.nombre) === normalizar(nombre));
  if (repetido) return error(`Ya existe un cliente con el código «${repetido.nombre}».`);
  if (cuit && cuit.length !== 11 && (cuit.length < 7 || cuit.length > 8)) return error('El CUIT tiene 11 números (o el DNI 7 u 8).');
  const abono = leerAbono();
  if (typeof abono === 'string') return error(abono);
  // Mismos campos que guarda la lista de precios (si no, se perderían al guardar desde acá).
  const cliente = {
    ...(clienteEditando || {}), nombre, cuit, condicionIva: fc.condicionIva.value, domicilio: Number(fc.domicilio.value) || 1,
    razonSocial: fc.razonSocial.value.trim(), razonEnFactura: fc.razonEnFactura.checked, grupo: limpiarGrupo(fc.grupo.value), abono,
  };
  try {
    const id = await datos.guardarEn('clientes', cliente);
    const guardado = { ...cliente, id };
    const i = estado.clientes.findIndex((x) => x.id === id);
    if (i >= 0) estado.clientes[i] = guardado; else estado.clientes.push(guardado);
    // Un cliente nuevo o corregido puede resolver facturas de la carga que no tenían cliente.
    estado.lote.forEach((f) => { if (f.estado === 'ok' && !f.clienteId) f.clienteId = detectarCliente(f.factura)?.id || null; });
    $('dlg-cliente').close();
    dibujarTodo();
    aviso(`Cliente ${nombre} guardado.`);
  } catch (err) {
    console.error(err);
    error('No se pudo guardar el cliente. Revisá la conexión.');
  }
});
function mostrarCamposAbono() {
  fc.querySelector('[data-abono-campos]').hidden = !fc.abonoActivo.checked;
  fc.querySelector('[data-solo-usd]').hidden = fc.abonoMoneda.value !== 'USD';
}
fc.abonoActivo.addEventListener('change', mostrarCamposAbono);
fc.abonoMoneda.addEventListener('change', mostrarCamposAbono);
/** Abono del formulario (o un texto de error). Sin abono: se conserva lo cargado pero `activo: false`. */
function leerAbono() {
  const previo = clienteEditando?.abono || null;
  if (!fc.abonoActivo.checked) return previo ? { ...previo, activo: false } : null;
  const monto = fc.abonoMonto.value.trim() ? numeroAr(fc.abonoMonto.value) : null;
  if (fc.abonoMonto.value.trim() && !(monto > 0)) return 'El precio del abono no es un número válido (ej. 127.000 o 127000,50).';
  const cot = fc.abonoCotizacion.value.trim() ? numeroAr(fc.abonoCotizacion.value) : null;
  if (fc.abonoCotizacion.value.trim() && !(cot > 0)) return 'El dólar no es un número válido (ej. 1.050).';
  const sp = $('abono-controlar');
  return {
    activo: true, moneda: fc.abonoMoneda.value, monto, desde: fc.abonoDesde.value || null,
    cotizacion: fc.abonoMoneda.value === 'USD' ? cot : null,
    controlarDesde: `${sp.querySelector('[data-f=anio]').value}-${sp.querySelector('[data-f=mes]').value}`,
    noFacturables: previo?.noFacturables || {},
  };
}
$('btn-cli-borrar').addEventListener('click', async () => {
  const c = clienteEditando;
  const n = estado.facturas.filter((f) => f.clienteId === c.id).length;
  if (!confirm(`¿Borrar el cliente "${c.nombre}"?${n ? ` Sus ${n} facturas quedan sin cliente.` : ''} Las cotizaciones guardadas conservan sus datos.`)) return;
  try {
    await datos.borrarDe('clientes', c.id);
    estado.clientes = estado.clientes.filter((x) => x.id !== c.id);
    $('dlg-cliente').close();
    dibujarTodo();
  } catch { aviso('No se pudo borrar.'); }
});

// ---------------------------------------------------------------- aviso
let temporizadorAviso;
function aviso(texto) {
  const el = $('aviso');
  el.textContent = texto;
  el.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------------------------------------------------------------- exportar
/** Lo que exportar.js necesita saber de cada factura y no está en el documento. */
const ayudaExportar = {
  cliente: (f) => clientePorId(f.clienteId),
  grupo: (f) => grupoDe(f),
  vencimiento: (f) => vencimientoDe(f),
  nc: (f) => (esNC(f) ? asociadasDe(f).map((a) => 'corresponde a ' + a.texto).join(' · ') : [f.anulada?.notaCredito, ...(f.creditos || []).map((x) => `${x.notaCredito} (− ${x.importe})`)].filter(Boolean).join(' · ')),
  estado: (f) => (esNC(f) ? 'NOTA DE CRÉDITO' : f.anulada ? 'ANULADA' : f.cobrada ? 'COBRADA' : colorVencimiento(f) === 'rojo' ? 'VENCIDA' : 'PENDIENTE'),
  retencion: (f) => textoRetencion(f),
  diasCobro: (f) => (f.cobrada && !f.anulada ? diasEntre(f.fecha, f.cobrada.fecha) : null),
};
async function exportar(fn, ...args) {
  try { await fn(...args, ayudaExportar); } catch (e) { console.error(e); aviso('No se pudo exportar: ' + (e?.message || e)); }
}
$('btn-excel').addEventListener('click', () => exportar(excelLista, facturasFiltradas()));
$('btn-csv').addEventListener('click', () => exportar(csvLista, facturasFiltradas()));
$('btn-respaldo').addEventListener('click', async () => {
  document.querySelector('.menu').open = false;
  let cotizaciones = [];
  try { cotizaciones = await datos.cargarColeccion('cotizaciones'); } catch (e) { console.error(e); }
  exportar(excelTodo, { facturas: estado.facturas, clientes: estado.clientes, cotizaciones, retenciones: estado.retenciones });
});
