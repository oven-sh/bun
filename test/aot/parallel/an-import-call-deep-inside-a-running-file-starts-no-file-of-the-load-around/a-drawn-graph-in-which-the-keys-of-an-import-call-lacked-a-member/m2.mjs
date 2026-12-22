import { t3 } from "./m3.mjs";
import { t5 } from "./m5.mjs";
import r6 from "./m6.cjs";
import { t7 } from "./m7.mjs";
(globalThis.waits ??= []).push(
  import("node:os").then(names => "m2>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
export const t2 = "m2(" + [t3, t5, r6.t6, t7].join() + ")";
