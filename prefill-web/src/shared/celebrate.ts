/** Small pixel particle burst for completion moments, shared across Prefill. */
export type BurstOptions = { count?: number; distance?: number; size?: number; colors?: string[]; ring?: boolean };

const COLORS = ["var(--color-ink)", "var(--color-live, #2f7d4f)", "#d98b2b", "#4c78a8", "#c95d43"];

export function burstAt(x: number, y: number, options: BurstOptions = {}) {
  if (typeof document === "undefined") return;
  if (document.documentElement.dataset.motion !== "full" || !Element.prototype.animate) return;
  const colors = options.colors ?? COLORS;
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.className = "prefill-particles";
  Object.assign(layer.style, { position: "fixed", left: `${x}px`, top: `${y}px`, width: "0", height: "0", pointerEvents: "none", zIndex: "2147483000" });
  if (options.ring !== false) {
    const ring = document.createElement("span");
    Object.assign(ring.style, { position: "absolute", width: "28px", height: "28px", margin: "-14px 0 0 -14px", border: `2px solid ${colors[0]}`, borderRadius: "50%" });
    layer.append(ring);
    ring.animate(
      [{ opacity: 0.85, transform: "scale(.35) rotate(0deg)" }, { opacity: 0, transform: "scale(2.5) rotate(45deg)" }],
      { duration: 620, easing: "steps(7, end)", fill: "both" },
    );
  }
  const count = options.count ?? 22;
  const distance = options.distance ?? 54;
  const size = options.size ?? 5;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const dist = distance * (0.55 + Math.random() * 0.75);
    const dx = Math.round(Math.cos(angle) * dist);
    const dy = Math.round(Math.sin(angle) * dist) - 4;
    const s = i % 5 === 0 ? size + 3 : size + (i % 3 === 0 ? 1 : 0);
    const p = document.createElement("i");
    Object.assign(p.style, {
      position: "absolute",
      left: `${-s / 2}px`,
      top: `${-s / 2}px`,
      width: `${i % 4 === 0 ? s * 1.5 : s}px`,
      height: `${i % 4 === 0 ? Math.max(2, s * 0.5) : s}px`,
      background: colors[i % colors.length],
      display: "block",
    });
    layer.append(p);
    p.animate(
      [
        { opacity: 0, transform: "translate(0, 0) scale(.2) rotate(0deg)" },
        { opacity: 1, transform: "translate(0, 0) scale(1.15) rotate(0deg)", offset: 0.14 },
        { opacity: 1, offset: 0.55 },
        { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.55) rotate(${Math.round((Math.random() - 0.5) * 280)}deg)` },
      ],
      { duration: 760 + Math.round(Math.random() * 320), delay: Math.round(Math.random() * 90), easing: "cubic-bezier(.16,.84,.32,1)", fill: "both" },
    );
  }
  document.body.append(layer);
  window.setTimeout(() => layer.remove(), 1300);
}

export function burstOn(target: Element | null | undefined, options?: BurstOptions) {
  if (!target) return;
  const r = target.getBoundingClientRect();
  burstAt(r.left + r.width / 2, r.top + r.height / 2, options);
}
