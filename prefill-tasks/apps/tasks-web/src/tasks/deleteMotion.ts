/** Animate a temporary, inert copy while the deletion is saved immediately. */
export function animateTaskRemoval(id: string) {
  const motion = document.documentElement.dataset.motion;
  if (motion === "reduced" || !Element.prototype.animate) return;
  const row = [...document.querySelectorAll<HTMLElement>("[data-task], [data-card]")]
    .find(el => el.dataset.task === id || el.dataset.card === id);
  if (!row) return;
  const rect = row.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight) return;
  const copy = row.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
  copy.removeAttribute("id");
  copy.removeAttribute("data-task");
  copy.removeAttribute("data-card");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`,
    width: `${rect.width}px`, height: `${rect.height}px`,
    margin: "0", pointerEvents: "none", zIndex: "100", boxSizing: "border-box",
  });
  document.body.append(copy);
  const animation = copy.animate([
    { clipPath: "inset(0 0 0 0)", opacity: 1 },
    { clipPath: "inset(0 0 100% 0)", opacity: 0 },
  ], { duration: motion === "subtle" ? 120 : 220, easing: "ease-in", fill: "both" });
  const cleanup = () => copy.remove();
  animation.addEventListener("finish", cleanup, { once: true });
  animation.addEventListener("cancel", cleanup, { once: true });
  window.setTimeout(cleanup, 500);
}
