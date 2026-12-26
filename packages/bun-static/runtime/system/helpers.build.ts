import type { Area } from "../../src/system";

export const patches: Area["patches"] = {
  // In aborted(), which is left to the engine.
  "node/util": [
    ["$resolvePromiseWithFirstResolvingFunctionCallCheck(", "("],
    [/\$newPromise\(\)/, "undefined"],
  ],
};
