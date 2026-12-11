// Facturas → Excel / CSV (SheetJS, el mismo que usa la lista de precios; se carga solo al exportar).
import { cargarSheetJS } from './excel.js';
import { porConcepto, CONCEPTOS, esNC } from './analisis.js';

const dos = (n) => String(n).padStart(2, '0');
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
/** 'AAAA-MM-DD' → Date (mediodía, para que ningún huso horario cambie el día). Excel la ve como fecha. */
const fecha = (iso) => { if (!iso) return ''; const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d, 12); };
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const nroCbte = (f) => `${String(f.puntoVenta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}`;

/**
 * Una fila por factura. `h` trae lo que sabe facturas.js: cliente, grupo, vencimiento, estado, días.
 * Las columnas de conceptos salen de los ítems (igual que en Análisis).
 */
function filaFactura(f, h) {
  const c = h.cliente(f);
  const conc = esNC(f) ? { mant: 0, trab: 0, rep: 0 } : porConcepto(f);
  return {
    Fecha: fecha(f.fecha),
    Comprobante: f.tipoNombre || '',
    Número: nroCbte(f),
    Cliente: c?.nombre || '',
    Clínica: f.clinica || '',
    'Razón social': f.receptor?.razonSocial || '',
    CUIT: f.receptor?.doc || '',
    Grupo: h.grupo(f),
    Tipo: f.categoria || '',
    Período: f.periodo || '',
    Total: esNC(f) ? -r2(f.total) : r2(f.total), // NC en negativo: sumar la columna da lo mismo que ARCA (facturas − NC)
    ...Object.fromEntries(CONCEPTOS.map((k) => [k.nombre, r2(conc[k.id])])),
    'Nota de crédito': h.nc(f),
    Vencimiento: esNC(f) ? '' : fecha(h.vencimiento(f)),
    Estado: h.estado(f),
    'Fecha de cobro': fecha(f.cobrada?.fecha),
    'Medio de pago': f.cobrada?.medio || '',
    'Días hasta el cobro': h.diasCobro(f) ?? '',
    'Motivo anulación': f.anulada?.motivo || '',
    Retención: h.retencion ? h.retencion(f) : '',
    CAE: f.cae || '',
  };
}
const ANCHOS_FACTURAS = [11, 16, 16, 18, 26, 30, 13, 22, 16, 9, 13, 14, 14, 14, 26, 11, 14, 11, 16, 9, 24, 30, 15];

function filasItems(facturas, h) {
  const filas = [];
  for (const f of facturas) {
    for (const i of f.items || []) {
      filas.push({
        Fecha: fecha(f.fecha), Comprobante: f.tipoNombre || '', Número: nroCbte(f), Cliente: h.cliente(f)?.nombre || '',
        Tipo: f.categoria || '', Período: f.periodo || '', Código: i.codigo || '', Descripción: i.descripcion || '',
        Cantidad: i.cantidad, Unidad: i.unidad || '', 'Precio unit.': r2(i.precio), Subtotal: r2(i.subtotal),
        Anulada: f.anulada ? 'SI' : '',
      });
    }
  }
  return filas;
}

function hoja(XLSX, filas, anchos) {
  const h = XLSX.utils.json_to_sheet(filas, { dateNF: 'dd/mm/yyyy' });
  if (anchos) h['!cols'] = anchos.map((w) => ({ wch: w }));
  return h;
}

/** Lo que se ve en la lista (con los filtros puestos), en Excel. */
export async function excelLista(facturas, h) {
  const XLSX = await cargarSheetJS();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, facturas.map((f) => filaFactura(f, h)), ANCHOS_FACTURAS), 'Facturas');
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, filasItems(facturas, h)), 'Items');
  XLSX.writeFile(wb, `facturas-${hoy()}.xlsx`);
}

/** Lo que se ve en la lista, en CSV para Excel en castellano: separador ";", coma decimal, fechas dd/mm/aaaa. */
export function csvLista(facturas, h) {
  const filas = facturas.map((f) => filaFactura(f, h));
  if (!filas.length) return;
  const celda = (v) => {
    if (v instanceof Date) v = `${dos(v.getDate())}/${dos(v.getMonth() + 1)}/${v.getFullYear()}`;
    else if (typeof v === 'number') v = String(v).replace('.', ',');
    v = String(v ?? '');
    return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const cols = Object.keys(filas[0]);
  const texto = [cols, ...filas.map((r) => cols.map((k) => r[k]))].map((r) => r.map(celda).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
  a.download = `facturas-${hoy()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Copia completa: todas las facturas (+ ítems), los clientes y las cotizaciones guardadas. */
export async function excelTodo({ facturas, clientes, cotizaciones, retenciones = [] }, h) {
  const XLSX = await cargarSheetJS();
  const wb = XLSX.utils.book_new();
  const orden = [...facturas].sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || a.numero - b.numero);
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, orden.map((f) => filaFactura(f, h)), ANCHOS_FACTURAS), 'Facturas');
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, filasItems(orden, h)), 'Items');
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, [...clientes].sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es')).map((c) => ({
    Código: c.nombre || '', 'Razón social': c.razonSocial || '', 'En la factura': c.razonEnFactura ? 'SI' : '', CUIT: c.cuit || '',
    'Condición IVA': c.condicionIva || '', Domicilio: c.domicilio || '', Grupo: c.grupo || '',
    Abono: c.abono?.activo ? 'SI' : '', 'Abono monto': c.abono?.activo ? r2(c.abono.monto) : '', 'Abono moneda': c.abono?.activo ? c.abono.moneda : '',
    'Precio desde': c.abono?.activo ? fecha(c.abono.desde) : '',
  })), [18, 34, 8, 14, 22, 8, 22, 7, 12, 8, 11]), 'Clientes');
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, [...cotizaciones].sort((a, b) => (a.numero || 0) - (b.numero || 0)).map((c) => ({
    Número: c.numero, Fecha: c.fecha ? new Date(c.fecha) : '', 'Fecha factura': fecha(c.fechaFactura),
    Cliente: c.cliente?.nombre || '', CUIT: c.cliente?.cuit || '', Total: r2(c.totales?.venta), Estado: c.estado || '',
    Ítems: (c.items || []).map((i) => `${i.cantidad} × ${i.descripcion}`).join(' | '),
  })), [8, 11, 11, 18, 14, 13, 10, 80]), 'Cotizaciones');
  // Retenciones: una fila por factura asociada (o una sola si no nombra facturas).
  const filasRet = [...retenciones].sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '')).flatMap((r) => {
    const c = clientes.find((x) => x.id === r.clienteId);
    const base = { Fecha: fecha(r.fecha), Cliente: c?.nombre || '', CUIT: c?.cuit || '', Documento: r.documento || '', Impuesto: r.impuesto || '', 'Total retención': r2(r.total) };
    const fs = r.facturas?.length ? r.facturas : [{}];
    return fs.map((x, i) => ({ ...base, 'Total retención': i ? '' : base['Total retención'], Factura: x.numero || '', 'Retención de la factura': x.importe != null ? r2(x.importe) : '' }));
  });
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, filasRet, [11, 18, 14, 18, 18, 14, 16, 14]), 'Retenciones');
  XLSX.writeFile(wb, `respaldo-facturas-${hoy()}.xlsx`);
}
