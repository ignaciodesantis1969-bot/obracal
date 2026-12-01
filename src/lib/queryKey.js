// src/lib/queryKey.js
// Utilidades para obtener una "huella" estable de las constraints de Firestore.
//
// Cada llamada a where() / orderBy() / limit() devuelve un objeto NUEVO, así que
// usar el array de constraints como dependencia de un useEffect provoca que el
// listener se re-suscriba en cada render. Con esta clave solo re-suscribimos
// cuando el contenido de la consulta cambia de verdad.
//
// Este módulo es puro a propósito (sin React ni Firebase) para poder testearlo.

const PROFUNDIDAD_MAXIMA = 3;

const esObjeto = (valor) =>
  valor !== null && (typeof valor === 'object' || typeof valor === 'function');

/**
 * Convierte una constraint (o cualquier valor) en una estructura plana y segura
 * de serializar. Soporta Timestamps, DocumentReferences, Dates, arrays y
 * objetos, con límite de profundidad y detección de referencias circulares.
 */
export function normalizarValor(valor, profundidad = 0, vistos = new WeakSet()) {
  if (valor === null || valor === undefined) return valor;

  const tipo = typeof valor;
  if (tipo === 'string' || tipo === 'number' || tipo === 'boolean' || tipo === 'bigint') {
    return valor;
  }
  if (tipo === 'function') return '[fn]';
  if (!esObjeto(valor)) return String(valor);

  // Firestore Timestamp
  if (typeof valor.toMillis === 'function') return { __ts: valor.toMillis() };
  // Firestore DocumentReference
  if (typeof valor.path === 'string') return { __ref: valor.path };
  // Date nativo
  if (valor instanceof Date) return { __date: valor.getTime() };

  if (profundidad >= PROFUNDIDAD_MAXIMA) return '[obj]';
  if (vistos.has(valor)) return '[ciclo]';
  vistos.add(valor);

  if (Array.isArray(valor)) {
    return valor.map((item) => normalizarValor(item, profundidad + 1, vistos));
  }

  const salida = {};
  Object.keys(valor)
    .sort()
    .forEach((clave) => {
      salida[clave] = normalizarValor(valor[clave], profundidad + 1, vistos);
    });
  return salida;
}

/**
 * Genera una clave estable para un array de constraints.
 * Devuelve un string que cambia solo si cambia el contenido de la consulta.
 */
export function claveDeConstraints(constraints) {
  if (!Array.isArray(constraints) || constraints.length === 0) return '[]';

  try {
    return JSON.stringify(normalizarValor(constraints));
  } catch (error) {
    console.warn('[useFirestoreQuery] No se pudo serializar constraints:', error);
    // Fallback: al menos detectamos cambios de tipo/orden de las restricciones.
    return constraints.map((c) => (c && c.type) || 'obj').join('|');
  }
}
