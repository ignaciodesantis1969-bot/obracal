import React, { useEffect, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { auth } from "@/firebase";
import { confirmPasswordReset, verifyPasswordResetCode } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Lock, Loader2, AlertTriangle, CheckCircle2 } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

const LARGO_MINIMO = 6;

const MENSAJES_CODIGO = {
  "auth/expired-action-code": "El enlace de recuperación expiró. Pedí uno nuevo.",
  "auth/invalid-action-code": "El enlace de recuperación no es válido o ya fue usado.",
  "auth/user-disabled": "La cuenta está deshabilitada. Contactá al administrador.",
  "auth/user-not-found": "No existe una cuenta asociada a este enlace.",
};

const MENSAJES_RESET = {
  "auth/weak-password": `La contraseña debe tener al menos ${LARGO_MINIMO} caracteres.`,
  "auth/expired-action-code": "El enlace de recuperación expiró. Pedí uno nuevo.",
  "auth/invalid-action-code": "El enlace de recuperación no es válido o ya fue usado.",
  "auth/network-request-failed": "Sin conexión. Revisá tu internet e intentá de nuevo.",
};

const mensajeCodigo = (err) =>
  MENSAJES_CODIGO[err?.code] || "No pudimos validar el enlace. Pedí uno nuevo.";

const mensajeReset = (err) =>
  MENSAJES_RESET[err?.code] || err?.message || "No pudimos actualizar la contraseña.";

const EnlaceInvalido = ({ mensaje }) => (
  <AuthLayout
    icon={AlertTriangle}
    title="Enlace inválido"
    subtitle="Este enlace de recuperación no es válido o expiró"
    footer={
      <Link to="/forgot-password" className="text-amber-600 font-medium hover:underline">
        Pedir un enlace nuevo
      </Link>
    }
  >
    <p className="text-sm text-slate-600 text-center">{mensaje}</p>
  </AuthLayout>
);

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Firebase envía el código en el parámetro 'oobCode'
  const oobCode = searchParams.get("oobCode");

  const [verificando, setVerificando] = useState(Boolean(oobCode));
  const [codigoValido, setCodigoValido] = useState(false);
  const [errorCodigo, setErrorCodigo] = useState("");
  const [emailCuenta, setEmailCuenta] = useState("");

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [listo, setListo] = useState(false);

  // 🔑 Validamos el código ANTES de mostrar el formulario, así evitamos que el
  // usuario escriba una contraseña nueva para un link vencido.
  useEffect(() => {
    let activo = true;

    if (!oobCode) {
      setVerificando(false);
      setCodigoValido(false);
      return undefined;
    }

    setVerificando(true);
    (async () => {
      try {
        const email = await verifyPasswordResetCode(auth, oobCode);
        if (!activo) return;
        setEmailCuenta(String(email || ""));
        setCodigoValido(true);
      } catch (err) {
        if (!activo) return;
        console.error("Error al verificar el código de reseteo:", err);
        setErrorCodigo(mensajeCodigo(err));
        setCodigoValido(false);
      } finally {
        if (activo) setVerificando(false);
      }
    })();

    return () => {
      activo = false;
    };
  }, [oobCode]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (newPassword.length < LARGO_MINIMO) {
      setError(`La contraseña debe tener al menos ${LARGO_MINIMO} caracteres.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setLoading(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setListo(true);
    } catch (err) {
      console.error("Error al resetear la contraseña:", err);
      setError(mensajeReset(err));
    } finally {
      setLoading(false);
    }
  };

  if (!oobCode) {
    return <EnlaceInvalido mensaje="El enlace no incluye el código de recuperación." />;
  }

  if (verificando) {
    return (
      <AuthLayout icon={Lock} title="Verificando enlace" subtitle="Un momento por favor...">
        <div className="flex justify-center py-6">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </div>
      </AuthLayout>
    );
  }

  if (!codigoValido) {
    return <EnlaceInvalido mensaje={errorCodigo} />;
  }

  if (listo) {
    return (
      <AuthLayout
        icon={CheckCircle2}
        title="Contraseña actualizada"
        subtitle="Ya podés ingresar con tu nueva contraseña"
      >
        <Button
          type="button"
          className="w-full h-12 font-medium"
          onClick={() => navigate("/login", { replace: true })}
        >
          Ir al inicio de sesión
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={Lock}
      title="Nueva contraseña"
      subtitle={emailCuenta ? `Definí la contraseña de ${emailCuenta}` : "Ingresá tu nueva contraseña"}
      footer={
        <Link to="/login" className="text-amber-600 font-medium hover:underline">
          Volver al inicio de sesión
        </Link>
      }
    >
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="password">Nueva contraseña</Label>
          <div className="relative">
            <Lock
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              autoFocus
              minLength={LARGO_MINIMO}
              placeholder="••••••••"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="pl-10 h-12"
              required
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirm">Repetir contraseña</Label>
          <div className="relative">
            <Lock
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              minLength={LARGO_MINIMO}
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="pl-10 h-12"
              required
            />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">Mínimo {LARGO_MINIMO} caracteres.</p>

        <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Guardando...
            </>
          ) : (
            "Cambiar contraseña"
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}
