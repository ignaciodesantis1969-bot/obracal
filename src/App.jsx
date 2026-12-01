// src/App.jsx
import React, { useState, useEffect, lazy, Suspense } from 'react';
import 'leaflet/dist/leaflet.css';
import { Toaster } from 'react-hot-toast';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClientInstance } from '@/lib/query-client';
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import { onAuthStateChanged, signOut } from "firebase/auth";
import { ShieldOff } from 'lucide-react';
import { auth, db } from "./firebase";
import { collection, query, where, getDocs } from "firebase/firestore";

// Layout y Auth
import Layout from '@/components/Layout';
import RequirePermiso from '@/components/RequirePermiso';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider } from '@/lib/AuthContext';
import { useAuth } from '@/hooks/useAuth';
import { tienePermiso } from '@/lib/permissions';

// Pages con Lazy Loading
const Login = lazy(() => import('@/pages/Login'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Clientes = lazy(() => import('@/pages/Clientes'));
const Proveedores = lazy(() => import('@/pages/Proveedores'));
const Obras = lazy(() => import('@/pages/Obras'));
const Insumos = lazy(() => import('@/pages/Insumos'));
const Presupuestos = lazy(() => import('@/pages/Presupuestos'));
const PresupuestoDetalle = lazy(() => import('@/pages/PresupuestoDetalle'));
const Planificacion = lazy(() => import('@/pages/Planificacion'));
const Rrhh = lazy(() => import('@/pages/Rrhh'));
const Asistencias = lazy(() => import('@/pages/Asistencias'));
const Inventario = lazy(() => import('@/pages/Inventario')); // 🔑 Import agregado
const Compras = lazy(() => import('@/pages/Compras'));
const Tesoreria = lazy(() => import('@/pages/Tesoreria'));
const Reportes = lazy(() => import('@/pages/ReportesPage'));
const Usuarios = lazy(() => import('@/pages/Usuarios'));
const TareasTemplate = lazy(() => import('@/pages/TareasTemplate'));
const ContratosMantenimiento = lazy(() => import('@/pages/ContratosMantenimiento'));

// 🔑 Normaliza el campo "activo"/"estado" del perfil a booleano.
// Devuelve undefined cuando el dato no existe, para NO bloquear cuentas viejas
// que nunca tuvieron el campo cargado.
const normalizarActivo = (data) => {
  const valor = data?.activo ?? data?.Activo ?? data?.estado ?? data?.Estado;
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'number') return valor !== 0;

  const texto = String(valor).trim().toLowerCase();
  if (['false', '0', 'inactivo', 'inactiva', 'deshabilitado', 'deshabilitada', 'baja', 'no'].includes(texto)) {
    return false;
  }
  if (['true', '1', 'activo', 'activa', 'habilitado', 'habilitada', 'alta', 'si', 'sí'].includes(texto)) {
    return true;
  }
  return undefined;
};

const perfilDesdeDoc = (docSnapshot) => {
  const data = docSnapshot.data() || {};
  return {
    firestoreId: data?.id !== undefined ? String(data.id) : docSnapshot.id,
    nombre: data?.nombre || data?.Nombre || null,
    role: data?.role || data?.rol || null,
    activo: normalizarActivo(data),
  };
};

const buscarPerfilUsuario = async (emailLimpio) => {
  const ref = collection(db, 'usuarios');
  const q = query(ref, where('email', '==', emailLimpio));
  const snapshot = await getDocs(q);

  if (!snapshot.empty) return perfilDesdeDoc(snapshot.docs[0]);

  // Fallback: algunos documentos guardan el email con mayúsculas o espacios y
  // Firestore no permite búsquedas case-insensitive.
  const snapshotTodos = await getDocs(ref);
  const match = snapshotTodos.docs.find(
    (d) => String(d.data()?.email || '').trim().toLowerCase() === emailLimpio
  );
  return match ? perfilDesdeDoc(match) : null;
};

// Consultas en curso: evita repetir la misma lectura si el listener de auth
// dispara varias veces seguidas (no cachea resultados viejos).
const perfilesEnCurso = new Map();

// 🔑 Lee el perfil (nombre + rol + firestoreId + activo) desde Firestore.
const cargarPerfilUsuario = async (emailFirebase) => {
  try {
    const emailLimpio = String(emailFirebase || '').trim().toLowerCase();
    if (!emailLimpio) return null;

    if (perfilesEnCurso.has(emailLimpio)) return await perfilesEnCurso.get(emailLimpio);

    const promesa = buscarPerfilUsuario(emailLimpio);
    perfilesEnCurso.set(emailLimpio, promesa);
    try {
      return await promesa;
    } finally {
      perfilesEnCurso.delete(emailLimpio);
    }
  } catch (error) {
    console.error('[App] Error al leer perfil de Firestore:', error);
    return null;
  }
};

const FallbackCarga = ({ texto = 'Cargando...' }) => (
  <div className="min-h-screen bg-[#070e1b] flex items-center justify-center text-white font-medium">
    {texto}
  </div>
);

// 🔑 Rutas públicas: login + recuperación de contraseña.
// El link que envía Firebase abre /reset-password?oobCode=..., por eso estas
// rutas deben existir (antes no estaban registradas y se mostraba el login).
const RutasPublicas = () => (
  <Suspense fallback={<FallbackCarga texto="Cargando..." />}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      {/* Sin sesión, cualquier otra ruta muestra el login (igual que antes). */}
      <Route path="*" element={<Login />} />
    </Routes>
  </Suspense>
);

const AuthenticatedApp = () => {
  const { user, setUser } = useAuth();
  const location = useLocation();
  const [loadingSession, setLoadingSession] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        let rolFinal = 'operador';
        let nombreFinal = String(firebaseUser.email || '').split('@')[0] || 'usuario';
        let firestoreIdFinal = null;
        const emailFirebase = String(firebaseUser.email || '').trim().toLowerCase();

       
        const perfil = await cargarPerfilUsuario(emailFirebase);

        if (perfil) {
          if (perfil.nombre) nombreFinal = perfil.nombre;
          if (perfil.firestoreId) firestoreIdFinal = perfil.firestoreId;
          if (perfil.role) {
            rolFinal = String(perfil.role).toLowerCase().trim();
          }
        }

        setUser({
          ...firebaseUser,
          firestoreId: firestoreIdFinal,
          nombre: nombreFinal,
          role: rolFinal,
          rol: rolFinal,
          // 🔑 RequirePermiso usa este campo para bloquear cuentas deshabilitadas.
          activo: perfil ? perfil.activo : undefined,
        });
      } else {
        setUser(null);
      }
      setLoadingSession(false);
    });

    return () => unsubscribe();
  }, [setUser]);

  if (loadingSession) {
    return <FallbackCarga texto="Cargando sistema GI-MO..." />;
  }

  // 🔑 Sin sesión → rutas públicas. Con sesión, el link de reseteo también debe
  // poder abrirse (el correo suele abrirse en el mismo navegador logueado).
  const esRutaPublica =
    location.pathname === '/login' ||
    location.pathname === '/forgot-password' ||
    location.pathname === '/reset-password';

  if (!user || location.pathname === '/reset-password') {
    return <RutasPublicas />;
  }

  if (esRutaPublica) {
    return <Navigate to="/" replace />;
  }

  // 🔑 Bloqueo centralizado: si el perfil de Firestore marca la cuenta como
  // inactiva, no se renderiza ningún módulo (RequirePermiso además lo valida).
  if (user.activo === false) {
    return (
      <div className="min-h-screen bg-[#070e1b] flex flex-col items-center justify-center gap-3 px-6 text-center">
        <ShieldOff className="w-14 h-14 text-red-400" />
        <p className="text-xl font-bold text-white">Cuenta deshabilitada</p>
        <p className="text-sm text-slate-400 max-w-md">
          Tu cuenta fue deshabilitada. Contactá al administrador del sistema.
        </p>
        <button
          type="button"
          onClick={() => signOut(auth)}
          className="mt-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-sm cursor-pointer transition-colors"
        >
          Cerrar sesión
        </button>
      </div>
    );
  }

  const userRole = String(user.role || user.rol || '').toLowerCase().trim().replace(/-/g, '_');
  const esOperadorEstandar = userRole === 'operador' || userRole === 'operator';
  const esOperadorII = userRole === 'operador_ii' || userRole === 'operadorii' || userRole === 'operador2' || userRole === 'operador ii';

  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#070e1b] flex items-center justify-center text-white font-medium">
        Cargando módulo...
      </div>
    }>
      <Routes>
        <Route element={<Layout />}>
          {esOperadorEstandar ? (
            <Route path="*" element={<Reportes currentUser={user} userRole={userRole} esOperador={true} esOperadorII={false} />} />
          ) : esOperadorII ? (
            <>
              <Route path="/" element={<Navigate to="/reportes" replace />} />
              <Route path="/reportes" element={<Reportes currentUser={user} userRole={userRole} esOperador={false} esOperadorII={true} />} />
              <Route path="/insumos" element={<RequirePermiso modulo="insumos"><Insumos /></RequirePermiso>} />
              <Route path="*" element={<Navigate to="/reportes" replace />} />
            </>
          ) : (
            <>
              <Route
                path="/"
                element={
                  tienePermiso(user, 'dashboard')
                    ? <Dashboard />
                    : <Navigate to="/planificacion/inicio" replace />
                }
              />
              <Route path="/clientes" element={<RequirePermiso modulo="clientes"><Clientes /></RequirePermiso>} />
              <Route path="/proveedores" element={<RequirePermiso modulo="proveedores"><Proveedores /></RequirePermiso>} />
              <Route path="/obras" element={<RequirePermiso modulo="obras"><Obras /></RequirePermiso>} />
              <Route path="/insumos" element={<RequirePermiso modulo="insumos"><Insumos /></RequirePermiso>} />
              <Route path="/presupuestos" element={<RequirePermiso modulo="presupuestos"><Presupuestos /></RequirePermiso>} />
              <Route path="/presupuestos/:id" element={<PresupuestoDetalle />} />
              <Route path="/planificacion/*" element={<RequirePermiso modulo="planificacion"><Planificacion /></RequirePermiso>} />
              <Route path="/rrhh" element={<RequirePermiso modulo="rrhh"><Rrhh /></RequirePermiso>} />
              <Route path="/asistencias" element={<RequirePermiso modulo="rrhh"><Asistencias /></RequirePermiso>} />
              
              {/* 🔑 RUTA DE INVENTARIO (AHORA ADENTRO DEL LAYOUT) */}
              <Route path="/inventario" element={<RequirePermiso modulo="obras"><Inventario /></RequirePermiso>} />
              
              <Route path="/compras" element={<RequirePermiso modulo="compras"><Compras /></RequirePermiso>} />
              <Route path="/tesoreria" element={<RequirePermiso modulo="tesoreria"><Tesoreria /></RequirePermiso>} />
              <Route path="/reportes" element={<Reportes currentUser={user} userRole={userRole} esOperador={false} esOperadorII={false} />} />
              <Route path="/contratos-mantenimiento" element={<RequirePermiso modulo="contratos_mantenimiento"><ContratosMantenimiento /></RequirePermiso>} />
              <Route path="/usuarios" element={<RequirePermiso modulo="usuarios"><Usuarios /></RequirePermiso>} />
              <Route path="/tareas-template" element={<RequirePermiso modulo="presupuestos"><TareasTemplate /></RequirePermiso>} />
            </>
          )}
        </Route>
        <Route path="*" element={<PageNotFound />} />
      </Routes>
    </Suspense>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <style>{`
        .leaflet-container {
          z-index: 0 !important;
        }
      `}</style>

      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <AuthenticatedApp />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  );
}