"use client";

import type { CSSProperties } from "react";

/**
 * The "Sahu Orb" — Sahu's visible presence (build prompt §11.2).
 *
 * idle: slow breathing · listening: grows with mic volume · thinking: fast swirl ·
 * searching: orbiting dots · speaking: pulses with audio amplitude.
 *
 * CSS-only (transforms + gradients), so it is cheap enough to show in the
 * chat list next to a streaming answer. `level` (0–1) is the live audio
 * amplitude for listening/speaking (voice arrives in Phase 7).
 */

export type OrbState = "idle" | "listening" | "thinking" | "searching" | "speaking";

const LABELS: Record<OrbState, string> = {
  idle: "Sahu is ready",
  listening: "Sahu is listening",
  thinking: "Sahu is thinking",
  searching: "Sahu is searching",
  speaking: "Sahu is speaking",
};

export function SahuOrb({
  state = "idle",
  size = 64,
  level = 0,
  className = "",
  decorative = false,
  still = false,
}: {
  state?: OrbState;
  size?: number;
  level?: number;
  className?: string;
  /** Hide from screen readers when the surrounding UI already says what's happening. */
  decorative?: boolean;
  /** No animation at all (e.g. the big hero orb on the landing page, where it only decorates). */
  still?: boolean;
}) {
  const reactive = state === "listening" || state === "speaking";
  const scale = reactive ? 1 + Math.min(Math.max(level, 0), 1) * 0.28 : 1;

  return (
    <div
      className={`sahu-orb orb-${state} ${still ? "orb-still" : ""} ${className}`}
      style={{ "--orb-size": `${size}px`, "--orb-scale": scale } as CSSProperties}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": LABELS[state] })}
    >
      <div className="orb-glow" />
      <div className="orb-body">
        <div className="orb-swirl" />
        <div className="orb-shine" />
      </div>
      {state === "searching" && (
        <div className="orb-orbit">
          <span />
          <span />
          <span />
        </div>
      )}
    </div>
  );
}
