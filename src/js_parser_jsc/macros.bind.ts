import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::Macro" });

export const onSettled = b.fn({
  args: { value: b.any, context: b.promisePtr("crate::Macro::Invocation") },
  capability: "js",
  feature: "Macros",
  export: "Bun__Macro__onSettled",
});
