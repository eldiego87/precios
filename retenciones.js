// Pestaña "Retenciones" de Facturas (pedido de Diego 11/12/2026). Las retenciones llegan como capturas de pantalla,
// así que se cargan a mano: cliente, Nº de documento (certificado), fecha, hasta 8 facturas (con el importe de cada
// una si el certificado lo dice) y el total (la suma, o escrito a mano).
//   usuarios/{uid}/retenciones/{id} = { clienteId, documento, fecha, impuesto, facturas: [{ numero: 'PPPPP-NNNNNNNN',
//                                       importe|null }], total, totalManual, cargada }
// Cada factura del listado muestra la retención que le aplicaron (se busca por número, así funciona aunque la
// factura se cargue después que la retención).
import { normalizar, pesos } from './calculo.js';
import { numeroAr } from './leer-factura.js';
import { esNC } from './analisis.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dos = (n) => String(n).padStart(2, '0');
const fmtFecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const MAX_FACTURAS = 8;
/** Número para mostrar en un campo: 1234.5 → "1234,50" (numeroAr lo vuelve a leer igual). */
const aCampo = (n) => (n == null || n === '' ? '' : r2(n).toFixed(2).replace('.', ','));

export const nroFactura = (f) => `${String(f.puntoVenta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}`;

let ctx = null; // { facturas, clientes, retenciones, disponible, guardar, borrar, clientePorId, abrirFactura, aviso }

export function iniciarRetenciones(contexto) {
  ctx = contexto;
}

// ---------------------------------------------------------------- consultas
/** Facturas (no NC) que coinciden con un número 'PPPPP-NNNNNNNN'. */
const facturasConNumero = (numero) => ctx.facturas.filter((f) => !esNC(f) && nroFactura(f) === numero);

/** Retenciones que nombran esta factura: [{ ret, importe (de esta factura o null), cuantas (facturas de la retención) }]. */
export function retencionesDe(f) {
  if (!ctx || esNC(f)) return [];
  const n = nroFactura(f);
  return ctx.retenciones.flatMap((r) => (r.facturas || []).filter((x) => x.numero === n)
    .map((x) => ({ ret: r, importe: x.importe ?? null, cuantas: r.facturas.length })));
}

/** Texto corto de la retención de una factura (para la lista y el Excel). */
export function textoRetencion(f) {
  return retencionesDe(f).map(({ ret, importe, cuantas }) => (importe != null ? `− ${pesos(importe)}`
    : cuantas === 1 ? `− ${pesos(ret.total)}` : `${pesos(ret.total)} entre ${cuantas} facturas`) + ` (doc. ${ret.documento})`).join(' · ');
}

/** Punto de venta más usado (para completar "230" → "00003-00000230"). */
function puntoVentaHabitual(clienteId) {
  const cuenta = {};
  const fs = ctx.facturas.filter((f) => !esNC(f) && (!clienteId || f.clienteId === clienteId));
  (fs.length ? fs : ctx.facturas).forEach((f) => { cuenta[f.puntoVenta] = (cuenta[f.puntoVenta] || 0) + 1; });
  return Number(Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0]?.[0]) || 1;
}

/** "230", "3-230", "00003-00000230", "Factura C 00003-00000230" → '00003-00000230' (o null). */
function leerNumero(texto, clienteId) {
  const partes = String(texto || '').replace(/^[^\d]*/, '').trim().split(/[-\s/]+/).filter(Boolean);
  if (!partes.length || partes.length > 2 || !partes.every((p) => /^\d+$/.test(p))) return null;
  let pv;
  let n;
  if (partes.length === 2) [pv, n] = partes.map(Number);
  else {
    n = Number(partes[0]);
    // Solo el número: si hay una factura cargada con ese número (del cliente, mejor), se toma su punto de venta.
    const candidatas = ctx.facturas.filter((f) => !esNC(f) && Number(f.numero) === n);
    const delCliente = candidatas.filter((f) => f.clienteId === clienteId);
    pv = (delCliente[0] || candidatas[0])?.puntoVenta || puntoVentaHabitual(clienteId);
  }
  if (!n || String(pv).length > 5 || String(n).length > 8) return null;
  return `${String(pv).padStart(5, '0')}-${String(n).padStart(8, '0')}`;
}

// ---------------------------------------------------------------- pestaña
export function dibujarRetenciones() {
  if (!ctx) return;
  const cont = $('ret-lista');
  $('ret-falta-reglas').hidden = ctx.disponible;
  $('btn-ret-nueva').disabled = !ctx.disponible;
  // Filtro de clientes: solo los que tienen retenciones (+ el elegido).
  const sel = $('ret-f-cliente');
  const elegido = sel.value;
  const conRet = [...new Set(ctx.retenciones.map((r) => r.clienteId))].map(ctx.clientePorId).filter(Boolean)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  sel.innerHTML = '<option value="">Todos los clientes</option>' + conRet.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join('');
  sel.value = conRet.some((c) => c.id === elegido) ? elegido : '';

  const palabras = normalizar($('ret-f-buscar').value).split(' ').filter(Boolean);
  const desde = $('ret-f-desde').value;
  const hasta = $('ret-f-hasta').value;
  const lista = ctx.retenciones.filter((r) => {
    if (sel.value && r.clienteId !== sel.value) return false;
    if (desde && r.fecha < desde) return false;
    if (hasta && r.fecha > hasta) return false;
    if (!palabras.length) return true;
    const c = ctx.clientePorId(r.clienteId);
    const t = normalizar([c?.nombre, c?.razonSocial, c?.cuit, r.documento, r.impuesto, ...(r.facturas || []).map((x) => `${x.numero} ${Number(x.numero.split('-')[1])}`)].join(' '));
    return palabras.every((w) => t.includes(w));
  }).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.cargada || '').localeCompare(a.cargada || ''));

  const total = lista.reduce((s, r) => s + (r.total || 0), 0);
  $('ret-resumen').textContent = ctx.retenciones.length
    ? `${lista.length} de ${ctx.retenciones.length} ${ctx.retenciones.length === 1 ? 'retención' : 'retenciones'} · total retenido ${pesos(total)}`
    : '';
  if (!ctx.retenciones.length) {
    cont.innerHTML = ctx.disponible ? '<p class="cot-vacia">Todavía no cargaste retenciones. Tocá «+ Cargar retención».</p>' : '';
    return;
  }
  if (!lista.length) { cont.innerHTML = '<p class="cot-vacia">Ninguna retención coincide.</p>'; return; }

  // Agrupadas por mes (de la fecha de la retención), con subtotal.
  const meses = new Map();
  lista.forEach((r) => { const m = (r.fecha || '').slice(0, 7); if (!meses.has(m)) meses.set(m, []); meses.get(m).push(r); });
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  cont.innerHTML = [...meses].map(([m, rs]) => {
    const [a, mm] = m.split('-');
    return `<section class="grupo-f">
      <h3>${m ? `${MESES[Number(mm) - 1]} ${a}` : 'Sin fecha'} <small>${rs.length} ${rs.length === 1 ? 'retención' : 'retenciones'} · ${esc(pesos(rs.reduce((s, r) => s + (r.total || 0), 0)))}</small></h3>
      <table class="tabla-f tabla-ret"><thead><tr><th>Fecha</th><th>Cliente</th><th>Nº de documento</th><th>Impuesto</th><th>Facturas</th><th class="num">Total</th></tr></thead>
      <tbody>${rs.map(filaRetencion).join('')}</tbody></table>
    </section>`;
  }).join('');
}

function filaRetencion(r) {
  const c = ctx.clientePorId(r.clienteId);
  const facts = (r.facturas || []).map((x) => {
    const f = facturasConNumero(x.numero)[0];
    const texto = `Nº ${Number(x.numero.split('-')[1])}`;
    const imp = x.importe != null ? esc(pesos(x.importe)) : '';
    return f
      ? `<span class="ret-fac"><button type="button" class="enlace" data-ret-factura="${esc(f.id)}" title="Ver la factura ${esc(x.numero)}">${esc(texto)}</button><small>${imp || '&nbsp;'}</small></span>`
      : `<span class="ret-fac" title="La factura ${esc(x.numero)} no está cargada"><span class="ret-nro">${esc(texto)}</span><small><span class="alerta-txt">no cargada</span>${imp ? ' · ' + imp : ''}</small></span>`;
  }).join('');
  return `<tr class="clic" data-ret="${esc(r.id)}">
    <td>${esc(fmtFecha(r.fecha))}</td>
    <td>${c ? `<strong>${esc(c.nombre)}</strong><small>${esc(c.razonSocial || '')}</small>` : '<span class="alerta-txt">sin cliente</span>'}</td>
    <td>${esc(r.documento)}</td>
    <td>${esc(r.impuesto || '')}</td>
    <td class="celda-ret-fac">${facts || '<small class="nota">—</small>'}</td>
    <td class="num"><span class="importe">${esc(pesos(r.total))}</span>${r.totalManual ? '<small>escrito a mano</small>' : ''}</td>
  </tr>`;
}

// ---------------------------------------------------------------- diálogo de carga
const fr = () => $('form-ret');
let editando = null; // retención abierta (null = nueva)
let totalManual = false;

/** Abre el diálogo. `r` = retención a editar; `sugerida` = { clienteId, numeros: [...] } para una nueva. */
export function abrirRetencion(r = null, sugerida = null) {
  if (!ctx.disponible) { ctx.aviso('Primero hay que publicar las reglas nuevas de Firebase (ver la pestaña Retenciones).'); return; }
  editando = r;
  const d = r || { clienteId: sugerida?.clienteId || '', fecha: hoyISO(), facturas: (sugerida?.numeros || []).map((numero) => ({ numero, importe: null })) };
  const f = fr();
  f.reset();
  $('ret-titulo').textContent = r ? `Retención ${r.documento}` : 'Cargar retención';
  const clientes = [...ctx.clientes].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  f.cliente.innerHTML = '<option value="">— elegí el cliente —</option>' + clientes.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}${c.razonSocial ? ' · ' + esc(c.razonSocial) : ''}</option>`).join('');
  f.cliente.value = d.clienteId || '';
  f.documento.value = d.documento || '';
  f.fecha.value = d.fecha || hoyISO();
  f.impuesto.value = d.impuesto || '';
  $('ret-filas').innerHTML = Array.from({ length: MAX_FACTURAS }, (_, i) => {
    const x = d.facturas?.[i];
    return `<div class="ret-fila">
      <span class="nro-fila">${i + 1}</span>
      <input data-ret-num="${i}" list="ret-lista-facturas" autocomplete="off" inputmode="numeric" placeholder="${i === 0 ? 'Nº de factura (ej. 230)' : ''}" value="${esc(x ? String(Number(x.numero.split('-')[1])) : '')}" aria-label="Factura ${i + 1}">
      <input data-ret-imp="${i}" inputmode="decimal" autocomplete="off" placeholder="${i === 0 ? 'si lo dice' : ''}" value="${esc(aCampo(x?.importe))}" aria-label="Retención de la factura ${i + 1}">
      <small data-ret-info="${i}" class="ret-info"></small>
    </div>`;
  }).join('');
  totalManual = !!d.totalManual;
  f.total.value = aCampo(d.total);
  opcionesFacturas();
  actualizarFormulario();
  $('btn-ret-borrar').hidden = !r;
  $('ret-error').hidden = true;
  $('dlg-ret').showModal();
  (r ? f.documento : d.clienteId ? f.documento : f.cliente).focus();
}

/** Sugerencias del campo factura: las del cliente elegido (o todas), más nuevas primero. */
function opcionesFacturas() {
  const cli = fr().cliente.value;
  const fs = ctx.facturas.filter((f) => !esNC(f) && !f.anulada && (!cli || f.clienteId === cli))
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.numero - a.numero).slice(0, 200);
  $('ret-lista-facturas').innerHTML = fs.map((f) => `<option value="${esc(String(f.numero))}">${esc(`${f.tipoNombre || 'Factura'} ${nroFactura(f)} · ${fmtFecha(f.fecha)} · ${pesos(f.total)}`)}</option>`).join('');
}

/** Lee las 8 filas: [{ i, numero, importe, error }] (solo las que tienen algo escrito). */
function leerFilas() {
  const f = fr();
  const filas = [];
  for (let i = 0; i < MAX_FACTURAS; i++) {
    const tNum = f.querySelector(`[data-ret-num="${i}"]`).value.trim();
    const tImp = f.querySelector(`[data-ret-imp="${i}"]`).value.trim();
    if (!tNum && !tImp) continue;
    const numero = tNum ? leerNumero(tNum, f.cliente.value) : null;
    const importe = tImp ? numeroAr(tImp) : null;
    let error = null;
    if (!tNum) error = 'falta el número de factura';
    else if (!numero) error = 'número no válido';
    else if (tImp && !(importe > 0)) error = 'importe no válido';
    filas.push({ i, numero, importe: tImp ? importe : null, error });
  }
  return filas;
}

/** Info de cada fila (qué factura es), suma y total automático. */
function actualizarFormulario() {
  const f = fr();
  const cli = f.cliente.value;
  const filas = leerFilas();
  for (let i = 0; i < MAX_FACTURAS; i++) f.querySelector(`[data-ret-info="${i}"]`).innerHTML = '';
  const vistos = new Set();
  filas.forEach((x) => {
    const info = f.querySelector(`[data-ret-info="${x.i}"]`);
    if (x.error) { info.innerHTML = `<span class="alerta-txt">${esc(x.error)}</span>`; return; }
    if (vistos.has(x.numero)) { info.innerHTML = '<span class="alerta-txt">repetida</span>'; return; }
    vistos.add(x.numero);
    const fac = facturasConNumero(x.numero)[0];
    if (!fac) { info.innerHTML = `${esc(x.numero)} · <span class="alerta-txt">no está cargada</span>`; return; }
    const otro = cli && fac.clienteId && fac.clienteId !== cli ? ctx.clientePorId(fac.clienteId) : null;
    info.innerHTML = `${esc(fmtFecha(fac.fecha))} · ${esc(pesos(fac.total))}${fac.anulada ? ' · <span class="alerta-txt">anulada</span>' : ''}${otro ? ` · <span class="alerta-txt">es de ${esc(otro.nombre)}</span>` : ''}`;
  });
  const conImporte = filas.filter((x) => x.importe > 0);
  const suma = r2(conImporte.reduce((s, x) => s + x.importe, 0));
  if (!totalManual) f.total.value = conImporte.length ? aCampo(suma) : '';
  const total = numeroAr(f.total.value);
  const nota = $('ret-suma');
  if (!conImporte.length) nota.innerHTML = 'Sin importes por factura: escribí el total a mano.';
  else if (totalManual && Math.abs(total - suma) > 0.009) nota.innerHTML = `<span class="alerta-txt">No coincide con la suma de las facturas: ${esc(pesos(suma))}.</span> <button type="button" class="enlace" id="btn-ret-usar-suma">usar la suma</button>`;
  else nota.textContent = `Suma de las facturas: ${pesos(suma)}`;
}

function errorRet(m) { $('ret-error').textContent = m; $('ret-error').hidden = !m; }

export function iniciarDialogoRetencion() {
  const f = fr();
  f.addEventListener('input', (e) => {
    if (e.target === f.total) totalManual = !!f.total.value.trim();
    if (e.target === f.cliente) opcionesFacturas();
    actualizarFormulario();
  });
  f.addEventListener('change', (e) => { if (e.target === f.cliente) { opcionesFacturas(); actualizarFormulario(); } });
  f.addEventListener('click', (e) => {
    if (e.target.id === 'btn-ret-usar-suma') { totalManual = false; actualizarFormulario(); }
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const clienteId = f.cliente.value;
    const documento = f.documento.value.trim();
    const filas = leerFilas();
    if (!clienteId) return errorRet('Elegí el cliente.');
    if (!documento) return errorRet('Escribí el Nº de documento (el del certificado de retención).');
    if (!f.fecha.value) return errorRet('Poné la fecha.');
    const mal = filas.find((x) => x.error);
    if (mal) return errorRet(`Factura ${mal.i + 1}: ${mal.error}.`);
    const numeros = filas.map((x) => x.numero);
    if (new Set(numeros).size !== numeros.length) return errorRet('Hay una factura repetida.');
    const total = numeroAr(f.total.value);
    if (!(total > 0)) return errorRet('Escribí el monto total de la retención.');
    const repetida = ctx.retenciones.find((r) => r !== editando && r.clienteId === clienteId && normalizar(r.documento) === normalizar(documento));
    if (repetida && !confirm(`Ya hay una retención de este cliente con el documento ${repetida.documento} (${fmtFecha(repetida.fecha)}, ${pesos(repetida.total)}). ¿Guardarla igual?`)) return;
    const suma = r2(filas.reduce((s, x) => s + (x.importe || 0), 0));
    const nueva = {
      ...(editando || {}), clienteId, documento, fecha: f.fecha.value, impuesto: f.impuesto.value.trim(),
      facturas: filas.map((x) => ({ numero: x.numero, importe: x.importe })), total: r2(total),
      totalManual: !filas.some((x) => x.importe) || Math.abs(total - suma) > 0.009,
      cargada: editando?.cargada || new Date().toISOString(),
    };
    try {
      await ctx.guardar(nueva);
      $('dlg-ret').close();
      ctx.aviso(`Retención ${documento} guardada.`);
    } catch (err) { console.error(err); errorRet('No se pudo guardar. Revisá la conexión.'); }
  });
  $('btn-ret-borrar').addEventListener('click', async () => {
    const r = editando;
    if (!r || !confirm(`¿Borrar la retención ${r.documento} (${pesos(r.total)})?`)) return;
    try { await ctx.borrar(r); $('dlg-ret').close(); ctx.aviso('Retención borrada.'); } catch (err) { console.error(err); errorRet('No se pudo borrar.'); }
  });
  $('btn-ret-nueva').addEventListener('click', () => abrirRetencion(null, { clienteId: $('ret-f-cliente').value }));
  ['ret-f-buscar', 'ret-f-cliente', 'ret-f-desde', 'ret-f-hasta'].forEach((id) => $(id).addEventListener('input', dibujarRetenciones));
  $('ret-f-limpiar').addEventListener('click', () => {
    ['ret-f-buscar', 'ret-f-cliente', 'ret-f-desde', 'ret-f-hasta'].forEach((id) => { $(id).value = ''; });
    dibujarRetenciones();
  });
  $('ret-lista').addEventListener('click', (e) => {
    const bf = e.target.closest('[data-ret-factura]');
    if (bf) { ctx.abrirFactura(ctx.facturas.find((x) => x.id === bf.dataset.retFactura)); return; }
    const tr = e.target.closest('[data-ret]');
    if (tr) abrirRetencion(ctx.retenciones.find((r) => r.id === tr.dataset.ret));
  });
}
