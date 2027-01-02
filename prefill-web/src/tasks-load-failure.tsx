// Vite reports a failed stylesheet preload separately from a failed module fetch.
// Limit recovery to the initial Tasks import and its reported build files.
export function isTasksLoadFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message;
  const tasksModule = /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module): (?:https?:\/\/[^/\s]+)?\/notes\/assets\/tasks-[\w-]+\.js$/i;
  const geistStylesheet = /^Unable to preload CSS for (?:https?:\/\/[^/\s]+)?\/notes\/assets\/geist-mono-[\w-]+\.css$/i;
  // Safari does not include the module URL in its fetch error.
  return tasksModule.test(message) || geistStylesheet.test(message) ||
    (error instanceof TypeError && /^Importing a module script failed\.?$/i.test(message));
}

export function ProductLoadFailure() {
  const id = document.documentElement.dataset.product || "app";
  const name = id[0].toUpperCase() + id.slice(1);
  // The app stylesheet may be unavailable, so this screen has no CSS dependencies.
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "1.5rem", boxSizing: "border-box", background: "Canvas", color: "CanvasText", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: "24rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.5rem" }}>{name} couldn’t load</h1>
        <p>A required app file didn’t load. Reload to try again.</p>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: "0.5rem 0.875rem", font: "inherit", cursor: "pointer" }}>
          Reload {name}
        </button>
      </div>
    </main>
  );
}
