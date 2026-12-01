// src/utils/fechas.js
import { differenceInCalendarDays } from 'date-fns';

/**
 * Convierte a Date cualquier representación de fecha que llegue desde Firestore.
 *
 * Soporta:
 *  - Firestore Timestamp (toDate / toMillis / { seconds })
 *  - Date nativo
 *  - string ISO ("2026-03-05" o "2026-03-05T10:30:00")
 *  - epoch en milisegundos
 *
 * @param {*} valor
 * @returns {Date|null} Date válido o null si no se pudo interpretar.
 */
export function aFecha(valor) {
  if (valor === null || valor === undefined || valor === '') return null;

  // Date nativo
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor;
  }

  // Firestore Timestamp / objetos tipo fecha
  if (typeof valor === 'object') {
    if (typeof valor.toDate === 'function') {
      const fecha = valor.toDate();
      return fecha instanceof Date && !Number.isNaN(fecha.getTime()) ? fecha : null;
    }
    if (typeof valor.toMillis === 'function') {
      const fecha = new Date(valor.toMillis());
      return Number.isNaN(fecha.getTime()) ? null : fecha;
    }
    if (typeof valor.seconds === 'number') {
      return new Date(valor.seconds * 1000);
    }
    return null;
  }

  // epoch
  if (typeof valor === 'number') {
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }

  if (typeof valor === 'string') {
    const texto = valor.trim();
    if (!texto) return null;

    // "YYYY-MM-DD" se interpreta como fecha local (new Date solo lo haría como UTC).
    const fecha = new Date(texto.length === 10 ? `${texto}T00:00:00` : texto);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }

  return null;
}

/**
 * Días de calendario que faltan hasta `valor` respecto de `desde`.
 * Negativo = ya venció. null = fecha inválida.
 *
 * @param {*} valor
 * @param {Date|*} desde
 * @returns {number|null}
 */
export function diasHasta(valor, desde = new Date()) {
  const fecha = aFecha(valor);
  if (!fecha) return null;

  const referencia = aFecha(desde) || new Date();
  return differenceInCalendarDays(fecha, referencia);
}

/**
 * Igual que `aFecha`, pero devuelve el día a las 00:00:00 en hora LOCAL.
 * Es el reemplazo seguro de `new Date(x + 'T00:00:00')`, que explota cuando
 * `x` es un Timestamp de Firestore, un Date o un string con hora.
 *
 * @param {*} valor
 * @returns {Date|null}
 */
export function aFechaLocal(valor) {
  const fecha = aFecha(valor);
  if (!fecha) return null;
  return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
}

/**
 * Formatea una fecha (Timestamp / Date / string / epoch) como dd/mm/aaaa.
 *
 * @param {*} valor
 * @param {string} fallback Texto a devolver si la fecha no es válida.
 * @returns {string}
 */
export function formatearFecha(valor, fallback = '---') {
  const fecha = aFecha(valor);
  if (!fecha) return fallback;
  return fecha.toLocaleDateString('es-AR');
}

/**
 * Formatea una fecha como "YYYY-MM-DD" en hora LOCAL (no UTC).
 * Se usa para comparar contra campos string tipo `timestampLocal`
 * ("2026-03-05T08:30:00") en consultas de Firestore.
 *
 * @param {*} valor
 * @returns {string|null}
 */
export function aFechaISO(valor) {
  const fecha = aFecha(valor);
  if (!fecha) return null;

  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

/**
 * Compara dos fechas por día (ignorando la hora). Devuelve -1, 0 o 1.
 * Si alguna es inválida devuelve 0.
 */
export function compararFechas(a, b) {
  const fa = aFechaLocal(a);
  const fb = aFechaLocal(b);
  if (!fa || !fb) return 0;
  return fa.getTime() === fb.getTime() ? 0 : fa.getTime() < fb.getTime() ? -1 : 1;
}

