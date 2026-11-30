"use client";

import { useEffect, useState } from "react";
import { Card, smallButtonClass } from "@/components/ui";
import { resolveClip, type PlayableClip } from "@/lib/repository";
import type { ClipItem } from "@/lib/types";

const REASONS: Record<string, string> = {
  ayuda: "Petición de ayuda",
  alerta_brusca: "Movimiento brusco",
  obstaculo: "Obstáculo",
  cambio_entorno: "Cambio de entorno",
  anotacion: "Anotación",
};

export function reasonLabel(reason: string): string {
  return REASONS[reason] ?? reason;
}

/** Reproductor accesible: solo descarga el clip cuando se pulsa el botón. */
export function ClipPlayer({
  clipRef,
  label,
}: {
  clipRef: { id?: string; remotePath?: string | null; url?: string };
  label: string;
}) {
  const [clip, setClip] = useState<PlayableClip | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => clip?.revoke?.();
  }, [clip]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const playable = await resolveClip(clipRef);
      if (!playable) setError("El clip no está disponible en este dispositivo ni en la nube.");
      else setClip(playable);
    } catch {
      setError("No se pudo cargar el clip.");
    } finally {
      setLoading(false);
    }
  };

  if (clip) {
    return (
      <video
        src={clip.url}
        controls
        autoPlay
        playsInline
        aria-label={`Reproductor: ${label}`}
        className="mt-2 w-full rounded-xl border-2 border-yellow-300 bg-black"
      />
    );
  }
  return (
    <div className="mt-2">
      <button type="button" onClick={() => void load()} disabled={loading} className={smallButtonClass} aria-label={`Reproducir clip: ${label}`}>
        {loading ? "Cargando…" : "▶ Reproducir clip"}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-lg font-semibold text-white">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function ClipsTab({ clips }: { clips: ClipItem[] }) {
  return (
    <Card title="Clips de eventos guardados" id="clips-title">
      <p className="mb-3 text-lg text-zinc-200">
        Solo se graban 10 segundos cuando la persona pide ayuda o se detecta un movimiento brusco.
      </p>
      {clips.length === 0 ? (
        <p className="text-xl">Aún no hay clips guardados.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {clips.map((c) => {
            const label = `${reasonLabel(c.reason)}, ${new Date(c.createdAt).toLocaleString("es")}`;
            return (
              <li key={c.id} className="rounded-xl border-2 border-zinc-500 p-3">
                <p className="text-xl font-bold text-white">{reasonLabel(c.reason)}</p>
                <p className="text-lg text-zinc-200">
                  {new Date(c.createdAt).toLocaleString("es")} · {c.localAvailable ? "En este dispositivo" : "En la nube"}
                  {c.remotePath ? " · Respaldado" : ""}
                </p>
                <ClipPlayer clipRef={{ id: c.id, remotePath: c.remotePath }} label={label} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
