import type { Area } from "../../src/system";

const FORMATS = [
  "DateTimeFormat",
  "NumberFormat",
  "RelativeTimeFormat",
  "ListFormat",
  "Locale",
  "PluralRules",
  "DisplayNames",
] as const;

/** The names of the options that any of them reads. */
function intlOptions() {
  const names = new Set<string | symbol>();
  for (const name of [...FORMATS, "Collator", "Segmenter"] as const) {
    if (name === "Locale") continue;
    const get = (_: object, key: string | symbol) => (
      names.add(key),
      name === "DisplayNames" && key === "type" ? "region" : undefined
    );
    new Intl[name]("en", new Proxy({} as any, { get }));
  }
  return [...names];
}

export const data = {
  poolSize: Buffer.poolSize,
  unsafeNames: Object.keys(Bun.unsafe),
  diffNames: Object.keys((Bun as any).diff),
  intlOptions: intlOptions(),
  numberingSystems: Intl.supportedValuesOf("numberingSystem"),
  intlUnits: Intl.supportedValuesOf("unit"),
  /** Each member of the prototype, whether it is a getter, and its length. */
  intlMembers: Object.fromEntries(
    FORMATS.map(name => [
      name,
      Object.entries(Object.getOwnPropertyDescriptors(Intl[name].prototype)).map(([key, d]) => [
        key,
        !!d.get,
        d.value?.length ?? 0,
      ]),
    ]),
  ),
};

export const patches: Area["patches"] = {
  // It tries each method, also one that the engine's code has added and that only takes the engine's collections.
  "internal/primordials": [["desc.value.length === 0", "$& && !$$prelude.isHost(desc.value)"]],
  "internal/util/inspect": [
    [`require("internal/primordials")`, `require("./inspecting")`],
    ["Bun.enableANSIColors", "($$sys.consoleHasColors(1) || $$sys.consoleHasColors(2))"],
    // The intrinsic only takes two here.
    ["columns = $min(", "columns = Math.min("],
    [/\$requireMap\.\$get\("buffer"\).*INSPECT_MAX_BYTES;/, "50;"],
    // With this word, the build would take the program for one that changes the setting.
    [/INSPECT_MAX_BYTES/g, "maxBytes"],
    [
      /^function formatValue\(ctx, value, recurseTimes.*/m,
      "$& if (primordials.isForeign(value, ctx)) return primordials.formatInEngine(ctx, value, recurseTimes);",
    ],
    [/\$peekPromiseStatus\(promise\)/, "$$prelude.stateOfPromise(promise)[0]"],
    [/\$peekPromiseSettledValue\(promise\)/, "$$prelude.stateOfPromise(promise)[1]"],
    [/(^function getProxyDetails\(.*)[^]*?\n\}/m, "$1 return primordials.proxyDetails(proxy, withHandler); }"],
    [/\$newCppFunction\("ObjectBindings.cpp", "jsFunctionLikenessOf", 1\)/, "value => value"],
    // Those with entries are foreign.
    [/(^function previewEntries\(.*)[^]*?\n\}/m, "$1 return []; }"],
  ],
};
