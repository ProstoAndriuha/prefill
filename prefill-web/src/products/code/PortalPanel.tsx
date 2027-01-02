import { usePortalController } from "./usePortalController";
import { PortalPanelView } from "./PortalPanelView";
import type { Props } from "./portal-tools";
export function PortalPanel(props: Props) {
 const controller = usePortalController(props);
 return <PortalPanelView c={controller} />;
}
