import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::resolver_jsc" });

export const _nodeModulePaths = b.fn({ args: { path: b.string.allowStringObject }, returns: b.array(b.string) });

const text = b.string.loose.utf8;
const js = { returns: b.any, capability: "js", throws: true } as const;

/** What the loader resolves the name of a builtin module to. */
export const keyOfBuiltinModule = b.fn({ ...js, args: { specifier: text } });

/** `[path, type]` of the nearest package.json above `file`. */
export const packageScope = b.fn({ ...js, args: { file: text } });

/** Of the package that `specifier` starts with. */
export const packageJSONPath = b.fn({ ...js, args: { specifier: text, importer: text } });

/** "exports", or "imports" if `request` starts with `#`, of the package.json that has this text. */
export const resolveInPackageJSON = b.fn({
  ...js,
  args: { path: text, contents: text, request: text, conditions: b.array(text.owned), importer: text, isESM: b.bool },
});
