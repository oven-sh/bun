import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::api::bundler_plugin" });

const feature = "Bundler";
const text = b.string.otherAsNull;
const number = b.f64.otherAsNull;
/** A request that `plugin` has not answered. */
const request = { plugin: b.any, id: b.u64 } as const;

// Plugins pass on the messages of other tools, so what has another shape is ignored.
export const PluginLocation = b.dictionary(
  {
    file: text,
    namespace: { type: text, rustName: "path_namespace" },
    line: number,
    column: number,
    length: number,
    lineText: text,
  },
  { allowArray: true },
);
const location = PluginLocation.otherAsNull;
const anyValue = { allowArray: true, nonObjectAsEmpty: true } as const;
export const PluginNote = b.dictionary({ text, location }, anyValue);
export const PluginMessage = b.dictionary(
  { text: { type: text, altNames: ["message"] }, location, notes: b.array(PluginNote).otherAsNull },
  anyValue,
);
export const PluginMessageOrText = b.union({ text: b.string, message: PluginMessage });
export const PluginMessages = b.dictionary(
  { errors: b.array(PluginMessageOrText).nullable, warnings: b.array(PluginMessageOrText).nullable },
  { fromJS: true, nonObjectAsEmpty: true, reportedAs: "" },
);

export const addMessages = b.fn({ feature, args: { ...request, messages: PluginMessages } });
export const toBuildMessages = b.fn({
  feature,
  capability: "js",
  throws: true,
  args: { messages: PluginMessages },
  returns: b.any,
});
export const importAttributes = b.fn({ feature, args: request, returns: b.record(b.string.utf8).optional });
export const isRedundantType = b.fn({ feature, args: { ...request, value: b.string.utf8 }, returns: b.bool });
export const hasFrameworkCode = b.fn({ feature, args: { ...request, path: b.string.utf8 }, returns: b.bool });
export const noteAttributesAreRead = b.fn({ feature, args: request });
export const suffix = b.fn({ feature, args: request, returns: b.string.utf8 });
export const absolutePath = b.fn({ feature, args: request, returns: b.string.utf8.optional });
export const pluginDataIndex = b.fn({ feature, args: request, returns: b.u32.optional });
export const placePluginData = b.fn({ feature, args: { ...request, end: b.u32 }, returns: b.u32 });
export const buildId = b.fn({ feature, args: request, returns: b.u32.optional });

export const PluginResolved = b.dictionary({
  path: b.string,
  namespace: { type: b.string, rustName: "path_namespace" },
  suffix: b.string,
  external: b.bool,
  sideEffects: b.bool,
});
export const PluginResolution = b.dictionary(
  { resolved: PluginResolved.optional, errors: b.array(b.string), warnings: b.array(b.string) },
  { nullPrototype: true },
);
export const resolve = b.fn({
  feature,
  args: { ...request, path: b.string.utf8, resolveDir: b.string.utf8, kind: b.u8 },
  returns: PluginResolution,
});
