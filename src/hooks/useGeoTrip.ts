"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { haversine } from "@/lib/geo";
import { newId, saveTrip, type Session } from "@/lib/repository";
import type { Annotation, LatLng, TripEvent, TripEventType, TripLog } from "@/lib/types";

const MIN_POINT_DISTANCE_M = 8;
const MAX_POINT_INTERVAL_MS = 20_000;
const MAX_ACCURACY_M = 100;
const AUTOSAVE_MS = 30_000;

export type GeoState = "idle" | "searching" | "tracking" | "error";

export interface GeoPosition extends LatLng {
  accuracy: number;
}

interface Options {
  session: Session | null;
  active: boolean;
  annotations: Annotation[];
  onNear: (annotation: Annotation, distanceM: number) => void;
}

/**
 * Traza GPS ligera + registro de eventos del recorrido + proximidad a anotaciones geolocalizadas.
 * Usa navigator.geolocation.watchPosition y guarda el recorrido periódicamente (local + Supabase).
 */
export function useGeoTrip({ session, active, annotations, onNear }: Options) {
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [geoState, setGeoState] = useState<GeoState>("idle");
  const [geoError, setGeoError] = useState<string | null>(null);

  const positionRef = useRef<GeoPosition | null>(null);
  const tripRef = useRef<TripLog | null>(null);
  const lastPointRef = useRef<{ lat: number; lng: number; t: number } | null>(null);
  const insideRef = useRef<Set<string>>(new Set());
  const annotationsRef = useRef(annotations);
  const onNearRef = useRef(onNear);
  const sessionRef = useRef(session);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);
  useEffect(() => {
    onNearRef.current = onNear;
  }, [onNear]);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const addEvent = useCallback((type: TripEventType, message: string): TripEvent | null => {
    const trip = tripRef.current;
    if (!trip) return null;
    const pos = positionRef.current;
    const event: TripEvent = {
      id: newId(),
      t: Date.now(),
      type,
      message,
      ...(pos ? { lat: pos.lat, lng: pos.lng } : {}),
    };
    trip.events.push(event);
    return event;
  }, []);

  const updateEvent = useCallback((id: string, patch: Partial<TripEvent>) => {
    const trip = tripRef.current;
    if (!trip) return;
    const ev = trip.events.find((e) => e.id === id);
    if (ev) Object.assign(ev, patch);
  }, []);

  useEffect(() => {
    if (!active || !session) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoState("error");
      setGeoError("Este dispositivo no ofrece geolocalización.");
      return;
    }

    const trip: TripLog = {
      id: newId(),
      user_id: session.userId,
      started_at: new Date().toISOString(),
      ended_at: null,
      trace: [],
      events: [],
      distance_m: 0,
    };
    tripRef.current = trip;
    lastPointRef.current = null;
    insideRef.current = new Set();
    setGeoState("searching");
    setGeoError(null);

    const persist = () => {
      const current = tripRef.current;
      const sess = sessionRef.current;
      if (!current || !sess) return;
      if (current.trace.length === 0 && current.events.length === 0) return;
      void saveTrip(sess, {
        ...current,
        trace: [...current.trace],
        events: current.events.map((e) => ({ ...e })),
        ended_at: new Date().toISOString(),
      }).catch((e) => console.warn("[GuíaVisión] saveTrip:", e));
    };

    const onPosition = (p: GeolocationPosition) => {
      const c = p.coords;
      const pos: GeoPosition = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy };
      positionRef.current = pos;
      setPosition(pos);
      setGeoState("tracking");
      setGeoError(null);

      const now = Date.now();
      const last = lastPointRef.current;
      const dist = last ? haversine(last, pos) : Infinity;
      const dt = last ? now - last.t : Infinity;
      if (c.accuracy <= MAX_ACCURACY_M && (!last || dist >= MIN_POINT_DISTANCE_M || dt >= MAX_POINT_INTERVAL_MS)) {
        trip.trace.push({ lat: pos.lat, lng: pos.lng, t: now, acc: Math.round(c.accuracy) });
        if (last && dist < 500) trip.distance_m += dist;
        lastPointRef.current = { lat: pos.lat, lng: pos.lng, t: now };
      }

      // Proximidad a anotaciones del tutor: avisa una vez al entrar al radio.
      if (c.accuracy <= MAX_ACCURACY_M) {
        for (const a of annotationsRef.current) {
          const d = haversine(pos, { lat: a.latitude, lng: a.longitude });
          if (d <= a.radius_m) {
            if (!insideRef.current.has(a.id)) {
              insideRef.current.add(a.id);
              addEvent("anotacion", a.message);
              onNearRef.current(a, d);
            }
          } else if (d > a.radius_m * 1.5) {
            insideRef.current.delete(a.id);
          }
        }
      }
    };

    const onError = (err: GeolocationPositionError) => {
      setGeoState("error");
      setGeoError(
        err.code === err.PERMISSION_DENIED
          ? "Permiso de ubicación denegado."
          : err.code === err.POSITION_UNAVAILABLE
            ? "Ubicación no disponible."
            : "Tiempo de espera de ubicación agotado.",
      );
    };

    const watchId = navigator.geolocation.watchPosition(onPosition, onError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 20_000,
    });
    const autosave = window.setInterval(persist, AUTOSAVE_MS);
    const onHide = () => persist();
    window.addEventListener("pagehide", onHide);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(autosave);
      window.removeEventListener("pagehide", onHide);
      persist();
      tripRef.current = null;
      setGeoState("idle");
    };
  }, [active, session, addEvent]);

  return { position, positionRef, geoState, geoError, addEvent, updateEvent };
}
