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
    [`Symbol("customPromisifyArgs")`, `__annotations.symbol("promisify", "customPromisifyArgs")`],
  ],
  // This may load after the program has added such a name to all objects.
  "internal/streams/duplex": [
    [
      "Duplex.prototype[method] ||=",
      "if (!Duplex.prototype[method] || Duplex.prototype[method] === {}[method]) Duplex.prototype[method] =",
    ],
  ],
  "internal/streams/writable": [
    ["Number(kDestroyed !== 0)", "1"],
    // The callback of a failed write of TLS may end its request. That uncorks the socket, and the write would get a second callback.
    [
      "clearBuffer(this, state);",
      `if ((state[kState] & kErrored) === 0 || !$$optional("./handles")?.isOverStream(this)) $&`,
    ],
  ],
  "internal/url": [[/\$bindgen\(/g, `require("support")["$$bindgen"](`]],
  "internal/util/deprecate": [[/const codesWarned = .*/, "const codesWarned = $$codesWarned();"]],
  "node:async_hooks": [
    // The queue of ticks is the prelude's.
    [/^ *require\("internal\/process\/.*/gm, ";"],
    [/require\("internal\/async_hooks_tick"\)(?=\.tickInitHooks\.push)/, 'require("./ticks")'],
    // A call may overflow the stack on the way out, where the one on the way in was inlined.
    [/var head = get\(\);[^]*?beforeValue\)\);\s*\}/, "try { $& } catch (error) { set(prior); throw error; }"],
    [/(?<!function |[.\w])set\(/g, "$$sys.setContext("],
    ["const asyncContext = $asyncContext;", ""],
    ["frameMutations++;", "$& $$prelude.tellOfMask();"],
    ["let frameMutations = 0;", "$& $$prelude.hooks.disabled = () => frameMutations++;"],
    [/(?<=InternalField\()asyncContext/g, "$$asyncContext"],
  ],
};
