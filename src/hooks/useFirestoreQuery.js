// src/hooks/useFirestoreQuery.js
import { useState, useEffect, useMemo, useRef } from 'react';
import { collection, onSnapshot, query } from 'firebase/firestore';
import { db } from '../firebase'; // Ajustá la ruta si tu firebase.js está en otro lado
import { claveDeConstraints } from '@/lib/queryKey';

/**
 * Lee una colección de Firestore en tiempo real.
 *
 * Acepta constraints opcionales (where / orderBy / limit). La suscripción se
 * re-crea solo cuando cambia el CONTENIDO de la consulta (no su identidad), así
 * que pasar las constraints inline ya no genera un bucle de re-suscripciones.
 * Aun así se recomienda memoizarlas con useMemo.
 *
 * @param {string} collectionName
 * @param {Array} constraints
 * @returns {{ data: Array, loading: boolean, error: Error|null }}
 */
export function useFirestoreQuery(collectionName, constraints = []) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(Boolean(collectionName));
  const [error, setError] = useState(null);

  // Huella estable de la consulta: cambia solo si cambian las constraints.
  const clave = useMemo(() => claveDeConstraints(constraints), [constraints]);

  // Guardamos las constraints vigentes para la clave actual. Si la huella no
  // cambió, seguimos usando el array anterior (aunque sea otra referencia).
  const constraintsRef = useRef(constraints);
  const claveRef = useRef(clave);
  if (clave !== claveRef.current) {
    claveRef.current = clave;
    constraintsRef.current = constraints;
  }

  useEffect(() => {
    if (!collectionName) {
      setData([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    const collRef = collection(db, collectionName);
    const constraintsVigentes = constraintsRef.current || [];

    // Si hay filtros (where, orderBy, limit), armamos la query. Si no, traemos todo.
    const q = constraintsVigentes.length > 0 ? query(collRef, ...constraintsVigentes) : collRef;

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const docs = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        setData(docs);
        setLoading(false);
      },
      (err) => {
        console.error(`Error en useFirestoreQuery (${collectionName}):`, err);
        setError(err);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [collectionName, clave]);

  return { data, loading, error };
}
