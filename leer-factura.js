// Lee el PDF de un comprobante que descarga ARCA ("Comprobantes en línea") y devuelve sus datos.
// El PDF trae 3 copias (ORIGINAL, DUPLICADO, TRIPLICADO): se lee solo el ORIGINAL (sus N páginas, "Pág. 1/N").
// pdf.js (de cdnjs) se carga recién cuando hace falta.
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/5.4.394/';
let pdfjs = null;
async function cargarPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import(PDFJS + 'pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  return pdfjs;
}

/** Tipos de comprobante de ARCA más comunes (código → nombre). */
export const TIPOS_CBTE = {
  1: 'Factura A', 2: 'Nota de Débito A', 3: 'Nota de Crédito A',
  6: 'Factura B', 7: 'Nota de Débito B', 8: 'Nota de Crédito B',
  11: 'Factura C', 12: 'Nota de Débito C', 13: 'Nota de Crédito C',
  51: 'Factura M', 52: 'Nota de Débito M', 53: 'Nota de Crédito M',
};

/** "127000,00" / "1.234,56" → número. */
export function numeroAr(t) {
  const s = String(t || '').replace(/\s|\$/g, '');
  if (!/^-?[\d.]*,?\d*$/.test(s) || !s) return null;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
/** "10/12/2026" → "2026-12-10". */
const aISO = (dmy) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

/** Lee el archivo y devuelve { ok: true, factura } o { ok: false, error }. */
export async function leerFacturaPdf(buffer) {
  const lib = await cargarPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(buffer) }).promise;
  try {
    const paginas = [];
    let total = 1;
    for (let n = 1; n <= Math.min(total, pdf.numPages); n++) {
      const pag = await pdf.getPage(n);
      const alto = pag.view[3];
      const tc = await pag.getTextContent();
      const items = tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({
        str: i.str.trim(), x: i.transform[4], y: alto - i.transform[5], w: i.width,
      }));
      paginas.push(items);
      if (n === 1) { const m = /P[áa]g\.\s*1\s*\/\s*(\d+)/.exec(items.map((i) => i.str).join(' ')); total = m ? Number(m[1]) : 1; }
    }
    return { ok: true, factura: interpretar(paginas) };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  } finally {
    pdf.destroy();
  }
}

/** Agrupa los textos en renglones (misma altura ± 2.5) ordenados de arriba a abajo y de izquierda a derecha. */
function renglones(items) {
  const orden = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  for (const it of orden) {
    const r = out.find((l) => Math.abs(l.y - it.y) <= 2.5);
    if (r) r.items.push(it); else out.push({ y: it.y, items: [it] });
  }
  out.forEach((r) => { r.items.sort((a, b) => a.x - b.x); r.x = r.items[0].x; r.texto = r.items.map((i) => i.str).join(' '); });
  return out.sort((a, b) => a.y - b.y);
}

/** paginas: [[{ str, x, y (desde arriba), w }]] del ORIGINAL. Exportada para probarla sin PDF. */
export function interpretar(paginas) {
  const r1 = renglones(paginas[0]);
  const texto = r1.map((r) => r.texto).join('\n');
  const busca = (re, t = texto) => { const m = re.exec(t); return m ? m[1].trim() : null; };
  const error = (m) => { throw new Error(m); };

  if (!/ORIGINAL/.test(texto) || !/COD\.\s*\d+/.test(texto)) error('No parece un comprobante de ARCA (falta "ORIGINAL" o "COD.").');
  const tipo = Number(busca(/COD\.\s*(\d+)/));
  const puntoVenta = Number(busca(/Punto de Venta:\s*(\d+)/));
  const numero = Number(busca(/Comp\. Nro:\s*(\d+)/));
  const fecha = aISO(busca(/Fecha de Emisi[óo]n:\s*(\d{2}\/\d{2}\/\d{4})/));
  if (!puntoVenta || !numero || !fecha) error('No se encontró el punto de venta, el número o la fecha.');

  // Documentos: el primero es el del emisor (arriba a la derecha), el segundo el del receptor.
  const docs = [...texto.matchAll(/\b(CUIT|CUIL|DNI)\s*:\s*(\d{6,11})/g)];
  const emisorCuit = docs[0]?.[2] || null;
  const receptorDoc = docs[1] ? { tipo: docs[1][1], numero: docs[1][2] } : null;
  const condiciones = [...texto.matchAll(/Condici[óo]n frente al IVA:\s*(.*?)\s*(?:Domicilio:.*)?$/gm)].map((m) => m[1].trim());

  // Domicilio del receptor: el renglón con "Domicilio:" que no es "Domicilio Comercial", más su continuación.
  let domicilio = null;
  const iDom = r1.findIndex((r) => /(^|\s)Domicilio:/.test(r.texto) && !/Domicilio Comercial/.test(r.texto));
  if (iDom >= 0) {
    const r = r1[iDom];
    const desde = r.items.findIndex((i) => /Domicilio:/.test(i.str));
    const xDom = r.items[desde].x;
    domicilio = r.items.slice(desde).map((i) => i.str).join(' ').replace(/^.*?Domicilio:\s*/, '');
    const sig = r1[iDom + 1];
    if (sig && sig.x >= xDom - 2 && sig.y - r.y < 14 && !sig.texto.includes(':')) domicilio += ' ' + sig.texto;
  }

  const factura = {
    tipo,
    tipoNombre: TIPOS_CBTE[tipo] || busca(/^\s*(FACTURA|NOTA DE CR[ÉE]DITO|NOTA DE D[ÉE]BITO|RECIBO)\b/m) || `Comprobante ${tipo}`,
    puntoVenta,
    numero,
    fecha,
    emisorCuit,
    receptor: {
      tipoDoc: receptorDoc?.tipo || null,
      doc: receptorDoc?.numero || null,
      razonSocial: busca(/Apellido y Nombre \/ Raz[óo]n Social:\s*(.+)$/m),
      condicionIva: condiciones[1] || null,
      domicilio,
    },
    condicionVenta: busca(/Condici[óo]n de venta:\s*(.+?)\s*(?:\b(?:Fac|ND|NC)\.?\s*[ABCM]\s*:.*)?$/m),
    asociados: comprobantesAsociados(texto),
    periodoDesde: aISO(busca(/Per[íi]odo Facturado Desde:\s*(\d{2}\/\d{2}\/\d{4})/)),
    periodoHasta: aISO(busca(/Hasta:\s*(\d{2}\/\d{2}\/\d{4})/)),
    vtoPago: aISO(busca(/Vto\. para el pago:\s*(\d{2}\/\d{2}\/\d{4})/i)),
    items: paginas.flatMap((p) => leerItems(p)),
    total: null,
    cae: null,
    vtoCae: null,
  };

  // Totales y CAE: en la última página del ORIGINAL.
  const textoFin = renglones(paginas[paginas.length - 1]).map((r) => r.texto).join('\n');
  factura.total = numeroAr(busca(/Importe Total:\s*\$?\s*([\d.,]+)/, textoFin));
  factura.cae = busca(/CAE N°:\s*(\d+)/, textoFin);
  factura.vtoCae = aISO(busca(/Fecha de Vto\. de CAE:\s*(\d{2}\/\d{2}\/\d{4})/, textoFin));
  if (factura.total == null) error('No se encontró el importe total.');

  const suma = Math.round(factura.items.reduce((s, i) => s + (i.subtotal || 0), 0) * 100) / 100;
  factura.avisos = [];
  if (!factura.items.length) factura.avisos.push('No se encontraron ítems.');
  else if (Math.abs(suma - factura.total) > 0.01) factura.avisos.push(`La suma de los ítems ($ ${suma}) no da el total ($ ${factura.total}).`);
  return factura;
}

const TIPO_ASOCIADO = { Fac: { A: 1, B: 6, C: 11, M: 51 }, ND: { A: 2, B: 7, C: 12, M: 52 }, NC: { A: 3, B: 8, C: 13, M: 53 } };
/**
 * Comprobantes asociados (las Notas de Crédito/Débito dicen a qué factura corresponden): "Fac. C: 00003-00000217".
 * Devuelve [{ tipo, puntoVenta, numero }].
 */
export function comprobantesAsociados(texto) {
  const out = [];
  for (const m of texto.matchAll(/\b(Fac|ND|NC)\.?\s*([ABCM])\s*:\s*((?:\d{1,5}\s*-\s*\d{1,8}[\s,;y-]*)+)/g)) {
    for (const n of m[3].matchAll(/(\d{1,5})\s*-\s*(\d{1,8})/g)) {
      out.push({ tipo: TIPO_ASOCIADO[m[1]][m[2]], puntoVenta: Number(n[1]), numero: Number(n[2]) });
    }
  }
  return out;
}

/** Tabla de ítems de una página: entre el encabezado ("Producto / Servicio … Subtotal") y "Subtotal: $". */
function leerItems(items) {
  const rs = renglones(items);
  const enc = rs.find((r) => /Cantidad/.test(r.texto) && /Subtotal/.test(r.texto) && /Precio/.test(r.texto));
  if (!enc) return [];
  const fin = rs.find((r) => r.y > enc.y && /Subtotal:/.test(r.texto));
  const yFin = fin ? fin.y - 2 : Infinity;

  // Columnas: empiezan donde empieza su título; un texto va a la columna cuyo título empieza antes de su centro.
  const xDe = (re, def) => { const i = enc.items.find((it) => re.test(it.str)); if (!i) return def; const m = re.exec(i.str); return i.x + (m.index / i.str.length) * i.w; };
  const cols = [
    ['cantidad', xDe(/Cantidad/, 211)],
    ['unidad', xDe(/U\. ?Medida|Medida/, 263)],
    ['precio', xDe(/Precio/, 324)],
    ['bonifPct', xDe(/% ?Bonif/, 387)],
    ['bonif', xDe(/Imp\. ?Bonif/, 434)],
    ['subtotal', xDe(/Subtotal/, 520)],
  ];
  const columna = (it) => {
    const centro = it.x + it.w / 2;
    let c = 'descripcion';
    for (const [nombre, x] of cols) if (centro >= x - 2) c = nombre;
    return c;
  };

  const cuerpo = items.filter((i) => i.y > enc.y + 3 && i.y < yFin);
  // Cada ítem empieza en el renglón de su cantidad; lo que está desde un poco antes hasta el próximo, es suyo.
  const anclas = cuerpo.filter((i) => columna(i) === 'cantidad' && numeroAr(i.str) != null).sort((a, b) => a.y - b.y);
  return anclas.map((a, k) => {
    const desde = a.y - 6;
    const hasta = anclas[k + 1] ? anclas[k + 1].y - 6 : Infinity;
    const suyos = cuerpo.filter((i) => i.y >= desde && i.y < hasta);
    const de = (c) => suyos.filter((i) => columna(i) === c);
    const texto = (c) => renglones(de(c)).map((r) => r.texto).join(' ').replace(/\s+/g, ' ').trim();
    return {
      codigo: de('descripcion').filter((i) => i.x < 55).map((i) => i.str).join(' '),
      descripcion: renglones(de('descripcion').filter((i) => i.x >= 55)).map((r) => r.texto).join(' ').replace(/\s+/g, ' ').trim(),
      cantidad: numeroAr(texto('cantidad')),
      unidad: texto('unidad'),
      precio: numeroAr(texto('precio')),
      bonifPct: numeroAr(texto('bonifPct')) || 0,
      bonif: numeroAr(texto('bonif')) || 0,
      subtotal: numeroAr(texto('subtotal')),
    };
  });
}
