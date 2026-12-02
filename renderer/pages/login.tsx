import React from "react";
import Head from "next/head";
import Image from "next/image";
import { useRouter } from "next/router";
import { Eye, EyeOff } from "lucide-react";
import ThemeToggle from "../components/ThemeToggle";
import LicenciaPanel, { textoPrueba, useLicencia } from "../components/LicenciaPanel";
import apiFetch from "../lib/api";

const campo = "mt-1 w-full rounded-xl border border-line bg-surface px-4 py-3 text-lg font-normal text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/20";
const boton = "w-full rounded-xl bg-brand px-4 py-4 text-lg font-bold text-white hover:bg-brand-hover focus:outline-none focus:ring-4 focus:ring-brand/30 disabled:opacity-60";

// Fecha y hora del mostrador. Se calcula solo en el navegador para no desfasar el HTML exportado.
function Reloj() {
  const [ahora, setAhora] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setAhora(new Date());
    const t = setInterval(() => setAhora(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!ahora) return <div className="h-24" />;
  return (
    <div className="h-24">
      <p className="text-6xl font-bold leading-none tabular-nums">
        {ahora.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
      </p>
      <p className="mt-2 text-lg first-letter:uppercase">
        {ahora.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}
      </p>
    </div>
  );
}

export default function HomePage() {
  const [showPassword, setShowPassword] = React.useState(false);
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [usuario, setUsuario] = React.useState("");
  const [password, setPassword] = React.useState("");
  // Usuario que entró con una clave temporal y debe elegir una nueva antes de continuar
  const [pendiente, setPendiente] = React.useState<any>(null);
  const [nueva, setNueva] = React.useState("");
  const [confirmar, setConfirmar] = React.useState("");
  const [mayusculas, setMayusculas] = React.useState(false);
  const [tienda, setTienda] = React.useState<any>(null);
  const [licencia, setLicencia] = useLicencia();
  const [activando, setActivando] = React.useState(false);

  // Datos públicos de la tienda (disponibles sin sesión)
  React.useEffect(() => {
    apiFetch("/api/auth/store").then((r) => { if (r.ok) setTienda(r.data); }).catch(() => {});
  }, []);

  const revisarMayusculas = (e: React.KeyboardEvent) => setMayusculas(e.getModifierState("CapsLock"));

  function completarLogin(data: any) {
    if (data && data.debe_cambiar_password) {
      setPendiente(data);
      setError(null);
      return;
    }
    window.localStorage.setItem("jabemUser", JSON.stringify(data));
    router.push("/menuPrincipal");
  }

  async function handleCambio(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (nueva !== confirmar) { setError("Las contraseñas no coinciden"); return; }
    setLoading(true);
    try {
      const resp = await apiFetch('/api/auth/cambiar-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: pendiente.usuario, actual: password, nueva }),
      });
      if (!resp.ok) setError(resp.error || "No se pudo cambiar la contraseña");
      else completarLogin({ ...pendiente, debe_cambiar_password: false });
    } catch (err) {
      setError("Error de red o servidor");
    }
    setLoading(false);
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const isElectron = typeof (window as any).ipc?.invoke === "function";
      if (isElectron) {
        // Producción en Electron: usar IPC (ya expuesto por preload)
        const resp = (await (window as any).ipc.invoke(
          "auth:login",
          { usuario, password }
        )) as { ok: boolean; data?: any; error?: string };
        if (!resp?.ok) {
          setError(resp?.error || "Error de autenticación");
        } else {
          setError(null);
          completarLogin(resp.data);
        }
      } else {
        // Desarrollo con Next server: usar apiFetch wrapper
        const resp = await apiFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usuario, password }),
        });
        if (!resp.ok) {
          setError(resp.error || 'Error de autenticación');
        } else {
          setError(null);
          completarLogin(resp.data);
        }
      }
    } catch (err) {
      setError("Error de red o servidor");
    }
    setLoading(false);
  }

  const avisos = (
    <>
      {mayusculas && <p className="text-sm font-semibold text-yellow-700">Bloq Mayús está activado.</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
    </>
  );

  return (
    <React.Fragment>
      <Head>
        <title>JABEM — Iniciar sesión</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      <div className="grid min-h-screen bg-app md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* Letrero de la tienda */}
        <section className="flex flex-col justify-between gap-6 bg-brand p-8 text-white lg:p-14">
          <p className="text-lg font-semibold">Punto de venta</p>
          <div>
            <h1 className="break-words text-4xl font-bold leading-tight tracking-tight lg:text-6xl">
              {tienda?.nombre_empresa || "JABEM"}
            </h1>
            {tienda?.direccion && <p className="mt-4 text-lg">{tienda.direccion}</p>}
            {tienda?.telefono && <p className="text-lg">Tel. {tienda.telefono}</p>}
          </div>
          <Reloj />
        </section>

        {/* Acceso */}
        <main className="relative flex flex-col items-center justify-center px-6 py-16">
          <ThemeToggle className="absolute right-4 top-4" />
          <div className="w-full max-w-sm">
            <div className="mb-6 flex items-center gap-3">
              <Image src="/images/icono.png" alt="JABEM" width={72} height={54} priority />
              <h2 className="text-2xl font-bold text-ink">{pendiente ? "Cambia tu contraseña" : "Iniciar sesión"}</h2>
            </div>

            {/* Cambio obligatorio de contraseña (clave temporal) */}
            {activando ? (
              <div className="space-y-3">
                <LicenciaPanel licencia={licencia} onCambio={setLicencia} />
                <button type="button" onClick={() => setActivando(false)} className="w-full text-sm font-semibold text-brand-text underline">
                  Volver al inicio de sesión
                </button>
              </div>
            ) : pendiente ? (
              <form onSubmit={handleCambio} className="space-y-4">
                <p className="text-sm text-ink">
                  Hola, <span className="font-semibold">{pendiente.nombre}</span>. Por seguridad debes elegir una contraseña nueva antes de continuar.
                </p>
                <p className="text-sm text-muted">Mínimo 8 caracteres; no uses claves comunes ni tu nombre de usuario.</p>
                <label className="block font-semibold text-ink">
                  Contraseña nueva
                  <input autoFocus type="password" required minLength={8} autoComplete="new-password" value={nueva}
                    onChange={e => setNueva(e.target.value)} onKeyDown={revisarMayusculas} onKeyUp={revisarMayusculas} className={campo} />
                </label>
                <label className="block font-semibold text-ink">
                  Confirma la contraseña nueva
                  <input type="password" required minLength={8} autoComplete="new-password" value={confirmar}
                    onChange={e => setConfirmar(e.target.value)} onKeyDown={revisarMayusculas} onKeyUp={revisarMayusculas} className={campo} />
                </label>
                {avisos}
                <button type="submit" disabled={loading} className={boton}>
                  {loading ? "Guardando..." : "Guardar y entrar"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <label className="block font-semibold text-ink">
                  Usuario
                  <input name="usuario" type="text" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false}
                    value={usuario} onChange={e => setUsuario(e.target.value)} className={campo} />
                </label>

                <div>
                  <label className="block font-semibold text-ink" htmlFor="password">Contraseña</label>
                  <div className="relative">
                    <input id="password" name="password" type={showPassword ? "text" : "password"} required autoComplete="current-password"
                      value={password} onChange={e => setPassword(e.target.value)} onKeyDown={revisarMayusculas} onKeyUp={revisarMayusculas}
                      className={`${campo} pr-14`} />
                    <button type="button" aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"} onClick={() => setShowPassword((v) => !v)}
                      className="absolute bottom-1 right-1 top-2 rounded-lg px-3 text-muted hover:bg-surface2 hover:text-ink">
                      {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                    </button>
                  </div>
                </div>

                {avisos}

                <button type="submit" disabled={loading} className={boton}>
                  {loading ? "Ingresando..." : "Entrar"}
                </button>
              </form>
            )}

            {licencia && licencia.tipo !== "activada" && !activando && (
              <button type="button" onClick={() => setActivando(true)}
                className={`mt-4 w-full rounded-lg px-3 py-2 text-sm font-semibold ${licencia.tipo === "vencida" ? "bg-red-50 text-red-700" : "bg-yellow-50 text-yellow-700"}`}>
                {textoPrueba(licencia)}. Activar licencia
              </button>
            )}
          </div>
          <p className="absolute bottom-4 text-xs text-muted">© {new Date().getFullYear()} JABEM</p>
        </main>
      </div>
    </React.Fragment>
  );
}
