"use client";

import { useState } from "react";
import { Card, smallButtonClass } from "@/components/ui";
import { ClipPlayer, reasonLabel } from "@/components/tutor/ClipsTab";
import { formatDistance, formatDuration, projectPoints } from "@/lib/geo";
import type { LatLng, TripLog } from "@/lib/types";

const W = 320;
const H = 240;

function TraceMap({ trip }: { trip: TripLog }) {
  const eventsWithPos = trip.events.filter((e) => typeof e.lat === "number" && typeof e.lng === "number");
  const all: LatLng[] = [
    ...trip.trace,
    ...eventsWithPos.map((e) => ({ lat: e.lat as number, lng: e.lng as number })),
  ];
  const projected = projectPoints(all, W, H);
  const tracePts = projected.slice(0, trip.trace.length);
  const eventPts = projected.slice(trip.trace.length);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Mapa esquemático del recorrido con ${trip.trace.length} puntos y ${trip.events.length} eventos. Distancia ${formatDistance(trip.distance_m)}.`}
      className="w-full rounded-xl border-2 border-zinc-500 bg-black"
    >
      {tracePts.length > 1 ? (
        <polyline
          points={tracePts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
          fill="none"
          stroke="#fde047"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ) : null}
      {tracePts.length > 0 ? (
        <>
          <circle cx={tracePts[0].x} cy={tracePts[0].y} r="9" fill="#000" stroke="#fff" strokeWidth="3" />
          <text x={tracePts[0].x} y={tracePts[0].y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff">
            I
          </text>
          {tracePts.length > 1 ? (
            <>
              <circle cx={tracePts[tracePts.length - 1].x} cy={tracePts[tracePts.length - 1].y} r="9" fill="#fde047" />
              <text
                x={tracePts[tracePts.length - 1].x}
                y={tracePts[tracePts.length - 1].y + 4}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="#000"
              >
                F
              </text>
            </>
          ) : null}
        </>
      ) : (
        <text x={W / 2} y={H / 2} textAnchor="middle" fill="#fff" fontSize="16">
          Sin puntos GPS
        </text>
      )}
      {eventPts.map((p, i) => (
        <g key={i}>
          <rect x={p.x - 8} y={p.y - 8} width="16" height="16" fill="#b91c1c" stroke="#fff" strokeWidth="2" />
          <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}

interface Props {
  trips: TripLog[];
  onCreateAnnotationAt: (pos: LatLng) => void;
}

export default function TripsTab({ trips, onCreateAnnotationAt }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = trips.find((t) => t.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <Card title={`Historial de recorridos (${trips.length})`} id="trips-title">
        {trips.length === 0 ? (
          <p className="text-xl">Aún no hay recorridos registrados.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {trips.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(t.id === selectedId ? null : t.id)}
                  aria-expanded={t.id === selectedId}
                  className={`min-h-[72px] w-full rounded-xl border-4 p-3 text-left text-xl font-bold ${
                    t.id === selectedId ? "border-yellow-300 bg-yellow-300 text-black" : "border-white bg-black text-white"
                  }`}
                >
                  {new Date(t.started_at).toLocaleString("es")}
                  <span className="block text-lg font-semibold">
                    {formatDuration(t.started_at, t.ended_at)} · {formatDistance(t.distance_m)} · {t.events.length} eventos
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {selected ? (
        <Card title="Detalle del recorrido" id="trip-detail">
          <TraceMap trip={selected} />
          <p className="mt-2 text-lg text-zinc-200">I = inicio, F = final, cuadrados numerados = eventos.</p>
          {selected.trace.length > 0 ? (
            <button
              type="button"
              className={`${smallButtonClass} mt-3`}
              onClick={() => onCreateAnnotationAt(selected.trace[selected.trace.length - 1])}
            >
              Crear anotación en el punto final
            </button>
          ) : null}
          <h3 className="mb-2 mt-4 text-xl font-extrabold text-yellow-300">Eventos</h3>
          {selected.events.length === 0 ? (
            <p className="text-lg">Sin eventos en este recorrido.</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {selected.events.map((ev, i) => (
                <li key={ev.id} className="rounded-xl border-2 border-zinc-500 p-3">
                  <p className="text-xl font-bold">
                    {i + 1}. {reasonLabel(ev.type)} — {new Date(ev.t).toLocaleTimeString("es")}
                  </p>
                  <p className="text-lg text-zinc-200">{ev.message}</p>
                  {typeof ev.lat === "number" && typeof ev.lng === "number" ? (
                    <button
                      type="button"
                      className={`${smallButtonClass} mt-2`}
                      onClick={() => onCreateAnnotationAt({ lat: ev.lat as number, lng: ev.lng as number })}
                    >
                      Crear anotación aquí
                    </button>
                  ) : null}
                  {ev.clip_id || ev.clip_path ? (
                    <ClipPlayer clipRef={{ id: ev.clip_id, remotePath: ev.clip_path }} label={`evento ${i + 1}`} />
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </Card>
      ) : null}
    </div>
  );
}
