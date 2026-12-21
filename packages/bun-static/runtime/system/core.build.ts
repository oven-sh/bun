import type { Area } from "../../src/system";

export const compiles = [
  "node:async_hooks",
  "node:querystring",
  "node:stream",
  "node:stream/promises",
  "node:url",
  ..."duplex passthrough readable transform writable".split(" ").map(name => "node:_stream_" + name),
];

export const patches: Area["patches"] = {
  "internal/shared": [
    [/\$?Object\.\$?(getOwnPropertyNames|getOwnPropertyDescriptor|defineProperty)(?=\((object|result)\b)/g, "$1"],
    [
      "function withMembers(",
      "const { getOwnPropertyNames, getOwnPropertyDescriptor, defineProperty } = Object;\nfunction withMembers(",
    ],
    [/(function hideFromStack\(.*\) \{)[^]*?\n\}/, "$1}"],
    // A bundle does not say where its code came from.
    [/(function isInsideNodeModules\(.*\) \{)[^]*?\n\}/, "$1 return true; }"],
    [/\$putByIdDirectPrivate\(kInternalSendOptions.*/, ""],
  ],
  "internal/streams/writable": [["Number(kDestroyed !== 0)", "1"]],
  "internal/url": [[/\$bindgen\(/g, `require("support")["$$bindgen"](`]],
  "internal/util/deprecate": [[/const codesWarned = .*/, "const codesWarned = $$codesWarned();"]],
  "node:async_hooks": [
    // The queue of ticks is the prelude's.
    [/^ *require\("internal\/process\/.*/gm, ";"],
    [/require\("internal\/async_hooks_tick"\)(?=\.tickInitHooks\.push)/, 'require("./ticks")'],
    ["const asyncContext = $asyncContext;", ""],
    [/(?<=InternalField\()asyncContext/g, "$$asyncContext"],
  ],
};
