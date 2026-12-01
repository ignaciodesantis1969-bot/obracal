import React, { useState } from "react";
import { Link } from "react-router-dom";
import { auth } from "@/firebase";
import { sendPasswordResetEmail } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Mail, ArrowLeft, Loader2 } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

const MENSAJES_ERROR = {
  "auth/invalid-email": "El correo electrónico no tiene un formato válido.",
  "auth/too-many-requests": "Demasiados intentos. Esperá unos minutos e intentá de nuevo.",
  "auth/network-request-failed": "Sin conexión. Revisá tu internet e intentá de nuevo.",
};

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      await sendPasswordResetEmail(auth, email.trim());
      setSent(true);
    } catch (err) {
      console.error("Error al enviar email:", err);
      // 🔑 Si el correo no existe, mostramos el mismo mensaje de éxito para no
      // permitir la enumeración de usuarios. Solo informamos errores propios
      // del formato/conexión.
      if (err?.code === "auth/invalid-email" || err?.code === "auth/network-request-failed") {
        setError(MENSAJES_ERROR[err.code]);
      } else {
        setSent(true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      icon={Mail}
      title="Recuperar contraseña"
      subtitle="Te enviaremos un enlace para restablecerla"
      footer={
        <Link to="/login" className="text-amber-600 font-medium hover:underline">
          <ArrowLeft className="w-3 h-3 inline mr-1" />
          Volver al inicio de sesión
        </Link>
      }
    >
      {sent ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 text-center">
            Si existe una cuenta con ese correo, vas a recibir un enlace para restablecer tu
            contraseña en los próximos minutos.
          </p>
          <p className="text-xs text-muted-foreground text-center">
            Revisá también la carpeta de spam.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Correo electrónico</Label>
            <div className="relative">
              <Mail
                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                placeholder="ejemplo@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 h-12"
                required
              />
            </div>
          </div>

          <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Enviando...
              </>
            ) : (
              "Enviar enlace"
            )}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
