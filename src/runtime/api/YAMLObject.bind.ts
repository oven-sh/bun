import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::api::yaml_object" });

export const ParseOptions = b.dictionary({ uniqueKeys: b.bool.optional }, { allowArray: true, reportedAs: "options" });
/** A function is refused, to keep its place for a reviver. `documents.map(Bun.YAML.parse)` passes an index, which is ignored. */
export const ParseOptionsArgument = b.union({ reviver: b.callable, options: ParseOptions, ignored: b.any });

export const YAML = b.namespace({
  parse: {
    /** A key that is a sequence or a mapping is converted to a string, which can run JavaScript, once the input is parsed. */
    args: {
      input: b.bytes({
        from: ["string", "buffer", "blob"],
        otherwise: "toString",
        shared: "copied",
        held: "handle",
      }),
      options: ParseOptionsArgument,
    },
    returns: b.any,
    capability: "js",
    throws: true,
  },
  stringify: {
    args: { value: b.any, replacer: b.any, space: b.any },
    returns: b.any,
    capability: "js",
    throws: true,
  },
});
