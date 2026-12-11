// Pestaña "Análisis" de facturas.html: totales por concepto, por mes y por cliente/grupo, cobranzas,
// monotributo y puntaje de pago. No guarda nada salvo el tope de monotributo (en la configuración).
import { normalizar, pesos, leerNumero, paraCampo } from './calculo.js';
import { limpiarGrupo, gruposDe } from './clientes.js';

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dos = (n) => String(n).padStart(2, '0');
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const fmtMes = (k, corto = false) => { const [a, m] = k.split('-'); return `${(corto ? MESES_CORTO : MESES)[Number(m) - 1]} ${corto ? a.slice(2) : a}`; };
const fmtFecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const diaUTC = (iso) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };
const diasEntre = (desde, hasta) => Math.round((diaUTC(hasta) - diaUTC(desde)) / 86400000);
const pct = (parte, total) => (total ? `${(parte / total * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %` : '—');
/** $ compacto para ejes y barras: 1.234.567 → "$ 1,2 M"; 250.000 → "$ 250 mil". */
const compacto = (n) => (n >= 1e6 ? `$ ${(n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`
  : n >= 1e3 ? `$ ${Math.round(n / 1e3).toLocaleString('es-AR')} mil` : `$ ${Math.round(n)}`);

const PLAZO = 35;

// ---------------------------------------------------------------- conceptos (por ítem, no por factura)
export const CONCEPTOS = [
  { id: 'mant', nombre: 'Mantenimiento preventivo' },
  { id: 'trab', nombre: 'Trabajos especiales' },
  { id: 'rep', nombre: 'Repuestos e insumos' },
];
const PALABRAS_MANT = ['mantenimiento preventivo'];
/** Mantenimiento: el texto dice "mantenimiento preventivo". Si no: "otras unidades" = trabajo; "unidades" = repuesto/insumo. */
export function conceptoDeItem(item) {
  const d = normalizar(item.descripcion);
  if (PALABRAS_MANT.some((p) => d.includes(p))) return 'mant';
  return /otras/.test(normalizar(item.unidad)) ? 'trab' : 'rep';
}
/** { mant, trab, rep } de una factura (la suma da su total). */
export function porConcepto(f) {
  const r = { mant: 0, trab: 0, rep: 0 };
  (f.items || []).forEach((i) => { if (i.subtotal) r[conceptoDeItem(i)] += i.subtotal; });
  const suma = r.mant + r.trab + r.rep;
  if (Math.abs(suma - (f.total || 0)) > 0.01) r.trab += (f.total || 0) - suma; // por si no cierra, la diferencia va a trabajos
  // Notas de crédito parciales: los conceptos bajan en proporción.
  const n = neto(f);
  if (f.total && Math.abs(n - f.total) > 0.005) { const k = n / f.total; r.mant *= k; r.trab *= k; r.rep *= k; }
  return r;
}

/** Notas de crédito (A, B, C, M): no suman nunca; su efecto se aplica a la factura que nombran. */
export const esNC = (f) => [3, 8, 13, 53].includes(Number(f.tipo));
/** Lo que vale una factura en los totales: 0 si está anulada o es NC; el total menos las NC parciales si las tiene. */
export const neto = (f) => (f.anulada || esNC(f) ? 0 : (f.total || 0) - (f.creditos || []).reduce((s, c) => s + (c.importe || 0), 0));

// ---------------------------------------------------------------- estado de la pestaña
let ctx = null; // { facturas, clientes, config, guardarConfig, clientePorId, abrirFactura }
const sel = { periodo: 'ult12', desde: '', hasta: '', grupo: '', cliente: '', base: 'emision', agrupar: 'clinica' };

const PERIODOS = [
  ['este-mes', 'Este mes'], ['mes-pasado', 'Mes pasado'], ['ult3', 'Últimos 3 meses'], ['ult6', 'Últimos 6 meses'],
  ['ult12', 'Últimos 12 meses'], ['este-anio', 'Este año'], ['anio-pasado', 'Año pasado'], ['todo', 'Todo'], ['elegir', 'Elegir meses…'],
];
const mesClave = (d) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}`;
const sumarMeses = (k, n) => { const [a, m] = k.split('-').map(Number); return mesClave(new Date(a, m - 1 + n, 1)); };
const mesesEntre = (desde, hasta) => { const out = []; for (let k = desde; k <= hasta && out.length < 240; k = sumarMeses(k, 1)) out.push(k); return out; };

/** Mes en el que cuenta una factura: emisión, o (base "servicio") el período del abono. */
const mesDe = (f) => (sel.base === 'servicio' && f.categoria === 'ABONO' && f.periodo ? f.periodo : (f.fecha || '').slice(0, 7));

function rango() {
  const hoy = mesClave(new Date());
  const a = new Date().getFullYear();
  switch (sel.periodo) {
    case 'este-mes': return [hoy, hoy];
    case 'mes-pasado': return [sumarMeses(hoy, -1), sumarMeses(hoy, -1)];
    case 'ult3': return [sumarMeses(hoy, -2), hoy];
    case 'ult6': return [sumarMeses(hoy, -5), hoy];
    case 'ult12': return [sumarMeses(hoy, -11), hoy];
    case 'este-anio': return [`${a}-01`, `${a}-12` > hoy ? hoy : `${a}-12`];
    case 'anio-pasado': return [`${a - 1}-01`, `${a - 1}-12`];
    case 'elegir': return [sel.desde || hoy, sel.hasta || hoy].sort();
    default: { // todo
      const meses = ctx.facturas.map(mesDe).filter(Boolean).sort();
      return [meses[0] || hoy, meses[meses.length - 1] > hoy ? meses[meses.length - 1] : hoy];
    }
  }
}

const vigente = (f) => !f.anulada && !esNC(f);
const grupoDe = (f) => limpiarGrupo(ctx.clientePorId(f.clienteId)?.grupo);
/** Grupo y cliente elegidos arriba (no el período). */
function delAlcance(f) {
  if (sel.grupo && (sel.grupo === '-' ? grupoDe(f) : grupoDe(f) !== sel.grupo)) return false;
  if (sel.cliente && (sel.cliente === '-' ? f.clienteId : f.clienteId !== sel.cliente)) return false;
  return true;
}
/** Nombre y clave de la fila según "agrupar". */
function claveFila(f) {
  if (sel.agrupar === 'grupo') { const g = grupoDe(f); return g ? [g, g] : ['-', '(sin grupo)']; }
  if (sel.agrupar === 'razon') return [f.receptor?.doc || f.receptor?.razonSocial || '?', f.receptor?.razonSocial || 'Sin razón social'];
  const c = ctx.clientePorId(f.clienteId);
  return c ? [c.id, c.nombre] : ['-' + (f.receptor?.doc || ''), `Sin cliente · ${f.receptor?.razonSocial || ''}`];
}

// ---------------------------------------------------------------- dibujo
export function iniciarAnalisis(contexto) {
  ctx = contexto;
  $('an-periodo').innerHTML = PERIODOS.map(([v, t]) => `<option value="${v}" ${v === sel.periodo ? 'selected' : ''}>${t}</option>`).join('');
  const cambiar = () => {
    sel.periodo = $('an-periodo').value;
    sel.desde = $('an-desde').value; sel.hasta = $('an-hasta').value;
    sel.grupo = $('an-grupo').value; sel.cliente = $('an-cliente').value;
    dibujarAnalisis();
  };
  ['an-periodo', 'an-desde', 'an-hasta', 'an-grupo', 'an-cliente'].forEach((id) => $(id).addEventListener('change', cambiar));
  document.querySelectorAll('[data-an-base]').forEach((b) => b.addEventListener('click', () => { sel.base = b.dataset.anBase; dibujarAnalisis(); }));
  document.querySelectorAll('[data-an-agrupar]').forEach((b) => b.addEventListener('click', () => { sel.agrupar = b.dataset.anAgrupar; dibujarAnalisis(); }));
  $('an-tope-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const tope = leerNumero($('an-tope').value);
    const categoria = $('an-categoria').value.trim().toUpperCase();
    if (!(tope > 0)) { $('an-tope').focus(); return; }
    ctx.config.monotributo = { tope, categoria };
    try { await ctx.guardarConfig({ monotributo: ctx.config.monotributo }); } catch (err) { console.error(err); }
    dibujarAnalisis();
  });
  // Tooltip único para todas las barras
  const tip = $('an-tip');
  document.getElementById('pes-analisis').addEventListener('pointermove', (e) => {
    const m = e.target.closest('[data-tip]');
    if (!m) { tip.hidden = true; return; }
    const [valor, ...resto] = m.dataset.tip.split('|');
    tip.replaceChildren();
    const fuerte = document.createElement('strong'); fuerte.textContent = valor; tip.append(fuerte);
    resto.forEach((r) => { const s = document.createElement('span'); s.textContent = r; tip.append(s); });
    tip.hidden = false;
    const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
    tip.style.left = x + 'px'; tip.style.top = (e.clientY + 14) + 'px';
  });
  document.getElementById('pes-analisis').addEventListener('pointerleave', () => { tip.hidden = true; });
  $('an-quien').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-factura]');
    if (tr) ctx.abrirFactura(ctx.facturas.find((f) => f.id === tr.dataset.factura));
  });
}

export function dibujarAnalisis() {
  if (!ctx) return;
  // Selectores de grupo y cliente (el cliente se acota al grupo elegido)
  const grupos = gruposDe(ctx.clientes);
  $('an-grupo').innerHTML = '<option value="">Todos los grupos</option>' + grupos.map((g) => `<option ${g === sel.grupo ? 'selected' : ''}>${esc(g)}</option>`).join('')
    + `<option value="-" ${sel.grupo === '-' ? 'selected' : ''}>(sin grupo)</option>`;
  const clientes = ctx.clientes.filter((c) => !sel.grupo || (sel.grupo === '-' ? !limpiarGrupo(c.grupo) : limpiarGrupo(c.grupo) === sel.grupo))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  if (sel.cliente && sel.cliente !== '-' && !clientes.some((c) => c.id === sel.cliente)) sel.cliente = '';
  $('an-cliente').innerHTML = '<option value="">Todos los clientes</option>' + clientes.map((c) => `<option value="${esc(c.id)}" ${c.id === sel.cliente ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')
    + `<option value="-" ${sel.cliente === '-' ? 'selected' : ''}>(sin cliente)</option>`;
  $('an-meses').hidden = sel.periodo !== 'elegir';
  document.querySelectorAll('[data-an-base]').forEach((b) => b.classList.toggle('activa', b.dataset.anBase === sel.base));
  document.querySelectorAll('[data-an-agrupar]').forEach((b) => b.classList.toggle('activa', b.dataset.anAgrupar === sel.agrupar));

  const [desde, hasta] = rango();
  const meses = mesesEntre(desde, hasta);
  const enAlcance = ctx.facturas.filter((f) => vigente(f) && delAlcance(f));
  const delPeriodo = enAlcance.filter((f) => { const m = mesDe(f); return m >= desde && m <= hasta; });
  // Período anterior del mismo largo, para comparar
  const antDesde = sumarMeses(desde, -meses.length), antHasta = sumarMeses(desde, -1);
  const anterior = enAlcance.filter((f) => { const m = mesDe(f); return m >= antDesde && m <= antHasta; });

  $('an-titulo-periodo').textContent = desde === hasta ? fmtMes(desde) : `${fmtMes(desde)} a ${fmtMes(hasta)}`;
  dibujarTarjetas(delPeriodo, anterior, meses.length);
  dibujarMeses(delPeriodo, meses);
  dibujarFilas(delPeriodo);
  dibujarCobranzas(enAlcance);
  dibujarMonotributo();
  dibujarPuntajes(delPeriodo, enAlcance);
}

function sumar(lista) {
  const t = { total: 0, mant: 0, trab: 0, rep: 0, n: lista.length };
  lista.forEach((f) => { const c = porConcepto(f); t.mant += c.mant; t.trab += c.trab; t.rep += c.rep; t.total += neto(f); });
  return t;
}

function dibujarTarjetas(lista, anterior, nMeses) {
  const t = sumar(lista), a = sumar(anterior);
  let delta = '';
  if (a.total > 0) {
    const d = (t.total - a.total) / a.total * 100;
    const signo = d > 0 ? '▲ +' : d < 0 ? '▼ ' : '';
    delta = `<small class="delta ${d >= 0 ? 'sube' : 'baja'}">${signo}${d.toLocaleString('es-AR', { maximumFractionDigits: 1 })} % vs ${nMeses === 1 ? 'el mes anterior' : `los ${nMeses} meses anteriores`} (${esc(pesos(a.total))})</small>`;
  } else if (anterior.length === 0) delta = `<small class="delta">sin datos del período anterior</small>`;
  $('an-tarjetas').innerHTML = `
    <div class="tarjeta-an principal"><span>Total facturado</span><strong>${esc(pesos(t.total))}</strong><small>${t.n} ${t.n === 1 ? 'factura' : 'facturas'} (sin anuladas)</small>${delta}</div>
    ${CONCEPTOS.map((c, i) => `<div class="tarjeta-an"><span><i class="muestra s${i + 1}"></i>${c.nombre}</span><strong>${esc(pesos(t[c.id]))}</strong><small>${pct(t[c.id], t.total)} del total</small></div>`).join('')}`;
}

/** Barra apilada (horizontal o vertical) con los 3 conceptos. */
function segmentos(c, nombre, total) {
  return CONCEPTOS.map((k, i) => (c[k.id] > 0
    ? `<i class="seg s${i + 1}" style="flex-grow:${c[k.id]}" data-tip="${esc(pesos(c[k.id]))}|${esc(k.nombre)} · ${esc(pct(c[k.id], total))}|${esc(nombre)}"></i>` : '')).join('');
}

function dibujarMeses(lista, meses) {
  const porMes = new Map(meses.map((m) => [m, { mant: 0, trab: 0, rep: 0, total: 0, n: 0 }]));
  lista.forEach((f) => {
    const x = porMes.get(mesDe(f)); if (!x) return;
    const c = porConcepto(f); x.mant += c.mant; x.trab += c.trab; x.rep += c.rep; x.total += neto(f); x.n++;
  });
  const max = Math.max(...[...porMes.values()].map((x) => x.total), 1);
  const promedio = [...porMes.values()].reduce((s, x) => s + x.total, 0) / (meses.length || 1);
  const pocos = meses.length <= 12;
  $('an-meses-grafico').innerHTML = meses.length > 36
    ? '<p class="nota">Elegí un período de hasta 36 meses para ver el gráfico (la tabla está abajo).</p>'
    : `<div class="columnas" style="--n:${meses.length}">
      ${meses.map((m) => {
    const x = porMes.get(m);
    return `<div class="col" data-tip="${esc(pesos(x.total))}|${esc(fmtMes(m))} · ${x.n} ${x.n === 1 ? 'factura' : 'facturas'}">
          <span class="col-valor">${x.total ? esc(compacto(x.total)) : ''}</span>
          <div class="col-barra" style="height:${(x.total / max) * 100}%">${segmentos(x, fmtMes(m), x.total)}</div>
          <span class="col-mes">${esc(fmtMes(m, !pocos || meses.length > 6))}</span>
        </div>`;
  }).join('')}
    </div>`;
  $('an-meses-nota').textContent = `Promedio mensual: ${pesos(promedio)}. ${sel.base === 'servicio'
    ? 'Los abonos cuentan en el mes del servicio; el resto, en el de emisión.' : 'Cada factura cuenta en el mes de emisión.'}`;
  $('an-meses-tabla').innerHTML = `<table class="tabla-f"><thead><tr><th>Mes</th>${CONCEPTOS.map((c) => `<th class="num">${c.nombre}</th>`).join('')}<th class="num">Total</th><th class="num">Facturas</th></tr></thead>
    <tbody>${[...meses].reverse().map((m) => { const x = porMes.get(m); return `<tr><td>${esc(fmtMes(m))}</td>${CONCEPTOS.map((c) => `<td class="num">${x[c.id] ? esc(pesos(x[c.id])) : ''}</td>`).join('')}<td class="num"><strong>${x.total ? esc(pesos(x.total)) : '—'}</strong></td><td class="num">${x.n || ''}</td></tr>`; }).join('')}</tbody></table>`;
}

function dibujarFilas(lista) {
  const filas = new Map();
  lista.forEach((f) => {
    const [k, nombre] = claveFila(f);
    const x = filas.get(k) || { nombre, mant: 0, trab: 0, rep: 0, total: 0, n: 0 };
    const c = porConcepto(f); x.mant += c.mant; x.trab += c.trab; x.rep += c.rep; x.total += neto(f); x.n++;
    filas.set(k, x);
  });
  const orden = [...filas.values()].sort((a, b) => b.total - a.total);
  const total = orden.reduce((s, x) => s + x.total, 0);
  const max = orden[0]?.total || 1;
  const titulo = { clinica: 'clínica', razon: 'razón social', grupo: 'grupo' }[sel.agrupar];
  $('an-filas-titulo').textContent = `Facturado por ${titulo}`;
  $('an-filas-grafico').innerHTML = !orden.length ? '<p class="nota">No hay facturas en este período.</p>'
    : orden.map((x) => `<div class="fila-h">
        <span class="fila-nombre" title="${esc(x.nombre)}">${esc(x.nombre)}<small>${esc(pct(x.total, total))} · ${x.n} ${x.n === 1 ? 'factura' : 'facturas'}</small></span>
        <div class="fila-pista"><div class="fila-barra" style="width:${(x.total / max) * 100}%">${segmentos(x, x.nombre, x.total)}</div><span class="fila-valor">${esc(compacto(x.total))}</span></div>
      </div>`).join('');
  $('an-filas-tabla').innerHTML = `<table class="tabla-f"><thead><tr><th>${titulo[0].toUpperCase() + titulo.slice(1)}</th>${CONCEPTOS.map((c) => `<th class="num">${c.nombre}</th>`).join('')}<th class="num">Total</th><th class="num">%</th><th class="num">Facturas</th></tr></thead>
    <tbody>${orden.map((x) => `<tr><td>${esc(x.nombre)}</td>${CONCEPTOS.map((c) => `<td class="num">${x[c.id] ? esc(pesos(x[c.id])) : ''}</td>`).join('')}<td class="num"><strong>${esc(pesos(x.total))}</strong></td><td class="num">${esc(pct(x.total, total))}</td><td class="num">${x.n}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Total</td><td colspan="3"></td><td class="num">${esc(pesos(total))}</td><td></td><td></td></tr></tfoot></table>`;
}

// ---------------------------------------------------------------- cobranzas (no depende del período: es lo pendiente hoy)
const TRAMOS = [
  { id: 'vencido', nombre: 'Vencido', nota: 'más de 35 días', estado: 'critico', icono: '!' },
  { id: 'semana', nombre: 'Vence en 0 a 7 días', nota: '', estado: 'serio', icono: '◔' },
  { id: 'quincena', nombre: 'Vence en 8 a 15 días', nota: '', estado: 'atencion', icono: '◑' },
  { id: 'resto', nombre: 'Vence en 16 a 35 días', nota: '', estado: 'bien', icono: '✓' },
];
function tramoDe(f) {
  const faltan = PLAZO - diasEntre(f.fecha, hoyISO());
  return faltan < 0 ? 'vencido' : faltan <= 7 ? 'semana' : faltan <= 15 ? 'quincena' : 'resto';
}
function dibujarCobranzas(enAlcance) {
  const pend = enAlcance.filter((f) => !f.cobrada && f.fecha);
  const tot = Object.fromEntries(TRAMOS.map((t) => [t.id, { monto: 0, n: 0 }]));
  pend.forEach((f) => { const t = tot[tramoDe(f)]; t.monto += neto(f); t.n++; });
  const total = pend.reduce((s, f) => s + (neto(f)), 0);
  const viejas = pend.filter((f) => diasEntre(f.fecha, hoyISO()) > PLAZO + 30);
  $('an-cobro-total').textContent = `${pesos(total)} pendiente de cobro · ${pend.length} ${pend.length === 1 ? 'factura' : 'facturas'}`;
  $('an-tramos').innerHTML = TRAMOS.map((t) => `<div class="tramo ${t.estado}"><span><b class="ic-estado">${t.icono}</b>${t.nombre}</span>
      <strong>${esc(pesos(tot[t.id].monto))}</strong><small>${tot[t.id].n} ${tot[t.id].n === 1 ? 'factura' : 'facturas'}${t.id === 'vencido' && viejas.length ? ` · ${viejas.length} con más de 30 días de atraso` : ''}</small></div>`).join('');
  // Quién debe: por la agrupación elegida, ordenado por lo vencido
  const filas = new Map();
  pend.forEach((f) => {
    const [k, nombre] = claveFila(f);
    const x = filas.get(k) || { nombre, total: 0, vencido: 0, n: 0, vieja: null };
    x.total += neto(f); x.n++;
    if (tramoDe(f) === 'vencido') x.vencido += neto(f);
    if (!x.vieja || f.fecha < x.vieja.fecha) x.vieja = f;
    filas.set(k, x);
  });
  const orden = [...filas.values()].sort((a, b) => b.vencido - a.vencido || b.total - a.total);
  $('an-quien').innerHTML = !orden.length ? '<p class="nota">No hay facturas pendientes de cobro. 🎉</p>'
    : `<table class="tabla-f"><thead><tr><th>${{ clinica: 'Clínica', razon: 'Razón social', grupo: 'Grupo' }[sel.agrupar]}</th><th class="num">Pendiente</th><th class="num">Vencido</th><th class="num">Facturas</th><th>La más vieja</th></tr></thead>
      <tbody>${orden.map((x) => { const d = diasEntre(x.vieja.fecha, hoyISO()); return `<tr class="clic" data-factura="${esc(x.vieja.id)}"><td>${esc(x.nombre)}</td><td class="num"><strong>${esc(pesos(x.total))}</strong></td>
        <td class="num ${x.vencido ? 'txt-critico' : ''}">${x.vencido ? esc(pesos(x.vencido)) : '—'}</td><td class="num">${x.n}</td>
        <td>Nº ${x.vieja.numero} · ${esc(fmtFecha(x.vieja.fecha))} <small>${d} días${d > PLAZO ? ` · vencida hace ${d - PLAZO}` : ''}</small></td></tr>`; }).join('')}</tbody></table>`;
}

// ---------------------------------------------------------------- monotributo (todas las facturas, sin filtros)
function dibujarMonotributo() {
  const m = ctx.config.monotributo || null;
  $('an-tope-form').hidden = !!m;
  if (m) { $('an-tope').value = paraCampo(m.tope); $('an-categoria').value = m.categoria || ''; }
  const hoy = new Date();
  const a = hoy.getFullYear();
  // Recategorizaciones: enero (cuenta enero a diciembre del año anterior) y julio (julio a junio).
  // Hoy se acumula para la próxima: de enero a junio → julio; de julio a diciembre → enero del año que viene.
  const enSegundo = hoy.getMonth() >= 6;
  const perDesde = enSegundo ? `${a}-01-01` : `${a - 1}-07-01`;
  const perHasta = enSegundo ? `${a}-12-31` : `${a}-06-30`;
  const proxima = enSegundo ? `enero ${a + 1}` : `julio ${a}`;
  const perTexto = enSegundo ? `enero a diciembre ${a}` : `julio ${a - 1} a junio ${a}`;
  const desde12 = (() => { const d = new Date(a, hoy.getMonth() - 11, 1); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-01`; })();
  const vig = ctx.facturas.filter((f) => vigente(f) && f.fecha);
  const suma = (d, h) => vig.filter((f) => f.fecha >= d && f.fecha <= h).reduce((t, f) => t + neto(f), 0);
  const per = suma(perDesde, hoyISO());
  const doce = suma(desde12, hoyISO());
  // Proyección al cierre del período: promedio de los últimos 3 meses completos × meses que faltan (con el actual).
  const mesHoy = `${a}-${dos(hoy.getMonth() + 1)}`;
  const tres = [1, 2, 3].map((k) => { const d = new Date(a, hoy.getMonth() - k, 1); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}`; });
  const promedio = tres.reduce((t, m) => t + vig.filter((f) => f.fecha.slice(0, 7) === m).reduce((x, f) => x + neto(f), 0), 0) / 3;
  const faltanMeses = (Number(perHasta.slice(5, 7)) - hoy.getMonth() - 1) + 1; // incluye el mes actual
  const delMes = vig.filter((f) => f.fecha.slice(0, 7) === mesHoy).reduce((x, f) => x + neto(f), 0);
  const proyeccion = per + Math.max(0, promedio * faltanMeses - delMes);
  const uso = m ? per / m.tope : 0;
  const usoProy = m ? proyeccion / m.tope : 0;
  const estado = !m ? '' : uso >= 1 ? 'critico' : uso >= 0.85 ? 'serio' : uso >= 0.7 ? 'atencion' : 'bien';
  if (!m && !$('an-tope').value) { $('an-categoria').value = 'D'; $('an-tope').value = '30.628.651,43'; }
  $('an-mono').innerHTML = `
    <div class="tarjeta-an"><span>Para la recategorización de ${proxima}</span><strong>${esc(pesos(per))}</strong>
      <small>cuenta ${perTexto} (hasta hoy) · como la pantalla de ARCA: facturas menos notas de crédito</small>
      <small>a este ritmo cerrás el período en <strong>${esc(pesos(proyeccion))}</strong> (promedio de los últimos 3 meses)</small></div>
    <div class="tarjeta-an"><span>Últimos 12 meses</span><strong>${esc(pesos(doce))}</strong>
      <small>${esc(fmtFecha(desde12))} a hoy · sirve para ver si en algún momento pasás el tope máximo</small></div>
    ${m ? `<div class="tope ${estado}">
      <div class="tope-texto"><span>Tope ${m.categoria ? 'categoría ' + esc(m.categoria) : 'de tu categoría'}: <strong>${esc(pesos(m.tope))}</strong>
        <button type="button" class="enlace" data-tope-editar>cambiar</button></span>
        <span><b class="ic-estado">${uso >= 1 ? '!' : uso >= 0.7 ? '◑' : '✓'}</b><strong>${(uso * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %</strong> usado · ${uso >= 1 ? `te pasaste ${esc(pesos(per - m.tope))}: en ${proxima} te toca subir de categoría` : `te quedan ${esc(pesos(m.tope - per))}`}${uso < 1 && usoProy >= 1 ? ` · <strong>a este ritmo te pasás</strong> (${esc(pesos(proyeccion))})` : ''}</span></div>
      <div class="tope-pista"><div class="tope-barra" style="width:${Math.min(uso, 1) * 100}%" data-tip="${esc(pesos(per))}|${perTexto} · ${esc(pct(per, m.tope))} del tope"></div></div>
    </div>` : ''}
    <p class="nota mono-nota">Solo suma las facturas cargadas acá: para que coincida con ARCA tienen que estar todas las del período. Los topes se actualizan dos veces por año: revisalo en ARCA y corregilo con «cambiar».</p>`;
  $('an-mono').querySelector('[data-tope-editar]')?.addEventListener('click', () => { $('an-tope-form').hidden = false; $('an-tope').focus(); });
}

// ---------------------------------------------------------------- puntaje de pago
/**
 * Puntaje de una factura según los días entre la emisión y el cobro (o hasta hoy, si está vencida sin cobrar):
 * hasta 28 días = 100 · del 29 al 35 baja 2 por día (35 días = 86) · desde el 36 baja 2 por día más (78 días o más = 0).
 * Las pendientes que todavía no vencieron no cuentan.
 */
export function puntajeFactura(dias) {
  if (dias <= 28) return 100;
  return Math.max(0, Math.round(100 - (dias - 28) * 2));
}
const CALIFICACION = [[90, 'Excelente', 'bien'], [75, 'Bueno', 'bien'], [50, 'Regular', 'atencion'], [0, 'Malo', 'critico']];
function dibujarPuntajes(delPeriodo) {
  const filas = new Map();
  delPeriodo.forEach((f) => {
    let dias;
    if (f.cobrada) dias = diasEntre(f.fecha, f.cobrada.fecha);
    else if (diasEntre(f.fecha, hoyISO()) > PLAZO) dias = diasEntre(f.fecha, hoyISO());
    else return; // pendiente en término: todavía no se puede evaluar
    const [k, nombre] = claveFila(f);
    const x = filas.get(k) || { nombre, puntos: 0, n: 0, dias: 0, cobradas: 0, enTermino: 0, vencidasSinCobrar: 0 };
    x.puntos += puntajeFactura(dias); x.n++;
    if (f.cobrada) { x.cobradas++; x.dias += dias; if (dias <= PLAZO) x.enTermino++; } else x.vencidasSinCobrar++;
    filas.set(k, x);
  });
  const orden = [...filas.values()].map((x) => ({ ...x, puntaje: Math.round(x.puntos / x.n) })).sort((a, b) => b.puntaje - a.puntaje || a.nombre.localeCompare(b.nombre, 'es'));
  $('an-puntajes').innerHTML = !orden.length
    ? '<p class="nota">Todavía no hay facturas cobradas (o vencidas) en este período para calcular puntajes.</p>'
    : `<table class="tabla-f"><thead><tr><th>${{ clinica: 'Clínica', razon: 'Razón social', grupo: 'Grupo' }[sel.agrupar]}</th><th>Puntaje</th><th class="num">Días promedio de pago</th><th class="num">Pagadas en término</th><th class="num">Vencidas sin cobrar</th></tr></thead>
      <tbody>${orden.map((x) => {
    const [, nombre, estado] = CALIFICACION.find(([min]) => x.puntaje >= min);
    return `<tr><td>${esc(x.nombre)}</td>
        <td><div class="puntaje ${estado}"><div class="puntaje-pista"><i style="width:${x.puntaje}%"></i></div><strong>${x.puntaje}</strong><span>${nombre}</span></div></td>
        <td class="num">${x.cobradas ? Math.round(x.dias / x.cobradas) : '—'}</td>
        <td class="num">${x.cobradas ? `${x.enTermino} de ${x.cobradas}` : '—'}</td>
        <td class="num ${x.vencidasSinCobrar ? 'txt-critico' : ''}">${x.vencidasSinCobrar || ''}</td></tr>`;
  }).join('')}</tbody></table>`;
}
