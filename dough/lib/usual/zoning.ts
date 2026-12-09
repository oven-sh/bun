import { resetLocalZone, setLocalZone } from "../../engine/builtins/date-zone.ts";

export function $turnZone(name: string | null): void {
  if (name === null) resetLocalZone();
  else if (name.length < 32) setLocalZone(name);
}
