import "./shared/motion";
import "./shared/motion.css";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/** The shared React entry point, also used by the standalone development builds. */
export function mount(content: ReactNode, report?: (error: unknown) => void) {
  createRoot(document.getElementById("root")!, { onUncaughtError: report }).render(<StrictMode>{content}</StrictMode>);
}
