import type { Area } from "../../src/system";

const FORMATS = ["DateTimeFormat", "NumberFormat", "RelativeTimeFormat", "ListFormat", "Locale"] as const;

export const data = {
  poolSize: Buffer.poolSize,
  unsafeNames: Object.keys(Bun.unsafe),
  diffNames: Object.keys((Bun as any).diff),
  /** Each member of the prototype, and whether it is a getter. */
  intlMembers: Object.fromEntries(
    FORMATS.map(name => [
      name,
      Object.entries(Object.getOwnPropertyDescriptors(Intl[name].prototype)).map(([key, d]) => [key, !!d.get]),
    ]),
  ),
};

export const patches: Area["patches"] = {
  "internal/util/inspect": [
    [`require("internal/primordials")`, `require("./inspecting")`],
    ["Bun.enableANSIColors", "false"],
    // The intrinsic only takes two here.
    ["columns = $min(", "columns = Math.min("],
    [/\$requireMap\.\$get\("buffer"\).*INSPECT_MAX_BYTES;/, "50;"],
    // With this word, the build would take the program for one that changes the setting.
    [/INSPECT_MAX_BYTES/g, "maxBytes"],
    [
      /^function formatValue\(ctx, value, recurseTimes.*/m,
      "$& if (primordials.isForeign(value)) return primordials.formatInEngine(ctx, value, recurseTimes);",
    ],
    [/\$peekPromiseStatus\(promise\)/, "$$prelude.stateOfPromise(promise)[0]"],
    [/\$peekPromiseSettledValue\(promise\)/, "$$prelude.stateOfPromise(promise)[1]"],
    [/(^function getProxyDetails\(.*)[^]*?\n\}/m, "$1 return primordials.proxyDetails(proxy, withHandler); }"],
    [/\$newCppFunction\("ObjectBindings.cpp", "jsFunctionLikenessOf", 1\)/, "value => value"],
    // Those with entries are foreign.
    [/(^function previewEntries\(.*)[^]*?\n\}/m, "$1 return []; }"],
  ],
};
