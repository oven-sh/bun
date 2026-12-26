import { readFileSync } from "node:fs";
import { join } from "node:path";
import NodeErrors from "../jsc/bindings/ErrorCode.ts";
import jsclasses from "../jsc/bindings/js_classes.ts";

// This is a list of extra syntax replacements to do. Kind of like macros
// These are only run on code itself, not string contents or comments.
export const replacements: ReplacementRule[] = [
  { from: /\bthrow new TypeError\b/g, to: "$throwTypeError" },
  { from: /\bthrow new RangeError\b/g, to: "$throwRangeError" },
  { from: /\bnew TypeError\b/g, to: "$makeTypeError" },
  { from: /\bexport\s*default/g, to: "$exports =" },
];

/** `$<name>(` is `$makeErrorWithCode(<number>, `. The numbers are `Bun::ErrorCode` (generate-node-errors.ts). */
export const numberedErrorCodes: readonly { name: string; number: number }[] = NodeErrors.flatMap(
  ([code, _constructor, _name, ...otherConstructors]) => [
    code,
    ...otherConstructors.flatMap(constructor => (constructor == null ? [] : [`${code}_${constructor.name}`])),
  ],
).map((name, number) => ({ name, number }));

/** `$inherits<name>(` is `$inherits(<number>, `. */
export const numberedClasses: readonly { name: string; number: number }[] = jsclasses.map((name, number) => ({
  name,
  number,
}));

for (const { name, number } of numberedErrorCodes) {
  replacements.push({
    from: new RegExp(`\\b\\__intrinsic__${name}\\(`, "g"),
    to: `$makeErrorWithCode(${number}, `,
  });
}

for (const { name, number } of numberedClasses) {
  replacements.push({
    from: new RegExp(`\\b\\__intrinsic__inherits${name}\\(`, "g"),
    to: `$inherits(${number}, `,
  });
}

// These rules are run on the entire file, including within strings.
export const globalReplacements: ReplacementRule[] = [
  {
    from: /\bnotImplementedIssue\(\s*([0-9]+)\s*,\s*((?:"[^"]*"|'[^']+'))\s*\)/g,
    toRaw: "__intrinsic__makeTypeError(`${$2} is not implemented yet. See https://github.com/oven-sh/bun/issues/$1`)",
  },
  {
    from: /\bnotImplementedIssueFn\(\s*([0-9]+)\s*,\s*((?:"[^"]*"|'[^']+'))\s*\)/g,
    toRaw:
      "() => void __intrinsic__throwTypeError(`${$2} is not implemented yet. See https://github.com/oven-sh/bun/issues/$1`)",
  },
];

// This is a list of globals we should access using @ notation
// This prevents a global override attacks.
// Note that the public `Bun` global is immutable.
// undefined -> __intrinsic__undefined -> @undefined
export const globalsToPrefix = [
  "AbortSignal",
  "Array",
  "ArrayBuffer",
  "BigInt64Array",
  "BigUint64Array",
  "Buffer",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Infinity",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Promise",
  "ReadableByteStreamController",
  "ReadableStream",
  "ReadableStreamBYOBReader",
  "ReadableStreamBYOBRequest",
  "ReadableStreamDefaultController",
  "ReadableStreamDefaultReader",
  "TransformStream",
  "TransformStreamDefaultController",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "String",
  "RegExp",
  "WritableStream",
  "WritableStreamDefaultController",
  "WritableStreamDefaultWriter",
  "isFinite",
  "undefined",
];

replacements.push({
  from: new RegExp(`\\bextends\\s+(${globalsToPrefix.join("|")})`, "g"),
  to: "extends __no_intrinsic__%1",
});

// Classes and objects in ZigGlobalObject.lut.txt. `Blob` becomes `@natives.Blob` (NativeGlobals, ZigGlobalObject.cpp).
// Its functions are left out, except nativeFunctions: the one in `@natives` is not the one on globalThis.
export const nativeGlobals = Array.from(
  readFileSync(join(import.meta.dirname, "../jsc/bindings/ZigGlobalObject.lut.txt"), "utf8").matchAll(
    /^ +(\w+) +(\S+) +(\S+)$/gm,
  ),
)
  .filter(
    ({ 2: value, 3: kind }) =>
      /\b(CellProperty|ClassStructure)\b/.test(kind) || /ConstructorCallback$|::get\w+Constructor$/.test(value),
  )
  .map(({ 1: name }) => name)
  .filter(name => !globalsToPrefix.includes(name) && name !== "Bun" && name !== "process");

// What fake timers replace. As in Node, they don't stop the timers of builtin modules.
// Only the bare name is `@natives.setTimeout`. `globalThis.setTimeout` is what script sees, for node:timers.
export const nativeFunctions = [
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "clearImmediate",
  "queueMicrotask",
];

/** The defines for globalsToPrefix and nativeGlobals don't apply to `const { Blob } = globalThis`. */
export function assertNoDestructuredGlobalThis(source: string, file: string) {
  if (/}\s*=\s*globalThis\b/.test(source)) {
    throw new Error(
      `${file}: do not destructure globalThis, script may have replaced its properties. Write the bare name (\`Blob\`): the bundler turns it into a read that script cannot reach, see nativeGlobals in src/codegen/replacements.ts`,
    );
  }
}

/** --minify-syntax drops the `0,`: `bun run` would show a name where a debug build and a compiled program, which reads the file as it is written, show none. */
export function assertNoStoredFunctionBehindComma(source: string, file: string) {
  if (/[=:]\s*\(+\s*0\s*,\s*(?:(?:async\s+)?function\b|class\b|(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*=>)/.test(source)) {
    throw new Error(
      `${file}: do not write \`(0, function () {})\` for a function without a name: the bundler drops the \`0,\` and the function takes the name of the variable or the property it is stored to. Store it to a member (\`holder.method = function () {}\`): that gives no name`,
    );
  }
}

// These enums map to $<enum>IdToLabel and $<enum>LabelToId (ids start at 1)
// Make sure to define in ./builtins.d.ts
export const enums = {
  // Ids are the `bun_options_types::schema::api::Loader` discriminants
  // (JSBundler passes those numbers to BundlerPlugin.ts).
  Loader: [
    "jsx",
    "js",
    "ts",
    "tsx",
    "css",
    "file",
    "json",
    "jsonc",
    "toml",
    "wasm",
    "napi",
    "base64",
    "dataurl",
    "text",
    "bunsh",
    "sqlite",
    "sqlite_embedded",
    "html",
    "yaml",
    "json5",
    "md",
    "xml",
    "binary",
    "empty",
    "copy",
    "local-css",
    "global-css",
  ],
  // Indexed by `bun_ast::ImportKind`.
  ImportKind: [
    "entry-point-run",
    "entry-point-build",
    "import-statement",
    "require-call",
    "dynamic-import",
    "require-resolve",
    "import-rule",
    "import-rule", // with conditions
    "url-token",
    "composes-from",
    "import-statement", // of an HTML file, on the server
    "internal",
  ],
};

export interface Target {
  debug: boolean;
  /** As `process.platform` and `process.arch` have them. */
  platform: string;
  arch: string;
}

const constants = {
  // `bun compile` replaces the value: false in an executable that refuses code that was not compiled into it.
  "CAN_LOAD_CODE_AT_RUN_TIME": "true",
  "CAN_LOAD_ADDONS_AT_RUN_TIME": "true",
  // `bun compile` replaces the value: false for a program that never names node:cluster.
  "CAN_BE_CLUSTER_WORKER": "true",
  // `bun compile` replaces the value: false, but for a test run one of whose tests replaces a built-in function.
  "CAN_REPLACE_BUILT_INS": "true",
  // `bun compile` replaces the value: false, but for a test run one of whose tests replaces a built-in function. A name that is added to a prototype leaves it false.
  "CAN_REPLACE_BUILT_IN_FUNCTIONS": "true",
  "CAN_REPLACE_PROTOTYPE_FUNCTIONS": "true",
  // `bun compile` replaces the value: false for a program that asks `process` only for what Bun gives it.
  "PROCESS_REACHES_CODE_ON_ITS_PROTOTYPES": "true",
  // `bun compile` replaces the value: false for a program that cannot tell whether node:events was loaded.
  "WARNINGS_LOAD_NODE_EVENTS": "true",
  // `bun compile` replaces the value: false for a program that cannot load node:path, and so cannot have replaced its functions.
  "CAN_LOAD_NODE_PATH": "true",
  // `bun compile` replaces the value: false for a program that has node:tls only because another module loads it.
  "CAN_LOAD_NODE_TLS": "true",
  // `bun compile` replaces the value: true where these files are compiled ahead of time.
  "IS_COMPILED_AHEAD_OF_TIME": "false",
};

/** What the enums define, by the name without the `$`. */
export const enumDefines: Record<string, string> = Object.fromEntries(
  Object.entries(enums).flatMap(([name, keys]) => [
    [`${name}IdToLabel`, "[" + keys.map(k => `"${k}"`).join(", ") + "]"],
    [`${name}LabelToId`, "{" + keys.map((k, i) => `"${k}": ${i + 1}`).join(", ") + "}"],
  ]),
);

/** The bundler's `define`. */
export function definesFor({ debug, platform, arch }: Target): Record<string, string> {
  const define: Record<string, string> = {
    "process.env.NODE_ENV": JSON.stringify(debug ? "development" : "production"),
    "IS_BUN_DEVELOPMENT": String(debug),
    ...constants,
    "process.platform": JSON.stringify(platform),
    "process.arch": JSON.stringify(arch),
  };
  for (const name of globalsToPrefix) define[name] = "__intrinsic__" + name;
  for (const name of nativeGlobals) define[name] = define["globalThis." + name] = "__intrinsic__natives." + name;
  for (const name of nativeFunctions) define[name] = "__intrinsic__natives." + name;
  for (const [name, value] of Object.entries(enumDefines)) define["__intrinsic__" + name] = value;
  return define;
}

export interface ReplacementRule {
  from: RegExp;
  to?: string;
  toRaw?: string;
}

/** Applies source code replacements as defined in `globalReplacements` */
export function applyGlobalReplacements(src: string) {
  let result = src;
  for (const replacement of globalReplacements) {
    result = result.replace(replacement.from, replacement.toRaw ?? replacement.to!.replaceAll("$", "__intrinsic__"));
  }
  return result;
}
