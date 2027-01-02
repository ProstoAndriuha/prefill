
import { ApiError, errorMessage } from "../api";

export function message(e: unknown): string {
  if (e instanceof ApiError) return errorMessage(e);
  if (e instanceof Error && e.message === "share_key") return "Couldn't unlock this share link. Reload and try again.";
  if (e instanceof Error && e.message) return e.message;
  return "Something went wrong. Try again.";
}

export function formatExpiry(ms: number | null): string {
  if (!ms) return "Never expires";
  const date = new Date(ms);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function localMinute(ms: number | null): string {
  if (ms == null) return "";
  const offset = new Date(ms).getTimezoneOffset();
  return new Date(ms - offset * 60_000).toISOString().slice(0, 16);
}

export type Mode = "onlyme" | "public" | "accounts";

export type ActiveMode = "public" | "accounts";
