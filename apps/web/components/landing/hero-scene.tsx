"use client";

import { useEffect, useRef } from "react";
import { SahuOrb } from "@/components/orb/sahu-orb";

/**
 * Landing hero: the Sahu orb in a small 3D scene (orbit rings + floating glass cards at different
 * depths) that tilts gently with the pointer. CSS transforms only, no WebGL: cheap on phones.
 * Pointer tilt is off for touch screens and for people who prefer reduced motion.
 */
export function HeroScene() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches || !matchMedia("(pointer: fine)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const x = e.clientX / innerWidth - 0.5;
        const y = e.clientY / innerHeight - 0.5;
        el.style.setProperty("--tilt-x", `${(-y * 10).toFixed(2)}deg`);
        el.style.setProperty("--tilt-y", `${(x * 14).toFixed(2)}deg`);
      });
    };
    addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <div ref={ref} aria-hidden className="hero-scene">
      {/* Outside the 3D stage: Chrome draws the orb's layers as a square inside preserve-3d. */}
      <div className="hero-orb">
        <SahuOrb size={190} decorative />
      </div>
      <div className="hero-stage">
        <span className="hero-ring hero-ring-1" />
        <span className="hero-ring hero-ring-2" />
        <span className="hero-ring hero-ring-3" />

        <div className="hero-float hero-float-a glass">
          <span className="text-xs text-muted">You</span>
          <p className="text-sm">Kal Shimla ka mausam kaisa rahega?</p>
        </div>
        <div className="hero-float hero-float-b glass">
          <p className="text-sm">
            Kal Shimla mein halki dhoop, 8–14 °C <span className="cite-pill">1</span> <span className="cite-pill">2</span>
          </p>
        </div>
        <div className="hero-float hero-float-c glass flex items-center gap-2">
          <span className="text-lg">📄</span>
          <span className="text-xs">
            <strong className="block text-ink">handbook.pdf</strong>
            <span className="text-muted">p. 12 · cited</span>
          </span>
        </div>
        <div className="hero-float hero-float-d glass text-sm">नमस्ते 🙏</div>
      </div>
    </div>
  );
}
