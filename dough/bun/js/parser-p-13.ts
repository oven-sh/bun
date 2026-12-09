import { isText } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { BindingTag } from "./ast-binding.ts";
import { ImportKind, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { exprDataAsEString } from "./ast-expr-2.ts";
import { BProperty } from "./ast-b.ts";
import { LocRef } from "./ast-nodes.ts";

/**
 * `require()` of an ES module returns a copy of the namespace with
 * `__esModule` set, and reads `default` off `module.exports`: neither name is
 * the export the linker would bind.
 */
export function isRequireMarker(record: ImportRecord, name: Uint8Array): boolean {
  return record.kind === ImportKind.Require && (isText(name, "default") || isText(name, "__esModule"));
}

/**
 * The property walk of `try_track_dynamic_import_destructure`, which does not
 * depend on the parser's const generics: validate the pattern, record each
 * key into `map`, and hand back the trailing `...rest` binding if any.
 */
export function recordDestructuredAliases(
  map: BytesMap<LocRef>,
  properties: Fixed<BProperty>,
  keepAll: boolean,
): [SymbolRef, Loc] | null | undefined {
  let restRef: [SymbolRef, Loc] | null = null;
  for (let i = 0; i < properties.length; i++) {
    const prop = properties[i];
    if ((prop.flags & (1 << PropertyFlag.IsSpread)) !== 0) {
      // An exported `...rest` is observed whole by importers of this file.
      if (i + 1 !== properties.length || keepAll) return undefined;
      const data = prop.value.data;
      if (data.kind !== BindingTag.BIdentifier) return undefined;
      const id = data.value;
      restRef = [id.ref, prop.value.loc];
      continue;
    }
    if ((prop.flags & (1 << PropertyFlag.IsComputed)) !== 0) return undefined;
    const found = exprDataAsEString(prop.key.data);
    if (found === null) return undefined;
  }
  for (const prop of properties) {
    if ((prop.flags & (1 << PropertyFlag.IsSpread)) !== 0) continue;
    const alias = exprDataAsEString(prop.key.data)!.slice();
    // `Ref::NONE` keeps the alias regardless of whether the local is
    // read: a default value makes reading the (possibly absent) export
    // observable, a nested pattern reads through it, and a repeated key
    // (`{x, x: y}`) has two locals.
    const data = prop.value.data;
    const localRef =
      data.kind === BindingTag.BIdentifier && !keepAll && prop.defaultValue === null && !map.has(alias) ? data.value.ref : NO_REF;
    const result = map.set(alias, new LocRef(prop.key.loc, localRef));
  }
  return restRef;
}
