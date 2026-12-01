import { describe, it, expect } from 'vitest';
import { aFecha, aFechaLocal, aFechaISO, formatearFecha, compararFechas, diasHasta } from './fechas.js';

describe('aFecha', () => {
  it('interpreta strings ISO', () => {
    expect(aFecha('2026-03-05')).toBeInstanceOf(Date);
  });

  it('devuelve null para valores vacíos o inválidos', () => {
    expect(aFecha('no-es-fecha')).toBeNull();
    expect(aFecha(null)).toBeNull();
    expect(aFecha(undefined)).toBeNull();
    expect(aFecha('')).toBeNull();
  });

  it('soporta Timestamps de Firestore', () => {
    const ts = { toDate: () => new Date(2026, 2, 5, 12, 0) };
    expect(aFecha(ts)).toBeInstanceOf(Date);
  });

  it('soporta { seconds } y epoch en ms', () => {
    expect(aFecha({ seconds: 1772672400 })).toBeInstanceOf(Date);
    expect(aFecha(1772672400000)).toBeInstanceOf(Date);
  });
});

describe('aFechaLocal', () => {
  it('normaliza a medianoche local del mismo día', () => {
    const hoy = new Date();
    const local = aFechaLocal(hoy);
    expect(local.getHours()).toBe(0);
    expect(local.getDate()).toBe(hoy.getDate());
  });

  it('conserva el día de un Timestamp con hora', () => {
    const local = aFechaLocal({ toDate: () => new Date(2026, 2, 5, 23, 30) });
    expect([local.getFullYear(), local.getMonth(), local.getDate()]).toEqual([2026, 2, 5]);
    expect(local.getHours()).toBe(0);
  });

  it('interpreta "YYYY-MM-DD" como fecha local', () => {
    const local = aFechaLocal('2026-03-05');
    expect([
      local.getFullYear(),
      local.getMonth(),
      local.getDate(),
      local.getHours(),
    ]).toEqual([2026, 2, 5, 0]);
  });

  it('devuelve null si no puede interpretar el valor', () => {
    expect(aFechaLocal('nope')).toBeNull();
    expect(aFechaLocal(null)).toBeNull();
  });
});

describe('aFechaISO', () => {
  it('devuelve "YYYY-MM-DD" local desde un string ISO', () => {
    expect(aFechaISO('2026-03-05')).toBe('2026-03-05');
  });

  it('no corre el día por la zona horaria (usa hora local)', () => {
    const fecha = new Date(2026, 2, 5, 23, 30); // 5 mar 2026, 23:30 local
    expect(aFechaISO(fecha)).toBe('2026-03-05');
  });

  it('soporta Timestamps de Firestore', () => {
    expect(aFechaISO({ toDate: () => new Date(2026, 2, 9, 8, 0) })).toBe('2026-03-09');
  });

  it('devuelve null para valores inválidos', () => {
    expect(aFechaISO(null)).toBeNull();
    expect(aFechaISO('nope')).toBeNull();
  });
});

describe('formatearFecha', () => {
  it('formatea en es-AR', () => {
    expect(formatearFecha('2026-03-05')).toBe(new Date(2026, 2, 5).toLocaleDateString('es-AR'));
  });

  it('usa el fallback cuando la fecha no es válida', () => {
    expect(formatearFecha(null)).toBe('---');
    expect(formatearFecha('x', '—')).toBe('—');
  });
});

describe('compararFechas', () => {
  it('ignora la hora del día', () => {
    expect(compararFechas('2026-03-05', { toDate: () => new Date(2026, 2, 5, 23, 59) })).toBe(0);
  });

  it('compara fechas de distinto día', () => {
    expect(compararFechas('2026-03-01', '2026-03-05')).toBe(-1);
    expect(compararFechas('2026-03-09', '2026-03-05')).toBe(1);
  });

  it('devuelve 0 si alguna fecha es inválida', () => {
    expect(compararFechas(null, '2026-03-05')).toBe(0);
  });
});

describe('diasHasta', () => {
  const referencia = new Date(2026, 2, 1, 10, 0);

  it('cuenta días de calendario (incluye hoy y vencidas)', () => {
    expect(diasHasta('2026-03-08', referencia)).toBe(7);
    expect(diasHasta('2026-03-01', referencia)).toBe(0);
    expect(diasHasta('2026-02-25', referencia)).toBe(-4);
  });

  it('soporta Timestamps', () => {
    expect(diasHasta({ toDate: () => new Date(2026, 2, 8) }, referencia)).toBe(7);
  });

  it('devuelve null para fechas inválidas', () => {
    expect(diasHasta('x')).toBeNull();
  });
});
