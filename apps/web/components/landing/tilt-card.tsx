"use client";

import { useRef, type ReactNode } from "react";

/** A card that leans toward the pointer, with a soft light following it. Mouse only; still for touch and reduced motion. */
export function TiltCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reset = () => {
    ref.current?.style.removeProperty("--rx");
    ref.current?.style.removeProperty("--ry");
  };
  return (
    <div
      ref={ref}
      className={`tilt-card ${className}`}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const s = e.currentTarget.style;
        s.setProperty("--rx", `${((0.5 - y) * 8).toFixed(2)}deg`);
        s.setProperty("--ry", `${((x - 0.5) * 10).toFixed(2)}deg`);
        s.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        s.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      }}
      onPointerLeave={reset}
    >
      {children}
    </div>
  );
}
