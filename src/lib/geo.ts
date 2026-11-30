import type { LatLng, TracePoint } from "./types";

const EARTH_RADIUS_M = 6371008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Distancia en metros entre dos coordenadas (fórmula de Haversine). */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function traceDistance(trace: TracePoint[]): number {
  let total = 0;
  for (let i = 1; i < trace.length; i++) total += haversine(trace[i - 1], trace[i]);
  return total;
}

/** Proyección equirectangular a una caja width x height (para dibujar el recorrido en SVG). */
export function projectPoints(
  points: LatLng[],
  width: number,
  height: number,
  padding = 16,
): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const lngScale = Math.cos(toRad(midLat));
  const spanX = Math.max((maxLng - minLng) * lngScale, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  return points.map((p) => ({
    x: offsetX + (p.lng - minLng) * lngScale * scale,
    y: height - (offsetY + (p.lat - minLat) * scale),
  }));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} metros`;
  return `${(m / 1000).toFixed(2)} kilómetros`;
}

export function formatDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return "en curso";
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min} min ${sec} s` : `${sec} s`;
}
