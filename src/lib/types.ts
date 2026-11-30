export type MotionState = "QUIETO" | "CAMINANDO" | "ALERTA_BRUSCA";
export type DetailLevel = "breve" | "normal" | "detallado";
export type HapticSensitivity = "baja" | "media" | "alta";
export type HapticKind = "soft" | "warning" | "urgent";
export type SpeechPriority = "urgent" | "high" | "normal" | "low";
export type Urgency = "info" | "aviso" | "peligro";
export type AnalyzeMode = "describir" | "guia" | "ayuda";

export interface ProfilePrefs {
  voice_rate: number;
  detail_level: DetailLevel;
  haptic_sensitivity: HapticSensitivity;
}

export const DEFAULT_PREFS: ProfilePrefs = {
  voice_rate: 1,
  detail_level: "normal",
  haptic_sensitivity: "media",
};

export interface Profile extends ProfilePrefs {
  id: string;
  display_name: string | null;
  pair_code: string | null;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Waypoint extends LatLng {
  label?: string;
}

export interface SavedRoute {
  id: string;
  user_id: string;
  name: string;
  origin_label: string;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_label: string;
  destination_lat: number | null;
  destination_lng: number | null;
  waypoints: Waypoint[];
  created_at: string;
}

export interface TracePoint {
  lat: number;
  lng: number;
  t: number;
  acc?: number;
}

export type TripEventType =
  | "ayuda"
  | "alerta_brusca"
  | "obstaculo"
  | "cambio_entorno"
  | "anotacion";

export interface TripEvent {
  id: string;
  t: number;
  type: TripEventType;
  message: string;
  lat?: number;
  lng?: number;
  clip_id?: string;
  clip_path?: string | null;
}

export interface TripLog {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  trace: TracePoint[];
  events: TripEvent[];
  distance_m: number;
}

export interface Annotation {
  id: string;
  user_id: string;
  tutor_id: string | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  message: string;
  clip_url: string | null;
  created_at: string;
}

export interface ClipItem {
  id: string;
  createdAt: string;
  reason: string;
  durationMs: number;
  localAvailable: boolean;
  remotePath: string | null;
}

export interface AnalyzeRequest {
  image: string;
  mimeType?: string;
  context: {
    motion: MotionState;
    detail: DetailLevel;
    mode: AnalyzeMode;
    location?: { lat: number; lng: number; accuracy?: number } | null;
  };
}

export interface AnalyzeResponse {
  text: string;
  urgency: Urgency;
  maxWords: number;
  model: string;
  latencyMs: number;
}

export type VoiceCommand =
  | "describir"
  | "ayuda"
  | "silenciar"
  | "hablar"
  | "repetir"
  | "ahorro_on"
  | "ahorro_off"
  | "guia_on"
  | "guia_off"
  | "tutor"
  | "detener"
  | "desconocido";
