"use client";

import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

const DOUBLE_TAP_MS = 350;
const LONG_PRESS_MS = 650;
const MOVE_TOLERANCE_PX = 24;
const INTERACTIVE = "button, a, input, select, textarea, label, [role='button'], [role='switch']";

interface GestureHandlers {
  onDoubleTap: () => void;
  onLongPress: () => void;
}

/**
 * Gestos simples sobre toda la pantalla:
 * - toque doble en cualquier parte → onDoubleTap
 * - mantener presionado → onLongPress
 * Los controles interactivos (botones/enlaces) conservan su comportamiento nativo y de TalkBack/VoiceOver.
 */
export function useGestures({ onDoubleTap, onLongPress }: GestureHandlers) {
  const handlersRef = useRef({ onDoubleTap, onLongPress });
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const timerRef = useRef<number | null>(null);
  const longFiredRef = useRef(false);

  useEffect(() => {
    handlersRef.current = { onDoubleTap, onLongPress };
  }, [onDoubleTap, onLongPress]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const isInteractive = (target: EventTarget | null) =>
    target instanceof Element && target.closest(INTERACTIVE) !== null;

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (isInteractive(e.target)) return;
      startRef.current = { x: e.clientX, y: e.clientY };
      longFiredRef.current = false;
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        longFiredRef.current = true;
        timerRef.current = null;
        handlersRef.current.onLongPress();
      }, LONG_PRESS_MS);
    },
    [clearTimer],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const s = startRef.current;
      if (!s) return;
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_TOLERANCE_PX) {
        clearTimer();
        startRef.current = null;
      }
    },
    [clearTimer],
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      clearTimer();
      const s = startRef.current;
      startRef.current = null;
      if (!s || longFiredRef.current || isInteractive(e.target)) return;
      const now = Date.now();
      const last = lastTapRef.current;
      if (last && now - last.t <= DOUBLE_TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 80) {
        lastTapRef.current = null;
        handlersRef.current.onDoubleTap();
      } else {
        lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
      }
    },
    [clearTimer],
  );

  const onPointerCancel = useCallback(() => {
    clearTimer();
    startRef.current = null;
  }, [clearTimer]);

  const onContextMenu = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (!isInteractive(e.target)) e.preventDefault();
  }, []);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onContextMenu };
}
