"use on demand";
import { callInternal, item } from "../../rust/script.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { stringTaken, u32Taken, unitTaken } from "../model/outside.ts";

export class CallerSrcLoc implements Value {
  constructor(
    public str: CoreString,
    public line: u32,
    public column: u32,
  ) {}
}

/** `CallFrame.get_caller_src_loc` for the frame of the host function that is running. */
export function jsGlobalObjectGetCallerSrcLoc(): Pinned<CallerSrcLoc> {
  let str = CoreString.default();
  let line: u32 = 0;
  let column: u32 = 0;
  const all = callInternal("JSC__JSGlobalObject__getCallerSrcLoc", []);
  str = stringTaken(item(all, 1));
  line = u32Taken(item(all, 2));
  column = u32Taken(item(all, 3));
  unitTaken(item(all, 0));
  return new CallerSrcLoc(str, line, column);
}
