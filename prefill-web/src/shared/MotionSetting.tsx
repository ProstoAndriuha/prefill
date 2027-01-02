import { useSyncExternalStore } from "react";
import { ChevronDown } from "./ChevronDown";
import { getMotion, setMotion, subscribeMotion, type Motion } from "./motion";
import "./motion.css";

export function MotionSetting() {
  const value = useSyncExternalStore(subscribeMotion, getMotion, getMotion);
  return <label className="prefill-motion-setting">
    <span>Motion<small>Across Prefill on this device</small></span>
    <span className="prefill-motion-select">
      <select aria-label="Motion" value={value} onChange={event => setMotion(event.target.value as Motion)}>
        <option value="system">System</option>
        <option value="full">Full</option>
        <option value="subtle">Subtle</option>
        <option value="reduced">Reduced</option>
      </select>
      <ChevronDown />
    </span>
  </label>;
}
