import type { Area } from "../../src/system";

export const compiles = ["node:async_hooks", "node:querystring", "node:stream", "node:stream/promises", "node:url"];

export const patches: Area["patches"] = {
  "internal/shared": [
    [/(function hideFromStack\(.*\) \{)[^]*?\n\}/, "$1}"],
    // A bundle does not say where its code came from.
    [/(function isInsideNodeModules\(.*\) \{)[^]*?\n\}/, "$1 return true; }"],
    [/\$putByIdDirectPrivate\(kInternalSendOptions.*/, ""],
  ],
  "internal/url": [[/\$bindgen\(/g, `require("support")["$$bindgen"](`]],
  "node:async_hooks": [
    // The queue of ticks is the prelude's.
    [/^ *require\("internal\/process\/.*/gm, ";"],
    ["const asyncContext = $asyncContext;", ""],
    [/(?<=InternalField\()asyncContext/g, "$$asyncContext"],
  ],
};
