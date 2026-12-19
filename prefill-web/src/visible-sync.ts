// Only background reads use this scheduler. Initial loads and writes run independently.
export function watchVisibleSync(sync: () => Promise<unknown>) {
  let pending = false;
  const check = () => {
    if (document.hidden || pending) return;
    pending = true;
    void sync().finally(() => { pending = false; });
  };
  const timer = window.setInterval(check, 15_000);
  window.addEventListener("focus", check);
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", check);
    window.removeEventListener("online", check);
    document.removeEventListener("visibilitychange", check);
  };
}
