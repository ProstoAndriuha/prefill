/** Drive uses 1024² bytes per MB and a strict "larger than" comparison. */
export function largeFileFilter(megabytes: string) {
  const bytes = Number(megabytes) * 1024 * 1024;
  if (!Number.isFinite(bytes) || bytes < 1024 * 1024) return null;
  return (size: number) => size > bytes;
}
