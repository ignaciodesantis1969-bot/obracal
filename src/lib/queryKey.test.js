import { describe, it, expect } from 'vitest';
import { claveDeConstraints, normalizarValor } from './queryKey.js';

// Simulan las constraints reales de @firebase/firestore v12:
// { type: 'where', _field, _op, _value } / { type: 'limit', _limit, _limitType }
const where = (field, op, value) => ({ type: 'where', _field: field, _op: op, _value: value });
const limit = (n) => ({ type: 'limit', _limit: n, _limitType: 'LimitType.First' });

describe('claveDeConstraints', () => {
  const base = [where('estado', 'in', ['pendiente', 'aprobada']), limit(200)];

  it('es estable para el mismo contenido (evita re-suscripciones)', () => {
    const otro = [where('estado', 'in', ['pendiente', 'aprobada']), limit(200)];
    expect(claveDeConstraints(base)).toBe(claveDeConstraints(otro));
  });

  it('cambia cuando cambia un valor filtrado', () => {
    const distinto = [where('estado', 'in', ['pendiente']), limit(200)];
    expect(claveDeConstraints(base)).not.toBe(claveDeConstraints(distinto));
  });

  it('cambia cuando cambia el límite', () => {
    const distinto = [where('estado', 'in', ['pendiente', 'aprobada']), limit(100)];
    expect(claveDeConstraints(base)).not.toBe(claveDeConstraints(distinto));
  });

  it('devuelve "[]" sin constraints', () => {
    expect(claveDeConstraints([])).toBe('[]');
    expect(claveDeConstraints(undefined)).toBe('[]');
  });

  it('no depende del orden de las propiedades', () => {
    expect(claveDeConstraints([{ type: 'limit', _limit: 5, _limitType: 'x' }]))
      .toBe(claveDeConstraints([{ _limitType: 'x', _limit: 5, type: 'limit' }]));
  });

  it('distingue Timestamps', () => {
    const a = [where('fecha', '>=', { toMillis: () => 1000 })];
    const igual = [where('fecha', '>=', { toMillis: () => 1000 })];
    const distinto = [where('fecha', '>=', { toMillis: () => 2000 })];
    expect(claveDeConstraints(a)).toBe(claveDeConstraints(igual));
    expect(claveDeConstraints(a)).not.toBe(claveDeConstraints(distinto));
  });

  it('distingue DocumentReferences', () => {
    expect(claveDeConstraints([where('obra', '==', { path: 'obras/1' })]))
      .not.toBe(claveDeConstraints([where('obra', '==', { path: 'obras/2' })]));
  });

  it('soporta referencias circulares sin romperse', () => {
    const circular = { type: 'where', _field: 'x', _op: '==', _value: {} };
    circular._value.self = circular;
    expect(typeof claveDeConstraints([circular])).toBe('string');
  });
});

describe('normalizarValor', () => {
  it('convierte Timestamps a milisegundos', () => {
    expect(normalizarValor({ toMillis: () => 1234 })).toEqual({ __ts: 1234 });
  });

  it('convierte Dates a epoch', () => {
    const fecha = new Date(2026, 0, 2);
    expect(normalizarValor(fecha)).toEqual({ __date: fecha.getTime() });
  });

  it('marca las funciones', () => {
    expect(normalizarValor(() => {})).toBe('[fn]');
  });

  it('devuelve los primitivos tal cual', () => {
    expect(normalizarValor('texto')).toBe('texto');
    expect(normalizarValor(42)).toBe(42);
    expect(normalizarValor(true)).toBe(true);
    expect(normalizarValor(null)).toBeNull();
  });
});
