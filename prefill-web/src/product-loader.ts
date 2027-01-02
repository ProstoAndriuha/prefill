export function isStylesheetFailure(error: unknown) {
  return error instanceof Error && error.message.startsWith("Unable to preload CSS for ");
}

// Vite marks CSS URLs as seen before they finish loading. A second import
// can therefore resolve before the first import's stylesheet preload.
export function shareProductLoad<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= load().catch((error: unknown) => {
    // Keep failed CSS loads until reload. Vite would skip the failed URL.
    if (!isStylesheetFailure(error)) pending = undefined;
    throw error;
  });
}
