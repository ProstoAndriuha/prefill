export function motionLevel() {
  if (typeof document === "undefined") return "reduced";
  const mode = document.documentElement.dataset.motion;
  if (mode === "reduced" || mode === "off") return "reduced";
  if (mode === "subtle" || mode === "full") return mode;
  return matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full";
}

export function pulseReadingElement(selector: string, effect: "star" | "duplicate" | "trash" | "move" | "mark" | "quote") {
  const level = motionLevel();
  if (level === "reduced") return;
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) return;
  if (effect === "star") {
    const rect = target.getBoundingClientRect();
    const star = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    star.setAttribute("viewBox", "0 0 24 24");
    star.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m12 2 3.1 6.3 7 .9-5.1 4.9 1.2 6.9L12 17.7l-6.2 3.3 1.2-6.9-5.1-4.9 7-.9z");
    path.setAttribute("fill", "var(--brand, #d9a535)");
    star.append(path);
    Object.assign(star.style, { position: "fixed", left: rect.right - 20 + "px", top: rect.top + (rect.height - 16) / 2 + "px", width: "16px", height: "16px", pointerEvents: "none", zIndex: "9999" });
    document.body.append(star);
    star.animate(level === "subtle" ? [{ opacity: .7 }, { opacity: 0 }] :
      [{ opacity: 0, transform: "scale(.5) rotate(-25deg)" }, { opacity: 1, transform: "scale(1.3) rotate(10deg)", offset: .45 }, { opacity: 0, transform: "scale(1) rotate(0)" }],
      { duration: 420, easing: "ease-out", fill: "both" }).finished.then(() => star.remove(), () => star.remove());
    return;
  }
  const frames: Keyframe[] = level === "subtle"
    ? [{ opacity: .65 }, { opacity: 1 }]
    : effect === "trash"
      ? [{ opacity: .85, transform: "translateY(0) scale(1)" }, { opacity: 0, transform: "translateY(12px) scale(.94)" }]
      : effect === "duplicate"
        ? [{ opacity: .4, transform: "translateX(-7px)" }, { opacity: 1, transform: "translateX(0)" }]
        : effect === "move"
          ? [{ opacity: .6, transform: "translateY(-5px)" }, { opacity: 1, transform: "translateY(0)" }]
          : [{ filter: "brightness(1.4)", transform: "scale(1.08)" }, { filter: "brightness(1)", transform: "scale(1)" }];
  if (effect === "trash") {
    const rect = target.getBoundingClientRect();
    const ghost = target.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, { position: "fixed", left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px", pointerEvents: "none", zIndex: "9999", margin: "0" });
    document.body.append(ghost);
    ghost.animate(frames, { duration: 240, easing: "ease-in", fill: "both" }).finished.then(() => ghost.remove(), () => ghost.remove());
  } else {
    target.animate(frames, { duration: 260, easing: "cubic-bezier(.2,.75,.25,1)" });
  }
}

export function pageRow(id: string) {
  return '[data-page-id="' + CSS.escape(id) + '"]';
}

export function inkSelection() {
  const level = motionLevel();
  const selection = window.getSelection();
  if (level === "reduced" || !selection?.rangeCount || selection.isCollapsed) return;
  for (const rect of selection.getRangeAt(0).getClientRects()) {
    if (!rect.width || !rect.height) continue;
    const ink = document.createElement("span");
    ink.setAttribute("aria-hidden", "true");
    Object.assign(ink.style, {
      position: "fixed", left: rect.left + "px", top: rect.top + "px",
      width: rect.width + "px", height: rect.height + "px",
      background: "var(--color-live, #e5b84e)", opacity: ".32", pointerEvents: "none", zIndex: "9998",
      transformOrigin: "left center",
    });
    document.body.append(ink);
    ink.animate(level === "subtle" ? [{ opacity: .32 }, { opacity: 0 }] :
      [{ transform: "scaleX(0)", opacity: .32 }, { transform: "scaleX(1)", opacity: .32, offset: .55 }, { opacity: 0 }],
      { duration: 360, easing: "ease-out", fill: "both" }).finished.then(() => ink.remove(), () => ink.remove());
  }
}

export function bookCoverMotion(name: string, closing: boolean, cover?: HTMLElement | null) {
  const level = motionLevel();
  if (level === "reduced") return;
  const rect = cover?.getBoundingClientRect();
  const width = Math.min(220, innerWidth * .45), height = width * 1.45;
  const x = rect?.left ?? (innerWidth - width) / 2, y = rect?.top ?? (innerHeight - height) / 2;
  const w = rect?.width || width, h = rect?.height || height;
  const ghost = cover?.cloneNode(true) as HTMLElement | undefined || document.createElement("div");
  if (!cover) {
    ghost.textContent = name;
    ghost.className = "reading-cover-ghost";
  }
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, { position: "fixed", left: x + "px", top: y + "px", width: w + "px", height: h + "px", margin: "0", zIndex: "9999", pointerEvents: "none", transformOrigin: "left center" });
  document.body.append(ghost);
  const frames: Keyframe[] = level === "subtle" ? [{ opacity: .5 }, { opacity: 0 }] :
    closing ? [{ opacity: 0, transform: "perspective(900px) rotateY(-75deg) scale(1.1)" }, { opacity: 1, transform: "perspective(900px) rotateY(0) scale(1)" }, { opacity: 0, offset: 1 }] :
      [{ opacity: 1, transform: "perspective(900px) rotateY(0) scale(1)" }, { opacity: 0, transform: "perspective(900px) rotateY(-75deg) scale(1.1)" }];
  ghost.animate(frames, { duration: 280, easing: "ease-in-out", fill: "both" }).finished.then(() => ghost.remove(), () => ghost.remove());
}

export function folderRow(id: string) {
  return '[data-folder-id="' + CSS.escape(id) + '"] > div > [data-tree-row]';
}

export function noteRow(id: string) {
  return document.querySelector(pageRow(id)) ? pageRow(id) : folderRow(id);
}

export function pulseAfterMove(selector: string, effect: "move" | "duplicate") {
  requestAnimationFrame(() => requestAnimationFrame(() => pulseReadingElement(selector, effect)));
}
