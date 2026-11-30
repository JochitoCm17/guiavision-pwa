"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import AnnotationsTab from "@/components/tutor/AnnotationsTab";
import ClipsTab from "@/components/tutor/ClipsTab";
import RoutesTab from "@/components/tutor/RoutesTab";
import SettingsTab from "@/components/tutor/SettingsTab";
import TripsTab from "@/components/tutor/TripsTab";
import { Card, inputClass, linkButtonClass, smallButtonClass } from "@/components/ui";
import {
  addAnnotation,
  addRoute,
  deleteAnnotation,
  deleteRoute,
  initSession,
  linkWithCode,
  listAnnotations,
  listClipItems,
  listLinkedUsers,
  listRoutes,
  listTrips,
  loadProfile,
  saveProfile,
  type LinkedUser,
  type NewAnnotation,
  type NewRoute,
  type Session,
} from "@/lib/repository";
import type { Annotation, ClipItem, LatLng, Profile, SavedRoute, TripLog } from "@/lib/types";

type Tab = "anotaciones" | "recorridos" | "clips" | "rutas" | "ajustes";

const TABS: { id: Tab; label: string }[] = [
  { id: "anotaciones", label: "Anotaciones" },
  { id: "recorridos", label: "Recorridos" },
  { id: "clips", label: "Clips" },
  { id: "rutas", label: "Rutas" },
  { id: "ajustes", label: "Ajustes" },
];

export default function TutorPanel() {
  const [session, setSession] = useState<Session | null>(null);
  const [linked, setLinked] = useState<LinkedUser[]>([]);
  const [target, setTarget] = useState<string>("");
  const [tab, setTab] = useState<Tab>("anotaciones");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [code, setCode] = useState("");

  const [profile, setProfile] = useState<Profile | null>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [trips, setTrips] = useState<TripLog[]>([]);
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [prefill, setPrefill] = useState<LatLng | null>(null);

  const loadAll = useCallback(async (s: Session, t: string) => {
    setLoading(true);
    const [p, a, tr, r] = await Promise.all([
      loadProfile(s, t),
      listAnnotations(s, t),
      listTrips(s, t),
      listRoutes(s, t),
    ]);
    setProfile(p);
    setAnnotations(a);
    setTrips(tr);
    setRoutes(r);
    setClips(await listClipItems(s, t, tr));
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await initSession();
      if (cancelled) return;
      setSession(s);
      setTarget(s.userId);
      setLinked(await listLinkedUsers(s));
      await loadAll(s, s.userId);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const changeTarget = async (id: string) => {
    if (!session) return;
    setTarget(id);
    await loadAll(session, id);
    setNotice(id === session.userId ? "Mostrando su propio perfil." : "Mostrando el perfil vinculado.");
  };

  const link = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !code.trim()) return;
    try {
      const id = await linkWithCode(session, code);
      const users = await listLinkedUsers(session);
      setLinked(users);
      setCode("");
      setNotice("Vinculación completada.");
      await changeTarget(id);
    } catch (err) {
      setNotice(err instanceof Error ? `Error: ${err.message}` : "No se pudo vincular.");
    }
  };

  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      setNotice(ok);
    } catch (err) {
      setNotice(err instanceof Error ? `Error: ${err.message}` : "Ocurrió un error.");
      throw err;
    }
  };

  const handleAddAnnotation = async (input: NewAnnotation) => {
    if (!session) return;
    await run(async () => {
      const created = await addAnnotation(session, target, input);
      setAnnotations((prev) => [created, ...prev]);
    }, "Anotación guardada.");
  };

  const handleDeleteAnnotation = async (id: string) => {
    if (!session) return;
    await run(async () => {
      await deleteAnnotation(session, target, id);
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
    }, "Anotación eliminada.").catch(() => undefined);
  };

  const handleAddRoute = async (input: NewRoute) => {
    if (!session) return;
    await run(async () => {
      const created = await addRoute(session, target, input);
      setRoutes((prev) => [created, ...prev]);
    }, "Ruta guardada.");
  };

  const handleDeleteRoute = async (id: string) => {
    if (!session) return;
    await run(async () => {
      await deleteRoute(session, target, id);
      setRoutes((prev) => prev.filter((r) => r.id !== id));
    }, "Ruta eliminada.").catch(() => undefined);
  };

  const handleSaveProfile = async (patch: Parameters<typeof saveProfile>[2]) => {
    if (!session) return;
    await run(async () => {
      setProfile(await saveProfile(session, target, patch));
    }, "Preferencias guardadas.");
  };

  const isOwn = session ? target === session.userId : true;

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-4 bg-black p-4 pb-12 text-white">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-black text-yellow-300">Modo Tutor / Familiar</h1>
        <Link href="/" className={linkButtonClass("primary")} aria-label="Volver a la guía de movilidad">
          Volver a la guía
        </Link>
      </header>

      <div role="status" aria-live="polite" className="min-h-[1.75rem] text-xl font-bold text-yellow-300">
        {notice}
      </div>

      <Card title="Conexión y perfil" id="conn-title">
        <p className="text-lg">
          {session?.remote
            ? "Conectado a Supabase: los datos se sincronizan en la nube."
            : "Modo local: los datos se guardan solo en este dispositivo (configure Supabase para sincronizar con un tutor)."}
        </p>
        {session?.remote ? (
          <div className="mt-3 flex flex-col gap-3">
            {profile && isOwn ? (
              <p className="text-xl">
                Su código para que un tutor se vincule: <strong className="text-2xl tracking-widest text-yellow-300">{profile.pair_code}</strong>
              </p>
            ) : null}
            <label htmlFor="target" className="text-xl font-bold">
              Perfil que se gestiona
            </label>
            <select id="target" value={target} onChange={(e) => void changeTarget(e.target.value)} className={inputClass}>
              <option value={session.userId}>Mi perfil</option>
              {linked.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.display_name ?? `Persona vinculada ${u.pair_code ?? ""}`}
                </option>
              ))}
            </select>
            <form onSubmit={(e) => void link(e)} className="flex flex-col gap-3">
              <label htmlFor="code" className="text-xl font-bold">
                Vincular como tutor con un código
              </label>
              <input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={12}
                autoCapitalize="characters"
                placeholder="Ej.: A1B2C3"
                className={inputClass}
              />
              <button type="submit" className={smallButtonClass}>
                Vincular
              </button>
            </form>
          </div>
        ) : null}
      </Card>

      <div role="tablist" aria-label="Secciones del panel" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`min-h-[64px] rounded-xl border-4 px-2 text-lg font-extrabold ${
              tab === t.id ? "border-yellow-300 bg-yellow-300 text-black" : "border-white bg-black text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0}>
        {loading ? (
          <p className="text-xl font-bold">Cargando datos…</p>
        ) : tab === "anotaciones" ? (
          <AnnotationsTab
            annotations={annotations}
            clips={clips}
            prefill={prefill}
            onAdd={handleAddAnnotation}
            onDelete={handleDeleteAnnotation}
          />
        ) : tab === "recorridos" ? (
          <TripsTab
            trips={trips}
            onCreateAnnotationAt={(pos) => {
              setPrefill({ ...pos });
              setTab("anotaciones");
            }}
          />
        ) : tab === "clips" ? (
          <ClipsTab clips={clips} />
        ) : tab === "rutas" ? (
          <RoutesTab routes={routes} onAdd={handleAddRoute} onDelete={handleDeleteRoute} />
        ) : (
          <SettingsTab profile={profile} onSave={handleSaveProfile} />
        )}
      </div>
    </main>
  );
}
