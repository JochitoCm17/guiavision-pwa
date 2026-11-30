import { CLIPS_BUCKET, getSupabase } from "./supabase";
import { getClip, listClips, putClip, setClipRemotePath } from "./clips";
import {
  DEFAULT_PREFS,
  type Annotation,
  type ClipItem,
  type Profile,
  type ProfilePrefs,
  type SavedRoute,
  type TripLog,
  type Waypoint,
} from "./types";

/**
 * Capa de datos de GuíaVisión.
 * - Con Supabase configurado: sesión anónima + tablas con RLS; la caché local permite operar sin conexión.
 * - Sin Supabase (o sin red): todo se guarda en localStorage / IndexedDB en este dispositivo.
 */

export interface Session {
  userId: string;
  remote: boolean;
}

export const LOCAL_SESSION: Session = { userId: "local", remote: false };

/* ------------------------------ utilidades ------------------------------ */

function lsGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* cuota llena u almacenamiento bloqueado */
  }
}

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e && "message" in e) return String((e as { message: unknown }).message);
  return "Error desconocido";
}

/* -------------------------------- sesión -------------------------------- */

export async function initSession(): Promise<Session> {
  const sb = getSupabase();
  if (!sb) return LOCAL_SESSION;
  try {
    const { data } = await sb.auth.getSession();
    let uid = data.session?.user.id;
    if (!uid) {
      const { data: anon, error } = await sb.auth.signInAnonymously();
      if (error || !anon.user) throw error ?? new Error("No se pudo crear la sesión anónima");
      uid = anon.user.id;
    }
    return { userId: uid, remote: true };
  } catch (e) {
    console.warn("[GuíaVisión] Supabase no disponible, usando modo local:", errMessage(e));
    return LOCAL_SESSION;
  }
}

/* -------------------------------- perfiles ------------------------------- */

function normalizeProfile(row: Record<string, unknown>): Profile {
  const detail = row.detail_level;
  const haptic = row.haptic_sensitivity;
  return {
    id: String(row.id),
    display_name: (row.display_name as string | null) ?? null,
    pair_code: (row.pair_code as string | null) ?? null,
    voice_rate: Number(row.voice_rate ?? DEFAULT_PREFS.voice_rate),
    detail_level: detail === "breve" || detail === "detallado" ? detail : "normal",
    haptic_sensitivity: haptic === "baja" || haptic === "alta" ? haptic : "media",
  };
}

export async function loadProfile(s: Session, target: string = s.userId): Promise<Profile> {
  const key = `gv:profile:${target}`;
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      try {
        const { data, error } = await sb.from("profiles").select("*").eq("id", target).maybeSingle();
        if (error) throw error;
        let row = data as Record<string, unknown> | null;
        if (!row && target === s.userId) {
          const ins = await sb.from("profiles").upsert({ id: target }).select().single();
          if (ins.error) throw ins.error;
          row = ins.data as Record<string, unknown>;
        }
        if (row) {
          const profile = normalizeProfile(row);
          lsSet(key, profile);
          return profile;
        }
      } catch (e) {
        console.warn("[GuíaVisión] loadProfile:", errMessage(e));
      }
    }
  }
  return lsGet<Profile>(key, { id: target, display_name: null, pair_code: null, ...DEFAULT_PREFS });
}

export async function saveProfile(
  s: Session,
  target: string,
  patch: Partial<ProfilePrefs> & { display_name?: string | null },
): Promise<Profile> {
  const key = `gv:profile:${target}`;
  const current = await loadProfile(s, target);
  const next: Profile = { ...current, ...patch };
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb
        .from("profiles")
        .update({
          display_name: next.display_name,
          voice_rate: next.voice_rate,
          detail_level: next.detail_level,
          haptic_sensitivity: next.haptic_sensitivity,
        })
        .eq("id", target);
      if (error) throw new Error(error.message);
    }
  }
  lsSet(key, next);
  return next;
}

/* ------------------------------ anotaciones ------------------------------ */

export async function listAnnotations(s: Session, target: string = s.userId): Promise<Annotation[]> {
  const key = `gv:annotations:${target}`;
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("tutor_annotations")
          .select("*")
          .eq("user_id", target)
          .order("created_at", { ascending: false });
        if (error) throw error;
        const rows = (data ?? []) as Annotation[];
        lsSet(key, rows);
        return rows;
      } catch (e) {
        console.warn("[GuíaVisión] listAnnotations:", errMessage(e));
      }
    }
  }
  return lsGet<Annotation[]>(key, []);
}

export interface NewAnnotation {
  latitude: number;
  longitude: number;
  radius_m: number;
  message: string;
  clip_url?: string | null;
}

export async function addAnnotation(s: Session, target: string, input: NewAnnotation): Promise<Annotation> {
  const key = `gv:annotations:${target}`;
  let created: Annotation;
  if (s.remote) {
    const sb = getSupabase();
    if (!sb) throw new Error("Supabase no disponible");
    const { data, error } = await sb
      .from("tutor_annotations")
      .insert({
        user_id: target,
        tutor_id: s.userId,
        latitude: input.latitude,
        longitude: input.longitude,
        radius_m: Math.round(input.radius_m),
        message: input.message,
        clip_url: input.clip_url ?? null,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    created = data as Annotation;
  } else {
    created = {
      id: newId(),
      user_id: target,
      tutor_id: s.userId,
      latitude: input.latitude,
      longitude: input.longitude,
      radius_m: Math.round(input.radius_m),
      message: input.message,
      clip_url: input.clip_url ?? null,
      created_at: new Date().toISOString(),
    };
  }
  lsSet(key, [created, ...lsGet<Annotation[]>(key, [])]);
  return created;
}

export async function deleteAnnotation(s: Session, target: string, id: string): Promise<void> {
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("tutor_annotations").delete().eq("id", id);
      if (error) throw new Error(error.message);
    }
  }
  const key = `gv:annotations:${target}`;
  lsSet(
    key,
    lsGet<Annotation[]>(key, []).filter((a) => a.id !== id),
  );
}

/* -------------------------------- recorridos ------------------------------ */

const MAX_LOCAL_TRIPS = 30;

export async function saveTrip(s: Session, trip: TripLog): Promise<void> {
  const tripsKey = `gv:trips:${s.userId}`;
  const pendingKey = `gv:pending-trips:${s.userId}`;
  const trips = lsGet<TripLog[]>(tripsKey, []).filter((t) => t.id !== trip.id);
  trips.unshift(trip);
  lsSet(tripsKey, trips.slice(0, MAX_LOCAL_TRIPS));

  if (!s.remote) return;
  const sb = getSupabase();
  const pending = new Set(lsGet<string[]>(pendingKey, []));
  if (!sb || (typeof navigator !== "undefined" && !navigator.onLine)) {
    pending.add(trip.id);
    lsSet(pendingKey, [...pending]);
    return;
  }
  const { error } = await sb.from("trip_logs").upsert({
    id: trip.id,
    user_id: trip.user_id,
    started_at: trip.started_at,
    ended_at: trip.ended_at,
    trace: trip.trace,
    events: trip.events,
    distance_m: Math.round(trip.distance_m),
  });
  if (error) {
    pending.add(trip.id);
  } else {
    pending.delete(trip.id);
  }
  lsSet(pendingKey, [...pending]);
}

/** Reintenta subir recorridos que quedaron pendientes por falta de conexión. */
export async function syncPendingTrips(s: Session): Promise<void> {
  if (!s.remote) return;
  const pendingKey = `gv:pending-trips:${s.userId}`;
  const pending = lsGet<string[]>(pendingKey, []);
  if (pending.length === 0) return;
  const trips = lsGet<TripLog[]>(`gv:trips:${s.userId}`, []);
  for (const id of pending) {
    const trip = trips.find((t) => t.id === id);
    if (trip) await saveTrip(s, trip);
  }
}

export async function listTrips(s: Session, target: string = s.userId): Promise<TripLog[]> {
  const key = `gv:trips:${target}`;
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("trip_logs")
          .select("*")
          .eq("user_id", target)
          .order("started_at", { ascending: false })
          .limit(50);
        if (error) throw error;
        const rows = ((data ?? []) as TripLog[]).map((t) => ({
          ...t,
          trace: t.trace ?? [],
          events: t.events ?? [],
          distance_m: Number(t.distance_m ?? 0),
        }));
        if (target === s.userId) {
          const pendingIds = lsGet<string[]>(`gv:pending-trips:${s.userId}`, []);
          const locals = lsGet<TripLog[]>(key, []).filter(
            (t) => pendingIds.includes(t.id) && !rows.some((r) => r.id === t.id),
          );
          lsSet(key, [...locals, ...rows].slice(0, MAX_LOCAL_TRIPS));
          return [...locals, ...rows];
        }
        return rows;
      } catch (e) {
        console.warn("[GuíaVisión] listTrips:", errMessage(e));
      }
    }
  }
  return lsGet<TripLog[]>(key, []);
}

/* ---------------------------------- rutas --------------------------------- */

export interface NewRoute {
  name: string;
  origin_label: string;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_label: string;
  destination_lat: number | null;
  destination_lng: number | null;
  waypoints: Waypoint[];
}

export async function listRoutes(s: Session, target: string = s.userId): Promise<SavedRoute[]> {
  const key = `gv:routes:${target}`;
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      try {
        const { data, error } = await sb
          .from("saved_routes")
          .select("*")
          .eq("user_id", target)
          .order("created_at", { ascending: false });
        if (error) throw error;
        const rows = ((data ?? []) as SavedRoute[]).map((r) => ({ ...r, waypoints: r.waypoints ?? [] }));
        lsSet(key, rows);
        return rows;
      } catch (e) {
        console.warn("[GuíaVisión] listRoutes:", errMessage(e));
      }
    }
  }
  return lsGet<SavedRoute[]>(key, []);
}

export async function addRoute(s: Session, target: string, input: NewRoute): Promise<SavedRoute> {
  const key = `gv:routes:${target}`;
  let created: SavedRoute;
  if (s.remote) {
    const sb = getSupabase();
    if (!sb) throw new Error("Supabase no disponible");
    const { data, error } = await sb
      .from("saved_routes")
      .insert({ user_id: target, ...input })
      .select()
      .single();
    if (error) throw new Error(error.message);
    created = data as SavedRoute;
  } else {
    created = { id: newId(), user_id: target, created_at: new Date().toISOString(), ...input };
  }
  lsSet(key, [created, ...lsGet<SavedRoute[]>(key, [])]);
  return created;
}

export async function deleteRoute(s: Session, target: string, id: string): Promise<void> {
  if (s.remote) {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("saved_routes").delete().eq("id", id);
      if (error) throw new Error(error.message);
    }
  }
  const key = `gv:routes:${target}`;
  lsSet(
    key,
    lsGet<SavedRoute[]>(key, []).filter((r) => r.id !== id),
  );
}

/* ------------------------------ vinculación ------------------------------- */

export interface LinkedUser {
  user_id: string;
  display_name: string | null;
  pair_code: string | null;
}

export async function listLinkedUsers(s: Session): Promise<LinkedUser[]> {
  if (!s.remote) return [];
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb.from("tutor_links").select("user_id").eq("tutor_id", s.userId);
    if (error) throw error;
    const ids = (data ?? []).map((r: { user_id: string }) => r.user_id);
    if (ids.length === 0) return [];
    const { data: profiles, error: pErr } = await sb
      .from("profiles")
      .select("id, display_name, pair_code")
      .in("id", ids);
    if (pErr) throw pErr;
    return ids.map((id) => {
      const p = (profiles ?? []).find((x: { id: string }) => x.id === id) as
        | { display_name: string | null; pair_code: string | null }
        | undefined;
      return { user_id: id, display_name: p?.display_name ?? null, pair_code: p?.pair_code ?? null };
    });
  } catch (e) {
    console.warn("[GuíaVisión] listLinkedUsers:", errMessage(e));
    return [];
  }
}

/** Vincula este dispositivo como tutor de quien comparte el código (función SQL link_tutor). */
export async function linkWithCode(s: Session, code: string): Promise<string> {
  const sb = getSupabase();
  if (!s.remote || !sb) throw new Error("La vinculación requiere Supabase configurado.");
  const { data, error } = await sb.rpc("link_tutor", { code: code.trim() });
  if (error) throw new Error(error.message);
  return String(data);
}

/* ---------------------------------- clips --------------------------------- */

export interface SavedClip {
  id: string;
  remotePath: string | null;
}

export async function saveClip(
  s: Session,
  blob: Blob,
  meta: { reason: string; durationMs: number },
): Promise<SavedClip> {
  const id = newId();
  const mimeType = blob.type || "video/webm";
  await putClip({
    id,
    createdAt: new Date().toISOString(),
    mimeType,
    reason: meta.reason,
    durationMs: meta.durationMs,
    blob,
    remotePath: null,
  });

  if (!s.remote) return { id, remotePath: null };
  const sb = getSupabase();
  if (!sb || (typeof navigator !== "undefined" && !navigator.onLine)) return { id, remotePath: null };
  try {
    const baseType = mimeType.split(";")[0];
    const ext = baseType.includes("mp4") ? "mp4" : "webm";
    const path = `${s.userId}/${id}.${ext}`;
    const { error } = await sb.storage.from(CLIPS_BUCKET).upload(path, blob, {
      contentType: baseType,
      upsert: false,
    });
    if (error) throw error;
    await setClipRemotePath(id, path);
    return { id, remotePath: path };
  } catch (e) {
    console.warn("[GuíaVisión] No se pudo subir el clip:", errMessage(e));
    return { id, remotePath: null };
  }
}

export interface PlayableClip {
  url: string;
  revoke?: () => void;
}

export function clipRefFromAnnotation(clipUrl: string): { id?: string; remotePath?: string | null; url?: string } {
  if (clipUrl.startsWith("local:")) return { id: clipUrl.slice(6) };
  if (/^https?:\/\//i.test(clipUrl)) return { url: clipUrl };
  return { remotePath: clipUrl };
}

export function clipRefToAnnotationUrl(item: ClipItem): string {
  return item.remotePath ?? `local:${item.id}`;
}

export async function resolveClip(ref: {
  id?: string;
  remotePath?: string | null;
  url?: string;
}): Promise<PlayableClip | null> {
  if (ref.url) return { url: ref.url };
  if (ref.id) {
    const local = await getClip(ref.id);
    if (local) {
      const url = URL.createObjectURL(local.blob);
      return { url, revoke: () => URL.revokeObjectURL(url) };
    }
  }
  if (ref.remotePath) {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb.storage.from(CLIPS_BUCKET).createSignedUrl(ref.remotePath, 3600);
      if (!error && data?.signedUrl) return { url: data.signedUrl };
    }
  }
  return null;
}

export async function listClipItems(s: Session, target: string, trips: TripLog[]): Promise<ClipItem[]> {
  const items = new Map<string, ClipItem>();
  if (target === s.userId) {
    for (const c of await listClips()) {
      items.set(c.id, {
        id: c.id,
        createdAt: c.createdAt,
        reason: c.reason,
        durationMs: c.durationMs,
        localAvailable: true,
        remotePath: c.remotePath ?? null,
      });
    }
  }
  for (const trip of trips) {
    for (const ev of trip.events) {
      if (!ev.clip_id && !ev.clip_path) continue;
      const id = ev.clip_id ?? ev.clip_path!;
      const existing = items.get(id);
      if (existing) {
        existing.remotePath ??= ev.clip_path ?? null;
      } else {
        items.set(id, {
          id,
          createdAt: new Date(ev.t).toISOString(),
          reason: ev.type,
          durationMs: 10000,
          localAvailable: false,
          remotePath: ev.clip_path ?? null,
        });
      }
    }
  }
  return [...items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
