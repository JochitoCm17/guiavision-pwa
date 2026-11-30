import type { AnalyzeMode, AnalyzeResponse, DetailLevel, MotionState, Urgency } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_BASE64_CHARS = 2_500_000; // ~1.8 MB de imagen
const RATE_LIMIT = 40; // peticiones por minuto y cliente
const WALKING_MAX_WORDS = 6;

const MOTIONS: MotionState[] = ["QUIETO", "CAMINANDO", "ALERTA_BRUSCA"];
const DETAILS: DetailLevel[] = ["breve", "normal", "detallado"];
const MODES: AnalyzeMode[] = ["describir", "guia", "ayuda"];
const URGENCIES: Urgency[] = ["info", "aviso", "peligro"];
const QUIET_WORDS: Record<DetailLevel, number> = { breve: 15, normal: 35, detallado: 80 };

const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= 60_000)) hits.delete(k);
  }
  return recent.length > RATE_LIMIT;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function wordLimit(motion: MotionState, detail: DetailLevel, mode: AnalyzeMode): number {
  if (motion !== "QUIETO") return mode === "ayuda" ? 25 : WALKING_MAX_WORDS;
  if (mode === "ayuda") return QUIET_WORDS.detallado;
  return QUIET_WORDS[detail];
}

function truncateWords(text: string, max: number): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  return words.length <= max ? words.join(" ") : words.slice(0, max).join(" ").replace(/[,;:\-–]+$/, "");
}

function buildSystemPrompt(): string {
  return [
    "Eres GuíaVisión, un asistente de movilidad en tiempo real para una persona ciega o con baja visión que usa bastón blanco.",
    "Complementas al bastón, nunca lo reemplazas. Recibes UN fotograma de la cámara trasera del teléfono, que apunta hacia delante.",
    "Responde SIEMPRE en español, con lenguaje llano, y devuelve únicamente JSON con los campos 'texto' y 'urgencia'.",
    "Prioriza, en este orden: 1) peligros que el bastón NO detecta (obstáculos a la altura del pecho o la cabeza, ramas, toldos, espejos retrovisores, vehículos en movimiento, bicicletas), 2) desniveles, escalones, bordillos, huecos, obras, 3) cruces, semáforos, puertas, escaleras, rampas, 4) personas, animales o mobiliario en la ruta, 5) carteles o texto útil.",
    "Usa referencias relativas (izquierda, derecha, al frente) y distancias aproximadas en pasos. Nunca uses colores ni descripciones estéticas salvo que ayuden a orientarse.",
    "No inventes. Si la imagen está oscura, borrosa o tapada, responde 'Imagen poco clara.' con urgencia 'info'.",
    "Si no hay nada relevante en la trayectoria, responde 'Camino libre.' con urgencia 'info'.",
    "urgencia: 'peligro' = riesgo inmediato de golpe o caída (hay que detenerse); 'aviso' = algo relevante que cambia el entorno o requiere atención próxima; 'info' = descripción neutra.",
  ].join("\n");
}

function buildUserPrompt(
  motion: MotionState,
  mode: AnalyzeMode,
  maxWords: number,
  location?: { lat: number; lng: number; accuracy?: number } | null,
): string {
  const lines: string[] = [];
  lines.push(`Estado de movimiento del usuario: ${motion}.`);
  if (motion !== "QUIETO") {
    lines.push(
      `El usuario camina: responde con MÁXIMO ${maxWords} palabras, telegráficas, empezando por lo más urgente (ej.: "Escalón abajo, dos pasos.").`,
    );
  } else if (mode === "ayuda") {
    lines.push(
      `El usuario pidió ayuda y está quieto. Describe con detalle su entorno inmediato: tipo de lugar, obstáculos, referencias y salidas posibles, en un máximo de ${maxWords} palabras.`,
    );
  } else {
    lines.push(
      `El usuario está quieto y pidió describir la escena: descríbela de forma ordenada (primero lo más cercano o peligroso, luego el resto), en un máximo de ${maxWords} palabras.`,
    );
  }
  if (mode === "guia") {
    lines.push("Es una revisión automática: si no hay nada nuevo o relevante, responde solo 'Camino libre.'");
  }
  if (location) {
    lines.push(`Ubicación GPS aproximada: ${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}.`);
  }
  return lines.join("\n");
}

interface GeminiPart {
  text?: string;
}
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
}

function parseModelOutput(raw: string): { texto: string; urgencia: Urgency } | null {
  const cleaned = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    const parsed = JSON.parse(cleaned) as { texto?: unknown; urgencia?: unknown };
    if (typeof parsed.texto !== "string" || !parsed.texto.trim()) return null;
    const urg = typeof parsed.urgencia === "string" ? (parsed.urgencia.toLowerCase() as Urgency) : "info";
    return { texto: parsed.texto, urgencia: URGENCIES.includes(urg) ? urg : "info" };
  } catch {
    return cleaned ? { texto: cleaned, urgencia: "info" } : null;
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json({ error: "El servicio de análisis no está configurado (falta GEMINI_API_KEY)." }, 503);
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
  if (rateLimited(ip)) return json({ error: "Demasiadas solicitudes. Espere un momento." }, 429);

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BASE64_CHARS + 10_000) return json({ error: "Imagen demasiado grande." }, 413);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "JSON inválido." }, 400);
  }
  if (typeof body !== "object" || body === null) return json({ error: "Solicitud inválida." }, 400);
  const payload = body as {
    image?: unknown;
    mimeType?: unknown;
    context?: {
      motion?: unknown;
      detail?: unknown;
      mode?: unknown;
      location?: { lat?: unknown; lng?: unknown; accuracy?: unknown } | null;
    };
  };

  if (typeof payload.image !== "string" || payload.image.length < 100) {
    return json({ error: "Falta el fotograma en base64." }, 400);
  }
  const image = payload.image.replace(/^data:image\/\w+;base64,/, "");
  if (image.length > MAX_BASE64_CHARS) return json({ error: "Imagen demasiado grande." }, 413);
  if (!/^[A-Za-z0-9+/=\s]+$/.test(image)) return json({ error: "Base64 inválido." }, 400);

  const mimeType = payload.mimeType === "image/png" || payload.mimeType === "image/webp" ? payload.mimeType : "image/jpeg";
  const ctx = payload.context ?? {};
  const motion = MOTIONS.includes(ctx.motion as MotionState) ? (ctx.motion as MotionState) : "QUIETO";
  const detail = DETAILS.includes(ctx.detail as DetailLevel) ? (ctx.detail as DetailLevel) : "normal";
  const mode = MODES.includes(ctx.mode as AnalyzeMode) ? (ctx.mode as AnalyzeMode) : "describir";
  const loc = ctx.location;
  const location =
    loc && typeof loc.lat === "number" && typeof loc.lng === "number" && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)
      ? { lat: loc.lat, lng: loc.lng }
      : null;

  const maxWords = wordLimit(motion, detail, mode);
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
    maxOutputTokens: motion === "QUIETO" ? 600 : 160,
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: {
        texto: { type: "STRING" },
        urgencia: { type: "STRING", enum: URGENCIES },
      },
      required: ["texto", "urgencia"],
    },
  };
  if (model.includes("2.5")) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  let res: Response;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        contents: [
          {
            role: "user",
            parts: [
              { text: buildUserPrompt(motion, mode, maxWords, location) },
              { inlineData: { mimeType, data: image } },
            ],
          },
        ],
        generationConfig,
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return json({ error: "El modelo no respondió a tiempo." }, 504);
  }

  const data = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) {
    return json({ error: data.error?.message ?? "Error del modelo multimodal." }, 502);
  }
  const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  const parsed = parseModelOutput(raw);
  if (!parsed) {
    return json({ error: data.promptFeedback?.blockReason ? "Imagen bloqueada por el modelo." : "Respuesta vacía del modelo." }, 502);
  }

  const response: AnalyzeResponse = {
    text: truncateWords(parsed.texto.replace(/[*_#`]/g, ""), maxWords),
    urgency: parsed.urgencia,
    maxWords,
    model,
    latencyMs: Date.now() - started,
  };
  return json(response);
}
