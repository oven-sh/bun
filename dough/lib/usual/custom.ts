import { $asRecord, $inspectAny, $painter } from "./inspecting.ts";
import type { $InspectOptions } from "./inspecting.ts";

function optionsOf(p: $Printer, isOpen) {
  if (isOpen) return $asRecord({ stylize: $painter(p.hasColors), depth: p.deepest, colors: p.hasColors });
  const options: $InspectOptions = { stylize: $painter(p.hasColors), depth: p.deepest, colors: p.hasColors };
  return options;
}

/** What has a method for `util.inspect` */
export function $showsItself<T>(p: $Printer, it: T): void {
  $asMade(it[Symbol.$inspect](Math.max(p.deepest - p.depth, 0), optionsOf(p, $hasMember(it, "$shape") || $hasNoTypes()), $inspectAny), said => {
    if (typeof said === "string") p.out.add(said);
    else if (typeof said === "object" && said !== null && $isSameObject(said, it)) p.plainly(it);
    else p.value(said);
  });
}

/** An heir of a class of the library */
export function $hasShownItself(p: $Printer, it: unknown, method: unknown): boolean {
  const said = $call3(method, it, Math.max(p.deepest - p.depth, 0), optionsOf(p, true), $inspectAny);
  if (typeof said === "string") p.out.add(said);
  else if (said !== it) p.value(said);
  return said !== it;
}
