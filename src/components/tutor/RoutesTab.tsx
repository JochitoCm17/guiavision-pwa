"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { BigButton, Card, inputClass, smallButtonClass } from "@/components/ui";
import type { NewRoute } from "@/lib/repository";
import type { LatLng, SavedRoute, Waypoint } from "@/lib/types";

interface Props {
  routes: SavedRoute[];
  onAdd: (input: NewRoute) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function currentPosition(): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Sin geolocalización"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error("No se pudo obtener la ubicación")),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}

export default function RoutesTab({ routes, onAdd, onDelete }: Props) {
  const [name, setName] = useState("");
  const [originLabel, setOriginLabel] = useState("");
  const [destLabel, setDestLabel] = useState("");
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [dest, setDest] = useState<LatLng | null>(null);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [status, setStatus] = useState("");

  const capture = async (target: "origin" | "dest" | "waypoint") => {
    setStatus("Obteniendo ubicación…");
    try {
      const pos = await currentPosition();
      if (target === "origin") setOrigin(pos);
      else if (target === "dest") setDest(pos);
      else setWaypoints((w) => [...w, { ...pos, label: `Punto ${w.length + 1}` }]);
      setStatus("Ubicación guardada.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Error de ubicación");
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setStatus("Escriba un nombre para la ruta.");
    try {
      await onAdd({
        name: name.trim(),
        origin_label: originLabel.trim(),
        origin_lat: origin?.lat ?? null,
        origin_lng: origin?.lng ?? null,
        destination_label: destLabel.trim(),
        destination_lat: dest?.lat ?? null,
        destination_lng: dest?.lng ?? null,
        waypoints,
      });
      setName("");
      setOriginLabel("");
      setDestLabel("");
      setOrigin(null);
      setDest(null);
      setWaypoints([]);
      setStatus("Ruta guardada.");
    } catch (err) {
      setStatus(err instanceof Error ? `Error: ${err.message}` : "No se pudo guardar la ruta.");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card title="Nueva ruta habitual" id="route-new">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <label className="text-xl font-bold" htmlFor="route-name">
            Nombre
          </label>
          <input id="route-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Casa a la panadería" className={inputClass} />
          <label className="text-xl font-bold" htmlFor="route-origin">
            Origen
          </label>
          <input id="route-origin" value={originLabel} onChange={(e) => setOriginLabel(e.target.value)} className={inputClass} />
          <button type="button" className={smallButtonClass} onClick={() => void capture("origin")}>
            📍 Origen = mi ubicación {origin ? "(guardada)" : ""}
          </button>
          <label className="text-xl font-bold" htmlFor="route-dest">
            Destino
          </label>
          <input id="route-dest" value={destLabel} onChange={(e) => setDestLabel(e.target.value)} className={inputClass} />
          <button type="button" className={smallButtonClass} onClick={() => void capture("dest")}>
            📍 Destino = mi ubicación {dest ? "(guardada)" : ""}
          </button>
          <button type="button" className={smallButtonClass} onClick={() => void capture("waypoint")}>
            ➕ Añadir punto intermedio aquí ({waypoints.length})
          </button>
          <BigButton type="submit" variant="primary">
            Guardar ruta
          </BigButton>
          <p role="status" aria-live="polite" className="min-h-[1.5rem] text-lg font-semibold text-yellow-300">
            {status}
          </p>
        </form>
      </Card>

      <Card title={`Rutas guardadas (${routes.length})`} id="route-list">
        {routes.length === 0 ? (
          <p className="text-xl">No hay rutas guardadas.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {routes.map((r) => (
              <li key={r.id} className="rounded-xl border-2 border-zinc-500 p-3">
                <p className="text-xl font-bold">{r.name}</p>
                <p className="text-lg text-zinc-200">
                  {r.origin_label || "Origen sin nombre"} → {r.destination_label || "Destino sin nombre"} · {r.waypoints.length} puntos
                  intermedios
                </p>
                <button
                  type="button"
                  onClick={() => void onDelete(r.id)}
                  aria-label={`Eliminar ruta ${r.name}`}
                  className="mt-2 min-h-[56px] rounded-xl border-2 border-white bg-red-800 px-5 text-lg font-bold text-white"
                >
                  Eliminar
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
