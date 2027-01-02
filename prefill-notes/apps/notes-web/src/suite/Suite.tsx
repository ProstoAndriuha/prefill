import { useSuiteController, type SuiteProps } from "./useSuiteController";
import { SuiteScreen } from "./SuiteScreen";
import { SuiteSettings } from "./SuiteSettings";

export default function Suite(props: SuiteProps) {
  const model = useSuiteController(props);
  if (model.settings) {
    return <SuiteSettings me={props.me} onBack={() => model.setSettings(false)} onOpenSecurity={(section) => model.account(() => (model.setSettings(false), props.onOpenSecurity(section)))} onLogout={() => model.account(props.onLogout)} />;
  }
  return <SuiteScreen model={model} />;
}
