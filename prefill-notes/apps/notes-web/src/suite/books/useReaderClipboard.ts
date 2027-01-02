import { useEffect, useRef, useState } from "react";

type CopyTarget = "selection" | "citation" | "link";

export function useReaderClipboard() {
  const [feedback, setFeedback] = useState<{ target: CopyTarget; ok: boolean } | null>(null);
  const timer = useRef(0);
  const request = useRef(0);
  useEffect(() => () => {
    request.current++;
    clearTimeout(timer.current);
  }, []);

  async function copyToClipboard(text: string, target: CopyTarget) {
    const id = ++request.current;
    clearTimeout(timer.current);
    setFeedback(null);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Browser permissions and insecure contexts can both prevent copying.
    }
    if (request.current !== id) return;
    setFeedback({ target, ok });
    timer.current = window.setTimeout(() => setFeedback(null), 2000);
  }

  return {
    copyToClipboard,
    copyLabel: (target: CopyTarget, label: string) => feedback?.target === target && feedback.ok ? "Copied" : label,
    copyMessage: feedback ? (feedback.ok ? "Copied" : "Could not copy to clipboard") : "",
  };
}
