/**
 * Slow, low-opacity "aurora" behind everything (build prompt §11.1).
 *
 * Pure CSS: soft radial gradients moved with transforms only (GPU-cheap, no
 * blur filters, no canvas), so it doesn't hurt Lighthouse or battery. Frozen
 * when the user prefers reduced motion; nearly off in the AMOLED theme.
 */
export function Aurora() {
  return (
    <div aria-hidden className="aurora">
      <span className="aurora-blob aurora-a" />
      <span className="aurora-blob aurora-b" />
      <span className="aurora-blob aurora-c" />
    </div>
  );
}
