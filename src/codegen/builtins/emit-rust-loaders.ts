import { GeneratorError } from "./declarations.ts";
import { emitSlice, formatBuiltinId } from "./emit-rust-ids.ts";
import type { ModelBuiltin, TableModel } from "./model.ts";

// The names that `loadsMachineCodeAs` gives to loaders whose every built-in is marked LoadsCodeWithoutJSAccess: what they load is handed no napi_env and no napi_value.
// A name with a built-in that lacks the mark is left out, so --trim keeps for it all that a native addon could reach.
export function emitRustLoaders(model: TableModel): string {
  const loaders = new Map<ModelBuiltin, ModelBuiltin[]>();
  for (const builtin of model.builtins) {
    const named = builtin.loadsMachineCodeAs;
    if (named === null) continue;
    const builtins = loaders.get(named) ?? [];
    builtins.push(builtin);
    loaders.set(named, builtins);
  }
  const withoutAccess: ModelBuiltin[] = [];
  for (const [named, builtins] of loaders) {
    const marked = builtins.filter(({ marks }) => marks.includes("LoadsCodeWithoutJSAccess"));
    if (marked.length === builtins.length) withoutAccess.push(named);
    else if (marked.length > 0) {
      const unmarked = builtins.filter(builtin => !marked.includes(builtin)).map(({ text }) => text);
      throw new GeneratorError(
        `${named.text}: some of the built-ins that load machine code under this name are marked LoadsCodeWithoutJSAccess, and these are not: ${unmarked.join(", ")}`,
      );
    }
  }
  withoutAccess.sort((left, right) => left.id - right.id);
  return emitSlice("static LOADERS_WITHOUT_JS_ACCESS: &[BuiltinId]", withoutAccess.map(formatBuiltinId));
}
