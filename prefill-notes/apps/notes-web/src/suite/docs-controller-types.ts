import type { renderDocsFormatPanel } from "./renderDocsFormatPanel";
import type { useDocsController } from "./useDocsController";
import type { useDocsMenus } from "./useDocsMenus";
import type { useDocsControls } from "./useDocsControls";

export type DocsBase = NonNullable<ReturnType<typeof useDocsController>>;
export type DocsController = DocsBase & ReturnType<typeof useDocsMenus> & ReturnType<typeof useDocsControls> & { formatPanel: ReturnType<typeof renderDocsFormatPanel> };
