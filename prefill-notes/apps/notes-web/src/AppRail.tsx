import { AppRail as SharedAppRail } from "../../../../prefill-web/src/AppRail";
import { switchApp } from "./handoff";
import type { ComponentProps } from "react";

export { RailGlyph, RAIL_APPS } from "../../../../prefill-web/src/AppRail";
export type { AppId, RailId } from "../../../../prefill-web/src/AppRail";
export { AppMenuButton, useAppMenu } from "../../../../prefill-web/src/AppSwitcher";

export function AppRail(props: Omit<ComponentProps<typeof SharedAppRail>, "switchApp">) {
  return <SharedAppRail {...props} switchApp={switchApp} />;
}
