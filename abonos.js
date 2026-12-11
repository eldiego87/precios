// Pestaña "Abonos" de Facturas: qué abonos mensuales falta facturar.
// Pedido de Diego (11/12/2026): del 1 al 10 de cada mes se avisa (amarillo) lo que falta facturar del mes anterior;
// desde el 11 lo que sigue sin facturar queda en rojo, salvo que se marque "Mes no facturable" (la clínica no trabajó).
// Cada cliente tiene "controlar desde": los meses anteriores no se controlan (Nefro Argentina viene atrasado hasta 2027).
//
// Datos en el cliente: abono = { activo, moneda: 'ARS'|'USD', monto, desde: 'AAAA-MM-DD', cotizacion,
//                                controlarDesde: 'AAAA-MM', noFacturables: { 'AAAA-MM': motivo } }
import { pesos } from './calculo.js';
import { limpiarGrupo } from './clientes.js';
import { neto, esNC } from './analisis.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dos = (n) => String(n).padStart(2, '0');
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const fmtMes = (p) => { if (!p) return ''; const [a, m] = p.split('-'); return `${MESES[Number(m) - 1]} ${a}`; };
const fmtMesCorto = (p) => { const [a, m] = p.split('-'); return `${MESES[Number(m) - 1].slice(0, 3)} ${a.slice(2)}`; };
const fmtFecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
export const sumarMeses = (p, n) => { const [a, m] = p.split('-').map(Number); const d = new Date(a, m - 1 + n, 1); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}`; };
const mesActual = (hoy = new Date()) => `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}`;
/** Mes que se controla ahora: el anterior al actual. */
export const mesAControlar = (hoy = new Date()) => sumarMeses(mesActual(hoy), -1);
export const DIA_LIMITE = 10; // hasta el 10 inclusive: amarillo; desde el 11: rojo

const ESTADOS = {
  facturado: { texto: 'Facturado', clase: 'bien', icono: '✓' },
  porFacturar: { texto: 'Por facturar', clase: 'atencion', icono: '◔' },
  sinFacturar: { texto: 'Sin facturar', clase: 'critico', icono: '!' },
  noFacturable: { texto: 'No facturable', clase: 'neutro', icono: '–' },
  noSeControla: { texto: 'No se controla', clase: 'neutro', icono: '·' },
};

/** Facturas de abono (no anuladas, no NC) de un cliente para un mes. */
function abonosDelMes(facturas, clienteId, periodo) {
  return facturas.filter((f) => f.clienteId === clienteId && f.categoria === 'ABONO' && f.periodo === periodo && !esNC(f) && neto(f) > 0);
}

/**
 * Estado de cada mes controlado de un cliente con abono, desde "controlar desde" hasta el mes anterior al actual.
 * Devuelve { meses: [{ periodo, estado, facturas, motivo }], actual: (el del mes anterior), faltan: [...sin facturar] }.
 */
export function revisarCliente(c, facturas, hoy = new Date()) {
  const ab = c.abono || {};
  const hasta = mesAControlar(hoy);
  const desde = ab.controlarDesde || hasta;
  const meses = [];
  for (let p = desde; p <= hasta; p = sumarMeses(p, 1)) {
    const fs = abonosDelMes(facturas, c.id, p);
    const motivo = ab.noFacturables?.[p];
    let estado;
    if (fs.length) estado = 'facturado';
    else if (motivo != null) estado = 'noFacturable';
    else if (p === hasta && hoy.getDate() <= DIA_LIMITE) estado = 'porFacturar';
    else estado = 'sinFacturar';
    meses.push({ periodo: p, estado, facturas: fs, motivo });
  }
  const actual = meses.find((m) => m.periodo === hasta) || { periodo: hasta, estado: 'noSeControla', facturas: abonosDelMes(facturas, c.id, hasta) };
  return { meses, actual, faltan: meses.filter((m) => m.estado === 'sinFacturar' || m.estado === 'porFacturar'), desde };
}

/** Para la pestaña: { rojos, amarillos } (rojo = sin facturar después del 10, o meses viejos). */
export function contarAlertas(clientes, facturas, hoy = new Date()) {
  let rojos = 0, amarillos = 0;
  clientes.filter((c) => c.abono?.activo).forEach((c) => {
    revisarCliente(c, facturas, hoy).faltan.forEach((m) => { if (m.estado === 'sinFacturar') rojos++; else amarillos++; });
  });
  return { rojos, amarillos };
}

/** Último abono facturado del cliente (por período). */
export function ultimoAbono(c, facturas) {
  return facturas.filter((f) => f.clienteId === c.id && f.categoria === 'ABONO' && f.periodo && !esNC(f) && neto(f) > 0)
    .sort((a, b) => b.periodo.localeCompare(a.periodo) || (b.fecha || '').localeCompare(a.fecha || ''))[0] || null;
}

// ---------------------------------------------------------------- pestaña
let ctx = null; // { facturas, clientes, guardarCliente(c), abrirCliente(c), extraFila?(c) }

export function iniciarAbonos(contexto) {
  ctx = contexto;
  $('pes-abonos').addEventListener('click', alHacerClic);
  $('form-nofact').addEventListener('submit', guardarNoFacturable);
}

const chip = (estado, texto) => { const e = ESTADOS[estado]; return `<span class="estado-ab ${e.clase}"><b class="ic-estado" aria-hidden="true">${e.icono}</b>${esc(texto || e.texto)}</span>`; };

export function dibujarAbonos() {
  if (!ctx) return;
  const hoy = new Date();
  const mes = mesAControlar(hoy);
  const conAbono = ctx.clientes.filter((c) => c.abono?.activo);
  const revisados = conAbono.map((c) => ({ c, r: revisarCliente(c, ctx.facturas, hoy) }));

  // Pestaña: número rojo o amarillo
  const { rojos, amarillos } = contarAlertas(ctx.clientes, ctx.facturas, hoy);
  const cuenta = $('cuenta-abonos');
  cuenta.textContent = rojos || amarillos || '';
  cuenta.className = 'cuenta ' + (rojos ? 'cuenta-roja' : amarillos ? 'cuenta-amarilla' : '');

  // Resumen del mes que se controla
  const n = (e) => revisados.filter(({ r }) => r.actual.estado === e).length;
  const viejos = revisados.reduce((s, { r }) => s + r.faltan.filter((m) => m.periodo !== mes).length, 0);
  const enPlazo = hoy.getDate() <= DIA_LIMITE;
  $('ab-titulo').textContent = `Abonos de ${fmtMes(mes)}`;
  $('ab-explica').textContent = enPlazo
    ? `Hasta el ${DIA_LIMITE} de ${MESES[hoy.getMonth()].toLowerCase()}: lo que falta facturar se ve en amarillo. Desde el ${DIA_LIMITE + 1}, lo que siga sin facturar queda en rojo.`
    : `Ya pasó el ${DIA_LIMITE}: lo que falta facturar de ${fmtMes(mes)} queda en rojo. Si un mes no corresponde (la clínica no trabajó), marcalo como «no facturable».`;
  $('ab-tarjetas').innerHTML = !conAbono.length ? '' : [
    ['facturado', n('facturado'), 'facturados'],
    [enPlazo ? 'porFacturar' : 'sinFacturar', n(enPlazo ? 'porFacturar' : 'sinFacturar'), enPlazo ? 'por facturar' : 'sin facturar'],
    ['noFacturable', n('noFacturable'), 'no facturables'],
    ['sinFacturar', viejos, viejos === 1 ? 'mes anterior sin facturar' : 'meses anteriores sin facturar'],
    ['noSeControla', n('noSeControla'), 'todavía no se controlan'],
  ].map(([e, cant, texto]) => `<div class="tarjeta-ab ${ESTADOS[e].clase}"><b class="ic-estado" aria-hidden="true">${ESTADOS[e].icono}</b><strong>${cant}</strong><span>${esc(texto)}</span></div>`).join('');

  // Tabla por grupo
  const grupos = new Map();
  revisados.forEach((x) => { const g = limpiarGrupo(x.c.grupo); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(x); });
  const orden = [...grupos.keys()].sort((a, b) => (!a) - (!b) || a.localeCompare(b, 'es'));
  const anios = [-1, 0, 1, 2].map((d) => String(hoy.getFullYear() + d));
  const selMes = (p, attr) => { const [a, m] = (p || mes).split('-'); return `<span class="periodo-fila" ${attr}><select data-f="mes" aria-label="Mes">${MESES.map((x, i) => `<option value="${dos(i + 1)}" ${dos(i + 1) === m ? 'selected' : ''}>${x}</option>`).join('')}</select><select data-f="anio" aria-label="Año">${[...new Set([...anios, a])].sort().map((x) => `<option ${x === a ? 'selected' : ''}>${x}</option>`).join('')}</select></span>`; };
  $('ab-grupos').innerHTML = !conAbono.length
    ? '<p class="cot-vacia">Todavía no marcaste clientes con abono. Abajo están los que tienen facturas de ABONO, o marcalo en la ficha del cliente (pestaña Clientes).</p>'
    : orden.map((g) => {
      const filas = grupos.get(g).sort((a, b) => a.c.nombre.localeCompare(b.c.nombre, 'es'));
      return `<section class="grupo-f" data-grupo="${esc(g)}">
        <h3>${g ? esc(g) : '<span class="nota">Sin grupo</span>'} <small>${filas.length} ${filas.length === 1 ? 'abono' : 'abonos'}</small>
          <span class="espacio"></span>
          <span class="grupo-controlar">Controlar todo el grupo desde ${selMes(filas[0].r.desde, 'data-grupo-desde')} <button type="button" class="btn chico" data-aplicar-grupo>Aplicar</button></span></h3>
        <table class="tabla-f tabla-ab"><thead><tr><th>Cliente</th><th>Precio del abono</th><th>Último facturado</th><th>${esc(fmtMes(mes))}</th><th>Meses anteriores</th><th>Se controla desde</th></tr></thead>
        <tbody>${filas.map(({ c, r }) => filaCliente(c, r, mes)).join('')}</tbody></table>
      </section>`;
    }).join('');

  // Sugerencias: clientes con facturas ABONO sin marcar
  const sugeridos = ctx.clientes.filter((c) => !c.abono?.activo && ultimoAbono(c, ctx.facturas)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  $('ab-sugeridos').hidden = !sugeridos.length;
  $('ab-sugeridos').innerHTML = `<h3>Tienen facturas de ABONO pero no están marcados con abono <small>${sugeridos.length}</small>
      <span class="espacio"></span><button type="button" class="btn chico" data-marcar-todos>Marcar todos</button></h3>
    <table class="tabla-f"><tbody>${sugeridos.map((c) => { const u = ultimoAbono(c, ctx.facturas); return `<tr data-cli="${esc(c.id)}">
      <td><strong>${esc(c.nombre)}</strong><small>${esc(limpiarGrupo(c.grupo))}</small></td>
      <td>último: ${esc(fmtMes(u.periodo))} · ${esc(pesos(neto(u)))}</td>
      <td class="num"><button type="button" class="btn chico" data-marcar>Marcar con abono</button></td></tr>`; }).join('')}</tbody></table>`;
}

function filaCliente(c, r, mes) {
  const ab = c.abono;
  const u = ultimoAbono(c, ctx.facturas);
  const precio = ab.monto ? `${ab.moneda === 'USD' ? 'U$S ' + esc(String(ab.monto).replace('.', ',')) : esc(pesos(ab.monto))}${ab.desde ? `<small>desde ${esc(fmtFecha(ab.desde))}</small>` : '<small class="alerta-txt">falta «desde»</small>'}` : '<small class="alerta-txt">sin precio</small>';
  const act = r.actual;
  const celdaMes = act.estado === 'facturado' ? chip('facturado', `Facturado ${act.facturas.map((f) => 'Nº ' + f.numero).join(', ')}`)
    : act.estado === 'noFacturable' ? `${chip('noFacturable')}<small>${esc(act.motivo || '')} <button type="button" class="enlace" data-deshacer="${act.periodo}">deshacer</button></small>`
      : act.estado === 'noSeControla' ? chip('noSeControla')
        : `${chip(act.estado)} <button type="button" class="enlace" data-no-fact="${act.periodo}">no facturable</button>`;
  const anteriores = r.meses.filter((m) => m.periodo !== mes && m.estado !== 'facturado');
  const celdaAnt = !anteriores.length ? (r.meses.length > 1 ? '<span class="nota">al día</span>' : '')
    : anteriores.map((m) => m.estado === 'noFacturable'
      ? `<span class="mes-ab neutro" title="${esc(m.motivo || '')}">${esc(fmtMesCorto(m.periodo))} · no facturable <button type="button" class="enlace" data-deshacer="${m.periodo}">deshacer</button></span>`
      : `<span class="mes-ab critico"><b class="ic-estado" aria-hidden="true">!</b>${esc(fmtMesCorto(m.periodo))} <button type="button" class="enlace" data-no-fact="${m.periodo}">no facturable</button></span>`).join(' ');
  return `<tr data-cli="${esc(c.id)}">
    <td><button type="button" class="enlace fuerte" data-editar>${esc(c.nombre)}</button><small>${esc(c.razonSocial || '')}</small></td>
    <td>${precio}</td>
    <td>${u ? `${esc(fmtMes(u.periodo))}<small>${esc(pesos(neto(u)))}</small>` : '<span class="nota">—</span>'}</td>
    <td>${celdaMes}</td>
    <td class="celda-meses">${celdaAnt}</td>
    <td>${esc(fmtMes(r.desde))}</td>
  </tr>`;
}

// ---------------------------------------------------------------- acciones
let noFact = null; // { cliente, periodo }
async function alHacerClic(e) {
  const tr = e.target.closest('tr[data-cli]');
  const c = tr && ctx.clientes.find((x) => x.id === tr.dataset.cli);
  if (e.target.closest('[data-editar]') && c) { ctx.abrirCliente(c); return; }
  if (e.target.closest('[data-no-fact]') && c) {
    noFact = { cliente: c, periodo: e.target.closest('[data-no-fact]').dataset.noFact };
    $('form-nofact').reset();
    $('nofact-titulo').textContent = `${c.nombre} · ${fmtMes(noFact.periodo)}`;
    $('dlg-nofact').showModal();
    $('form-nofact').motivo.focus();
    return;
  }
  if (e.target.closest('[data-deshacer]') && c) {
    const p = e.target.closest('[data-deshacer]').dataset.deshacer;
    const { [p]: _, ...resto } = c.abono.noFacturables || {};
    await ctx.guardarCliente({ ...c, abono: { ...c.abono, noFacturables: resto } }, `${fmtMes(p)} vuelve a controlarse.`);
    return;
  }
  if (e.target.closest('[data-marcar]') && c) { await ctx.guardarCliente(conAbonoNuevo(c), `${c.nombre} marcado con abono.`); return; }
  if (e.target.closest('[data-marcar-todos]')) {
    const sug = ctx.clientes.filter((x) => !x.abono?.activo && ultimoAbono(x, ctx.facturas));
    if (!confirm(`¿Marcar con abono a los ${sug.length} clientes? Se controlan desde ${fmtMes(mesAControlar())}; el precio se toma de su última factura de abono (en pesos). Después lo corregís en cada ficha.`)) return;
    for (const x of sug) await ctx.guardarCliente(conAbonoNuevo(x), null);
    ctx.aviso(`${sug.length} clientes marcados con abono.`);
    return;
  }
  if (e.target.closest('[data-aplicar-grupo]')) {
    const sec = e.target.closest('[data-grupo]');
    const span = sec.querySelector('[data-grupo-desde]');
    const p = `${span.querySelector('[data-f=anio]').value}-${span.querySelector('[data-f=mes]').value}`;
    const g = sec.dataset.grupo;
    const del = ctx.clientes.filter((x) => x.abono?.activo && limpiarGrupo(x.grupo) === g);
    if (!confirm(`¿Controlar los ${del.length} abonos de ${g || 'sin grupo'} desde ${fmtMes(p)}? Los meses anteriores no se avisan.`)) return;
    for (const x of del) await ctx.guardarCliente({ ...x, abono: { ...x.abono, controlarDesde: p } }, null);
    ctx.aviso(`${g || 'Sin grupo'}: se controla desde ${fmtMes(p)}.`);
  }
}
/** Cliente marcado con abono: precio de su última factura de abono, se controla desde el mes anterior. */
function conAbonoNuevo(c) {
  const u = ultimoAbono(c, ctx.facturas);
  return { ...c, abono: { activo: true, moneda: 'ARS', monto: u ? Math.round(neto(u) * 100) / 100 : null, desde: null, cotizacion: null, controlarDesde: mesAControlar(), noFacturables: {} } };
}
async function guardarNoFacturable(e) {
  e.preventDefault();
  const { cliente: c, periodo } = noFact;
  const motivo = $('form-nofact').motivo.value.trim() || 'No facturable';
  $('dlg-nofact').close();
  await ctx.guardarCliente({ ...c, abono: { ...c.abono, noFacturables: { ...(c.abono.noFacturables || {}), [periodo]: motivo } } }, `${c.nombre}: ${fmtMes(periodo)} marcado como no facturable.`);
}
