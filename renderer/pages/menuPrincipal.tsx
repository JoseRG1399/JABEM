import React, { useEffect, useState } from "react";
import apiFetch from "../lib/api";
import { useRouter } from "next/router";
import Image from "next/image";
import Swal from 'sweetalert2';
import ThemeToggle from "../components/ThemeToggle";
import { Wallet, Receipt, ShoppingCart, Box, Users, BarChart, BookOpenCheck, CopyPlus, PackageOpen, Bolt } from "lucide-react";

// Paleta

// Opciones (6 como en la imagen)
const opciones = [
    { key: "ventas", label: "Ventas", icon: ShoppingCart, path: "/ventas", roles: ["admin", "vendedor"], highlight: true },
    { key: "historial", label: "Historial de ventas", icon: Receipt, path: "/ventas-historial", roles: ["admin", "vendedor"] },
    { key: "caja", label: "Caja y corte", icon: Wallet, path: "/caja", roles: ["admin", "vendedor"] },
    { key: "gestor-productos", label: "Gestor de productos", icon: CopyPlus, path: "/gestor-productos-menu", roles: ["admin"] },
    { key: "inventario", label: "Inventario", icon: Box, path: "/inventario", roles: ["admin"] },
    //{ key: "recepcion", label: "Recepción", icon: PackageOpen, path: "/recepcion", roles: ["admin"] },
    { key: "reportes", label: "Reportes", icon: BarChart, path: "/reportes", roles: ["admin"] },
    { key: "usuarios", label: "Usuarios", icon: Users, path: "/usuarios", roles: ["admin"] },
   // { key: "cortes", label: "Cortes", icon: BookOpenCheck, path: "/cortes", roles: ["admin", "vendedor"] },
     { key: "configuracion", label: "Configuración", icon: Bolt, path: "/config", roles: ["admin"] },
];



type Usuario = { nombre: string; rol: "admin" | "vendedor" };

export default function MenuPrincipal() {
    const router = useRouter();
    const [user, setUser] = useState<Usuario | null>(null);
    const [store, setStore] = useState<{ nombre_empresa: string; direccion?: string; telefono?: string; } | null>(null);

    useEffect(() => {
        const stored = window.localStorage.getItem("jabemUser");
        if (stored) setUser(JSON.parse(stored));
        else router.push("/login");
        // Obtener datos de la tienda
        (async () => {
            try {
                const resp = await apiFetch('/api/auth/store');
                if (resp.ok) setStore(resp.data);
                else setStore(null);
            } catch (e) {
                setStore(null);
            }
        })();
    }, [router]);

    function handleLogout() {
        // Cierra también la sesión en el proceso main
        try { (window as any).ipc?.invoke?.("auth:logout"); } catch (e) { /* ignorar */ }
        window.localStorage.removeItem("jabemUser");
        router.push("/login");
    }

    if (!user) return null;
    // Si no hay datos de la tienda, muestra solo "Menú Principal"

    const visibles = opciones.filter((o) => o.roles.includes(user.rol));

    return (
        <div className="min-h-screen bg-app">
            {/* Titulo de el menu principal */}
            <div className="flex flex-row items-center justify-between">

                <Image
                    src="/images/logo.png"
                    alt="JABEM logo"
                    width={200}
                    height={100}
                    className="mx-auto rounded-xl bg-jabem-navy p-2 shadow-soft"
                    priority
                    onDoubleClick={() => {
                        Swal.fire({
                            title: 'Créditos',
                            html: '<strong>José Ríos</strong> y <strong>Andrés Díaz</strong><br/>Equipo de desarrollo de Jabem software',
                            icon: 'info',
                            confirmButtonText: 'OK'
                        });
                    }}
                />
                <div className="flex flex-row w-3/4 mr-10 bg-surface rounded-full border items-center justify-center">
                    <div className="flex-grow">
                        <h1 className="text-2xl font-bold text-brand-text mb-2 mt-2 text-center">
                            {store?.nombre_empresa ? store.nombre_empresa : "Menú Principal"}
                        </h1>

                        <p className="mb-2 text-center text-muted">Direccion: {store?.direccion} Teléfono: {store?.telefono} </p>
                        <p className="mb-6 text-center text-muted"> Usuario: <span className="font-semibold">{user.nombre}</span> ({user.rol}) </p>
                    </div>

                </div>
            </div>
            <div className="mx-auto max-w-6xl px-6 py-10">
                {/* Grid 3x2 como en la referencia */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 stagger">
                    {visibles.map((opt) => {
                        const isHighlight = Boolean(opt.highlight); // Ventas destacado
                        const base =
                            "aspect-square rounded-xl border shadow-md transition-all select-none flex items-center justify-center";
                        const normal =
                            "bg-surface text-ink border-line hover:-translate-y-1 hover:shadow-lg";
                        const active =
                            "bg-brand text-white border-brand hover:-translate-y-1 hover:shadow-lg hover:brightness-105";
                        return (
                            <button
                                key={opt.key}
                                onClick={() => router.push(opt.path)}
                                className={`${base} ${isHighlight ? active : normal} focus:outline-none focus:ring-4 focus:ring-brand/25`}
                            >
                                <div className="flex flex-col items-center gap-3">
                                    {opt.icon && <opt.icon className="h-6 w-6" />}
                                    {/* Label */}
                                    <span className="text-lg font-semibold tracking-tight">
                                        {opt.label}
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </div>

                {/* Cerrar sesión (abajo) */}
                <div className="mt-8 flex items-center justify-end gap-3">
                    <ThemeToggle />
                    <button
                        onClick={handleLogout}
                        className="px-4 py-2 rounded-lg bg-surface text-ink hover:bg-surface2 border border-line"
                    >
                        Cerrar sesión
                    </button>
                </div>
            </div>
        </div>
    );
}
