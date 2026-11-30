"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Card, inputClass, smallButtonClass, BigButton } from "@/components/ui";
import { ClipPlayer } from "@/components/tutor/ClipsTab";
import { clipRefFromAnnotation, clipRefToAnnotationUrl, type NewAnnotation } from "@/lib/repository";
import type { Annotation, ClipItem, LatLng } from "@/lib/types";

interface Props {
  annotations: Annotation[];
  clips: ClipItem[];
  prefill: LatLng | null;
  onAdd: (input: NewAnnotation) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export default function AnnotationsTab({ annotations, clips, prefill, onAdd, onDelete }: Props) {
  const [message, setMessage] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [radius, setRadius] = useState("25");
  const [clipId, setClipId] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (prefill) {
      setLat(prefill.lat.toFixed(6));
      setLng(prefill.lng.toFixed(6));
      setStatus("Coordenadas cargadas desde el recorrido.");
    }
  }, [prefill]);

  const useMyLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("Este dispositivo no ofrece geolocalización.");
      return;
    }
    setStatus("Obteniendo ubicación…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(6));
        setLng(p.coords.longitude.toFixed(6));
        setStatus(`Ubicación actual cargada, precisión ${Math.round(p.coords.accuracy)} metros.`);
      },
      () => setStatus("No se pudo obtener la ubicación. Revise los permisos."),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const latitude = Number(lat);
    const longitude = Number(lng);
    const radius_m = Number(radius);
    if (!message.trim()) return setStatus("Escriba el mensaje de advertencia.");
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return setStatus("Latitud no válida (-90 a 90).");
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return setStatus("Longitud no válida (-180 a 180).");
    if (!Number.isFinite(radius_m) || radius_m < 5 || radius_m > 500) return setStatus("El radio debe estar entre 5 y 500 metros.");
    const clip = clips.find((c) => c.id === clipId);
    setSaving(true);
    try {
      await onAdd({
        latitude,
        longitude,
        radius_m,
        message: message.trim().slice(0, 280),
        clip_url: clip ? clipRefToAnnotationUrl(clip) : null,
      });
      setMessage("");
      setClipId("");
      setStatus("Anotación guardada. La app la leerá en voz alta cuando la persona pase cerca.");
    } catch (err) {
      setStatus(err instanceof Error ? `Error: ${err.message}` : "No se pudo guardar la anotación.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card title="Nueva anotación geolocalizada" id="ann-new">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <label className="text-xl font-bold" htmlFor="ann-msg">
            Mensaje de advertencia
          </label>
          <textarea
            id="ann-msg"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={280}
            rows={3}
            placeholder="Ej.: Grada rota en esta esquina"
            className={inputClass}
          />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xl font-bold" htmlFor="ann-lat">
                Latitud
              </label>
              <input id="ann-lat" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="text-xl font-bold" htmlFor="ann-lng">
                Longitud
              </label>
              <input id="ann-lng" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} className={inputClass} />
            </div>
          </div>
          <button type="button" onClick={useMyLocation} className={smallButtonClass}>
            📍 Usar mi ubicación actual
          </button>
          <label className="text-xl font-bold" htmlFor="ann-radius">
            Radio de aviso (metros)
          </label>
          <input id="ann-radius" inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} className={inputClass} />
          <label className="text-xl font-bold" htmlFor="ann-clip">
            Clip asociado (opcional)
          </label>
          <select id="ann-clip" value={clipId} onChange={(e) => setClipId(e.target.value)} className={inputClass}>
            <option value="">Sin clip</option>
            {clips.map((c) => (
              <option key={c.id} value={c.id}>
                {new Date(c.createdAt).toLocaleString("es")} — {c.reason}
              </option>
            ))}
          </select>
          <BigButton type="submit" variant="primary" disabled={saving}>
            {saving ? "Guardando…" : "Guardar anotación"}
          </BigButton>
          <p role="status" aria-live="polite" className="min-h-[1.5rem] text-lg font-semibold text-yellow-300">
            {status}
          </p>
        </form>
      </Card>

      <Card title={`Anotaciones (${annotations.length})`} id="ann-list">
        {annotations.length === 0 ? (
          <p className="text-xl">No hay anotaciones todavía.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {annotations.map((a) => (
              <li key={a.id} className="rounded-xl border-2 border-zinc-500 p-3">
                <p className="text-xl font-bold text-white">{a.message}</p>
                <p className="text-lg text-zinc-200">
                  {a.latitude.toFixed(5)}, {a.longitude.toFixed(5)} · radio {a.radius_m} m
                </p>
                {a.clip_url ? <ClipPlayer clipRef={clipRefFromAnnotation(a.clip_url)} label={`anotación ${a.message}`} /> : null}
                <button
                  type="button"
                  onClick={() => void onDelete(a.id)}
                  aria-label={`Eliminar anotación: ${a.message}`}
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
