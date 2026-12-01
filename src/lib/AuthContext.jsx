import React, { createContext, useState } from 'react';

// Exportamos solo el Context y el Componente Provider
export const AuthContext = createContext(null);

const PERFIL_KEY = 'gimo_user';

// Solo estos campos se persisten en localStorage. Evitamos guardar el objeto
// FirebaseUser completo (token/metadata, posibles referencias no serializables).
const CAMPOS_PERSISTIDOS = [
  'uid',
  'email',
  'nombre',
  'role',
  'rol',
  'firestoreId',
  'activo',
  'displayName',
  'photoURL',
  'emailVerified',
];

function extraerPerfilPersistible(userData) {
  if (!userData || typeof userData !== 'object') return null;

  const perfil = {};
  CAMPOS_PERSISTIDOS.forEach((campo) => {
    if (userData[campo] !== undefined) perfil[campo] = userData[campo];
  });

  return Object.keys(perfil).length > 0 ? perfil : null;
}

// 🔑 Lectura defensiva: si el JSON guardado está corrupto, la app debe seguir
// funcionando (antes un JSON inválido rompía el render y dejaba pantalla blanca).
function leerPerfilGuardado() {
  try {
    const guardado = localStorage.getItem(PERFIL_KEY);
    if (!guardado) return null;

    const perfil = JSON.parse(guardado);
    if (!perfil || typeof perfil !== 'object' || Array.isArray(perfil)) return null;

    return perfil;
  } catch (error) {
    console.warn('[AuthContext] El perfil guardado estaba corrupto; se descarta.', error);
    try {
      localStorage.removeItem(PERFIL_KEY);
    } catch {
      // Si localStorage no está disponible, seguimos sin persistencia.
    }
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(leerPerfilGuardado);

  const login = (userData) => {
    setUserState(userData || null);

    try {
      const perfil = extraerPerfilPersistible(userData);
      if (perfil) {
        localStorage.setItem(PERFIL_KEY, JSON.stringify(perfil));
      } else {
        localStorage.removeItem(PERFIL_KEY);
      }
    } catch (error) {
      console.warn('[AuthContext] No se pudo persistir el perfil:', error);
    }
  };

  const logout = () => {
    setUserState(null);
    try {
      localStorage.removeItem(PERFIL_KEY);
    } catch (error) {
      console.warn('[AuthContext] No se pudo limpiar el perfil guardado:', error);
    }
  };

  const value = {
    user,
    setUser: login,
    logout,
    isLoadingAuth: false
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}