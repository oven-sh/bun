"use on demand";
import { only } from "../../../../rust/vec.ts";
import { Relaxed, isWithThreads } from "dough";
import { IS_PUT_OFF } from "../../aot/load/import-meta-glob.ts";

export const DROPS_NAMES: Lasting<boolean[]> = only<boolean>(false);

export function putsOffC(): boolean {
  "use inline";
  const isPutOff = isWithThreads();
  let was = IS_PUT_OFF[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(IS_PUT_OFF, 0, was, was || isPutOff);
    isDone = old === was;
    was = old;
  }
  return isPutOff;
}
