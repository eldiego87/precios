// Lo común de los clientes, compartido por precios (index.html) y facturas (facturas.html).
// Colección usuarios/{uid}/clientes: { nombre (código), razonSocial, razonEnFactura, cuit, condicionIva, domicilio, grupo }.
import { normalizar } from './calculo.js';

export const CONDICIONES_IVA = ['Consumidor Final', 'IVA Responsable Inscripto', 'Responsable Monotributo', 'IVA Sujeto Exento', 'Monotributista Social', 'IVA no alcanzado'];

export const fmtCuit = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : d; };

/** Grupo de empresas normalizado: MAYÚSCULAS y espacios simples ("Nefrología  argentina" → "NEFROLOGÍA ARGENTINA"). */
export const limpiarGrupo = (g) => String(g || '').trim().replace(/\s+/g, ' ').toUpperCase();

/** Grupos ya usados, sin repetir (comparando sin tildes), en orden alfabético. */
export function gruposDe(clientes) {
  const vistos = new Map();
  for (const c of clientes) { const g = limpiarGrupo(c.grupo); if (g && !vistos.has(normalizar(g))) vistos.set(normalizar(g), g); }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

/** <option> para un <datalist> de grupos. */
export const opcionesGrupo = (clientes) => gruposDe(clientes).map((g) => `<option value="${g.replace(/"/g, '&quot;')}">`).join('');
