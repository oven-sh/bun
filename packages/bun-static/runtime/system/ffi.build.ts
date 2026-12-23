import type { Area } from "../../src/system";

export const patches: Area["patches"] = {
  "bun:ffi": [["globalThis.Bun.FFI", `require("./ffi").FFI`]],
};
