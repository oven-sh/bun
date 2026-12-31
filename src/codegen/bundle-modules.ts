// This script is run when you change anything in src/js/*
//
// Documentation is in src/js/README.md
//
// Originally, the builtin bundler only supported function files, but then the module files were
// added to this, which has made this entire setup extremely convoluted and a mess.
//
// One day, this entire setup should be rewritten, but also it would be cool if Bun natively
// supported macros that aren't json value -> json value. Otherwise, I'd use a real JS parser/ast
// library, instead of RegExp hacks.
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { readBuiltinUses } from "../../scripts/build/trim/builtin-uses.ts";
import { featureNamed } from "../../scripts/build/trim/features.ts";
import jsclasses from "../jsc/bindings/js_classes.ts";
import { sliceSourceCode } from "./builtin-parser.ts";
import { nativeCalls, specifierOf } from "./builtins-manifest-model.ts";
import { Guards } from "./builtins/guards.ts";
import { bundleEach } from "./bundle-each.ts";
import { bundleBuiltinFunctions } from "./bundle-functions.ts";
import { createAssertClientJS, createLogClientJS } from "./client-js.ts";
import { getJS2NativeCPP } from "./generate-js2native.ts";
import { fail, readOptions, writeOutputs, type Outputs } from "./generator.ts";
import { checkAscii, engineStamp, errorIn, importPath, isTypeScriptSource, sourceStamp } from "./helpers.ts";
import { createInternalModuleRegistry, idToEnumName } from "./internal-module-registry-scanner.ts";
import { encodeLazyFunctionTable, findLazyFunctions } from "./lazy-function-table.ts";
import { recordedPointer, removableFeatures } from "./removable-entry-points.ts";
import { assertNoDestructuredGlobalThis, assertNoStoredFunctionBehindComma, definesFor } from "./replacements.ts";
import { dictionaryOfTextPatches, encodeTextPatch } from "./text-patch.ts";

const options = readOptions({
  debug: "flag",
  platform: "text",
  arch: "text",
  codegenPath: "path",
  typesPath: "path",
  /** Where a debug build loads the modules from. */
  modulesPath: "path",
  typesOnly: "list?",
  webkitVersion: "text",
  /** engine-directory.ts reads it. */
  engineDirectory: "path?",
  builtinUses: "path?",
});
const { debug, codegenPath, typesPath, builtinUses } = options;
const macros = { debug, typesOnly: new Set(options.typesOnly) };
const generated: Outputs = new Map();

const guards = new Guards(builtinUses === undefined ? { entries: [] } : readBuiltinUses(builtinUses));
const features = removableFeatures();
const featureOfId = (id: string, n: number) => {
  const specifier = n < nativeStartIndex ? specifierOf(id) : id;
  return specifier === undefined ? undefined : guards.ofModule(specifier)?.feature;
};

const BASE = path.join(import.meta.dirname, "../js");
// The comments of a bundle name its files from here.
process.chdir(path.join(BASE, "../.."));

const { moduleList, nativeModuleEnumToId, nativeModuleEnums, requireTransformer, nativeStartIndex } =
  createInternalModuleRegistry(BASE);
const jsModules = moduleList.slice(0, nativeStartIndex);

const transpiler = new Bun.Transpiler({ loader: "tsx" });

function preprocessModule(id: string): string {
  const file = path.join(BASE, id);
  // A module of compiled programs alone: nothing that `bun run` evaluates asks for it.
  const input = fs.existsSync(file)
    ? fs.readFileSync(file, "utf8")
    : `throw new Error(${JSON.stringify(id + " is a module of compiled programs alone")});\nexport default undefined;\n`;
  assertNoStoredFunctionBehindComma(input, id);

  if (!/\bexport\s+(?:function|class|const|default|{)/.test(input)) {
    if (input.includes("module.exports")) {
      throw new Error(
        "Do not use CommonJS module.exports in ESM modules. Use `export default { ... }` instead. See src/js/README.md",
      );
    } else {
      throw new Error("Internal modules must have at least one ESM export statement. See src/js/README.md");
    }
  }

  // TODO: there is no reason this cannot be converted automatically.
  // import { ... } from '...' -> `const { ... } = require('...')`
  const scannedImports = transpiler.scan(input);
  for (const imp of scannedImports.imports) {
    if (imp.kind === "import-statement") {
      let isBuiltin = true;
      try {
        if (!builtinModules.includes(imp.path)) {
          requireTransformer(imp.path, id);
        }
      } catch {
        isBuiltin = false;
      }
      if (isBuiltin) {
        throw new Error(
          `Cannot use ESM import statement within builtin modules. Use require("${imp.path}") instead. See src/js/README.md`,
        );
      }
    }
  }

  if (scannedImports.exports.includes("default") && scannedImports.exports.length > 1) {
    throw new Error(
      "Using `export default` AND named exports together in builtin modules is unsupported. See src/js/README.md",
    );
  }
  const importStatements: string[] = [];

  const processed = sliceSourceCode(
    "{" +
      input
        .replace(
          /\bimport(\s*type)?\s*(\{[^}]*\}|(\*\s*as)?\s[a-zA-Z0-9_$]+)\s*from\s*['"][^'"]+['"]/g,
          stmt => (importStatements.push(stmt), stmt.replace(/.+/g, "")),
        )
        .replace(/export\s*{\s*}\s*;/g, ""),
    macros,
    x => requireTransformer(x, id),
  );
  if (processed.rest.trim() !== "") {
    throw new Error(
      `sliceSourceCode truncated ${id} — likely a regex literal that builtin-parser.ts took for a division. ` +
        `Leftover starts: ${processed.rest.slice(0, 80)}`,
    );
  }
  // The imports go last, so that an error of the bundler has the line of the source.
  let fileToTranspile = `${processed.result.slice(1)}
;$$EXPORT$$(__intrinsic__exports).$$EXPORT_END$$;
${importStatements.join("\n")}
`;

  // Attempt to optimize "$exports = ..." to a variableless return
  // otherwise, declare $exports so it works.
  let exportOptimization = false;
  fileToTranspile = fileToTranspile.replace(
    /__intrinsic__exports\s*=\s*(.*|.*\{[^\}]*}|.*\([^\)]*\))\n+\s*\$\$EXPORT\$\$\(__intrinsic__exports\).\$\$EXPORT_END\$\$;/,
    (_, a) => {
      exportOptimization = true;
      return "$$EXPORT$$(" + a.replace(/;$/, "") + ").$$EXPORT_END$$;";
    },
  );
  if (!exportOptimization) {
    fileToTranspile = `var $;` + fileToTranspile.replaceAll("__intrinsic__exports", "$");
  }
  // Checks the input, since --minify-syntax turns `var a = globalThis.a; var b = globalThis.b;` into a destructuring.
  assertNoDestructuredGlobalThis(fileToTranspile, id);
  return fileToTranspile;
}

const preprocessed = new Map<string, string>();
for (const id of jsModules) {
  try {
    preprocessed.set(id, preprocessModule(id));
  } catch (thrown) {
    fail(errorIn(`src/js/${id}`, thrown));
  }
}

function finishModule(id: string, output: string): string {
  const file_path = id.slice(0, -3) + ".js";
  let captured = `(function (){${output.trim()}})`;
  const usesDebug = output.includes("$debug_log");
  const usesAssert = output.includes("$assert");
  captured =
    captured
      .replace(/\$\$EXPORT\$\$\((.*)\).\$\$EXPORT_END\$\$;/, "return $1")
      .replace(/]\s*,\s*__(debug|assert)_end__\)/g, ")")
      .replace(/]\s*,\s*__debug_end__\)/g, ")")
      .replace(/import.meta.require\((.*?)\)/g, () => {
        throw new Error(`Builtin Bundler: do not use import.meta.require() (in ${file_path}))`);
      })
      .replace(/return \$\nexport /, "return")
      .replace(/__intrinsic__/g, "@")
      .replace(/__no_intrinsic__/g, "") + "\n";
  captured = captured.replace(
    /function\s*\(.*?\)\s*{/,
    '$&"use strict";' +
      (usesDebug
        ? createLogClientJS(
            file_path.replace(".js", ""),
            idToPublicSpecifierOrEnumName(file_path).replace(/^node:|^bun:/, ""),
          )
        : "") +
      (usesAssert ? createAssertClientJS(idToPublicSpecifierOrEnumName(file_path).replace(/^node:|^bun:/, "")) : ""),
  );
  const errors = [...captured.matchAll(/@bundleError\((.*)\)/g)];
  if (errors.length) {
    throw new Error(`Errors in ${id}:\n${errors.map(x => x[1]).join("\n")}`);
  }

  return captured;
}

async function bundleModules(texts: Map<string, string>, define: Record<string, string>) {
  const bundled = await bundleEach(BASE, texts, {
    minify: { syntax: !debug, keepNames: !debug },
    external: [...builtinModules],
    define: { ...definesFor(options), __intrinsic__debug: debug ? "$debug_log_enabled" : "false", ...define },
  });
  return new Map(Array.from(bundled, ([id, output]) => [id, finishModule(id, output)]));
}

/** What the engine evaluates, by the id of the module. A debug build loads one file for each, which asks for threads at run time. */
const outputs = await bundleModules(preprocessed, debug ? {} : { USES_THREADS: "false" });
for (const [id, output] of outputs)
  generated.set(path.join(options.modulesPath, id.slice(0, -3) + ".js"), Buffer.from(output));

/** What a process with threads evaluates in their place. The executable holds only the differences. */
const outputsWithThreads = debug
  ? new Map<string, string>()
  : await bundleModules(new Map([...preprocessed].filter(([, text]) => /\bUSES_THREADS\b/.test(text))), {
      USES_THREADS: "true",
    });

/**
 * Physical layout order for the module-source blob: DFS post-order over the
 * static require() graph, so each module sits contiguous with its transitive
 * dependencies. Loading any builtin then reads one contiguous run of pages
 * instead of touching sources scattered across the blob. Roots are visited in
 * a fixed order (the popular entry modules first) so the layout is
 * deterministic; the graph over-approximates lazy requires, which only makes
 * neighbours of things that *might* co-load — free for layout.
 */
function layoutOrder(modules: string[], outputs: Map<string, string>): string[] {
  // The bundled sources already have require() rewritten to registry lookups,
  // `internalModuleRegistry, <index>` — the index is the position in
  // `modules`, which makes the edge list unambiguous.
  const requireRe = /internalModuleRegistry, ?(\d+)/g;
  const deps = new Map<string, string[]>();
  for (const id of modules) {
    const src = outputs.get(id)!;
    const edges = new Set<string>();
    for (const m of src.matchAll(requireRe)) {
      const dep = modules[Number(m[1])];
      if (dep && dep !== id) edges.add(dep);
    }
    deps.set(id, [...edges]);
  }
  const hotRoots = [
    "node/fs.ts",
    "node/path.ts",
    "node/os.ts",
    "node/util.ts",
    "node/events.ts",
    "node/stream.ts",
    "node/child_process.ts",
    "node/crypto.ts",
    "node/http.ts",
    "node/https.ts",
    "node/net.ts",
    "node/url.ts",
    "node/buffer.ts",
    "node/tty.ts",
    "node/worker_threads.ts",
    "node/zlib.ts",
    "node/assert.ts",
    "node/timers.ts",
  ];
  const roots = [...hotRoots.filter(r => deps.has(r)), ...modules];
  const emitted = new Set<string>();
  const order: string[] = [];
  const visit = (id: string) => {
    if (emitted.has(id)) return;
    emitted.add(id);
    for (const dep of deps.get(id) ?? []) visit(dep);
    order.push(id);
  };
  for (const root of roots) visit(root);
  return order;
}

function idToPublicSpecifierOrEnumName(id: string) {
  if (id === "internal-for-testing.ts") return "bun:internal-for-testing"; // not in the `bun/` folder because it's added conditionally
  id = id.replace(/\.[mc]?[tj]s$/, "");
  if (id.startsWith("node/")) {
    return "node:" + id.slice(5).replaceAll(".", "/");
  } else if (id.startsWith("bun/")) {
    return "bun:" + id.slice(4).replaceAll(".", "/");
  } else if (id.startsWith("internal/")) {
    return "internal:" + id.slice(9).replaceAll(".", "/");
  } else if (id.startsWith("thirdparty/")) {
    return id.slice(11).replaceAll(".", "/");
  }
  return idToEnumName(id);
}

const functions = await bundleBuiltinFunctions({ ...options, ...macros, requireTransformer });
generated.set(path.join(codegenPath, "WebCoreJSBuiltins.cpp"), functions.cpp);
generated.set(path.join(codegenPath, "WebCoreJSBuiltins.h"), functions.header);
generated.set(path.join(codegenPath, "BunBuiltinNames+extras.h"), functions.additionalPrivateNamesHeader);
generated.set(path.join(typesPath, "WebCoreJSBuiltins.d.ts"), functions.types);

nativeCalls(macros.typesOnly);

// This is a file with a single macro that is used in defining InternalModuleRegistry.h
generated.set(
  path.join(codegenPath, "InternalModuleRegistry+numberOfModules.h"),
  `#define BUN_INTERNAL_MODULE_COUNT ${moduleList.length}
#define BUN_NATIVE_MODULE_START_INDEX ${nativeStartIndex}
`,
);

// This code slice is used in InternalModuleRegistry.h for inlining the enum. I dont think we
// actually use this enum but it's probably a good thing to include.
generated.set(
  path.join(codegenPath, "InternalModuleRegistry+enum.h"),
  `${
    moduleList
      .map((id, n) => {
        return `${idToEnumName(id)} = ${n},`;
      })
      .join("\n") + "\n"
  }
`,
);

// The ids replacements.ts compiles `$inherits*()` calls to, inlined into an enum in ZigGlobalObject.cpp.
generated.set(path.join(codegenPath, "JSClasses+enum.h"), jsclasses.map((name, id) => `${name} = ${id},\n`).join(""));

// The bundled JS sources (builtin functions + internal modules) are linked into
// the executable as one contiguous read-only blob via `.incbin` in the generated
// `.S` below and addressed by {offset, length}. Emitting them as C++
// `static constexpr const char[]` byte-array initializers instead costs clang's
// frontend ~15s on the release build — millions of integer tokens to parse for
// ~2 MB of payload.
//
// The blob lives in its own executable section (`__TEXT,__bun_builtins` /
// `.bun_builtins` / `.bunblt`) and starts with a header + per-module index, so
// that a `bun build --compile --bytecode` running on another platform can read a
// target executable's builtin module sources (and their registry ids) straight out
// of the file. The runtime reads the same index; nothing is stored twice. The
// reader is src/exe_format/builtins.rs — keep the two in sync.
//
// Layout (little-endian u32 unless noted; offsets in the index are relative to `data`):
//   header:  magic[8] "BUNBLTNS", version, sourceStamp, moduleCount, modulesOffset,
//            depOffsetsOffset, depsOffset, dataOffset, dataLength, engineStamp, 0
//   modules: moduleCount × { nameOffset, nameLength, urlOffset, urlLength, codeOffset, codeLength }
//   depOffsets: u16[moduleCount + 1], deps: u16[]  (see internalModuleDependencyTable)
//   data:    [builtin functions combined source][\0][module 0][\0][module 1][\0]...[name\0url\0]...
// WebCoreJSBuiltins.cpp's internalCombinedSource is the span at data offset 0.
//
// A debug build's runtime reads the module sources from disk instead (BUN_DYNAMIC_JS_LOAD_PATH), but they are still
// here so that a debug bun works as a `--compile` target like any other.
// Bumped to 2 because bun 1.4.1 to 1.4.3 compile any version 1 section without checking engineStamp.
const BUILTINS_FORMAT_VERSION = 2;
const BUILTINS_HEADER_SIZE = 48;

// Identifies these module sources to bytecode generated from them ahead of time (bun build --compile embeds bytecode for
// the internal modules an app uses); computed over the bundled outputs so it is meaningful in debug builds too.
const internalModulesStamp = sourceStamp(outputs.values());

// require() edges between JS internal modules (ids are enum order), as offsets into one flat list. `bun build --compile
// --bytecode` embeds bytecode for the builtins an app imports plus everything reachable through this table.
const internalModuleDependencyTable = (() => {
  const requireRe = /internalModuleRegistry, ?(\d+)/g;
  const offsets: number[] = [];
  const flat: number[] = [];
  jsModules.forEach((id, n) => {
    offsets.push(flat.length);
    const src = outputs.get(id)!;
    const edges = new Set<number>();
    // Lazy require() calls inside functions count too: internal/util/inspect, internal/fs/watch and friends are only
    // ever reached that way, and the first is loaded by nearly every program (util.inspect, format, console, error
    // paths). Carrying bytecode for a module that never loads costs bytes; parsing one that does costs startup time.
    for (const m of src.matchAll(requireRe)) {
      const dep = Number(m[1]);
      if (dep !== n && dep < nativeStartIndex) edges.add(dep);
    }
    flat.push(...[...edges].sort((a, b) => a - b));
  });
  offsets.push(flat.length);
  return { offsets, flat };
})();

let blob: Buffer;
let blobDataOffset: number;
{
  type Span = { offset: number; length: number };
  const code = new Map<string, Span>();
  const chunks: Buffer[] = [Buffer.from(functions.combinedSourceCode + "\0", "latin1")];
  let offset = chunks[0].length;
  const push = (text: string): Span => {
    const bytes = Buffer.from(text, "latin1");
    const span = { offset, length: bytes.length };
    chunks.push(bytes);
    offset += bytes.length;
    return span;
  };
  for (const id of layoutOrder(jsModules, outputs)) {
    const out = checkAscii(outputs.get(id)!);
    // The NUL keeps each entry a valid C string should anything downstream ever strlen into the blob.
    const span = push(out + "\0");
    code.set(id, { offset: span.offset, length: span.length - 1 });
  }
  const records: number[] = [];
  for (const id of jsModules) {
    const name = push(idToPublicSpecifierOrEnumName(id) + "\0");
    const url = push("builtin://" + id.replace(/\.[mc]?[tj]s$/, "").replace(/[^a-zA-Z0-9]+/g, "/") + "\0");
    const { offset: codeOffset, length: codeLength } = code.get(id)!;
    records.push(name.offset, name.length - 1, url.offset, url.length - 1, codeOffset, codeLength);
  }
  const data = Buffer.concat(chunks);

  if (internalModuleDependencyTable.flat.length > 0xffff || nativeStartIndex > 0xffff)
    throw new Error("builtins section: dependency table no longer fits its u16 entries; widen depOffsets/deps");
  const align = (n: number, to: number) => (n + to - 1) & ~(to - 1);
  const modulesOffset = BUILTINS_HEADER_SIZE;
  const depOffsetsOffset = modulesOffset + records.length * 4;
  const depsOffset = depOffsetsOffset + internalModuleDependencyTable.offsets.length * 2;
  blobDataOffset = align(depsOffset + internalModuleDependencyTable.flat.length * 2, 16);

  blob = Buffer.alloc(blobDataOffset + data.length);
  blob.write("BUNBLTNS", 0, "latin1");
  [
    BUILTINS_FORMAT_VERSION,
    internalModulesStamp,
    nativeStartIndex,
    modulesOffset,
    depOffsetsOffset,
    depsOffset,
    blobDataOffset,
    data.length,
    engineStamp(options.webkitVersion, functions.privateNames),
    0,
  ].forEach((v, i) => blob.writeUInt32LE(v >>> 0, 8 + i * 4));
  records.forEach((v, i) => blob.writeUInt32LE(v, modulesOffset + i * 4));
  internalModuleDependencyTable.offsets.forEach((v, i) => blob.writeUInt16LE(v, depOffsetsOffset + i * 2));
  internalModuleDependencyTable.flat.forEach((v, i) => blob.writeUInt16LE(v, depsOffset + i * 2));
  data.copy(blob, blobDataOffset);
}

generated.set(path.join(codegenPath, "InternalModuleRegistryConstants.bin"), blob);

const lazyFunctionTable: number[] = [];
const lazyFunctionTableOffsets = [0];
for (const id of jsModules) {
  const source = outputs.get(id)!;
  if (!source.startsWith('(function (){"use strict";') || !source.endsWith("})\n"))
    throw new Error(`${id}: InternalModuleRegistry.cpp expects (function (){"use strict"; ... })`);
  try {
    lazyFunctionTable.push(...encodeLazyFunctionTable(debug ? null : findLazyFunctions(source)));
  } catch (error) {
    console.warn(`${id}: every function body will be parsed when the module loads: ${error}`);
  }
  lazyFunctionTableOffsets.push(lazyFunctionTable.length);
}

const dictionaryForThreads = dictionaryOfTextPatches(
  jsModules.map(id => [outputs.get(id)!, outputsWithThreads.get(id) ?? outputs.get(id)!]),
);
const patchesForThreads: number[] = [];
const patchesForThreadsOffsets = [0];
for (const id of jsModules) {
  const source = outputs.get(id)!;
  const withThreads = outputsWithThreads.get(id) ?? source;
  if (withThreads !== source)
    patchesForThreads.push(...encodeTextPatch(source, checkAscii(withThreads), dictionaryForThreads));
  patchesForThreadsOffsets.push(patchesForThreads.length);
}

generated.set(
  path.join(codegenPath, "InternalModuleRegistryConstants.S"),
  `// Generated by src/codegen/bundle-modules.ts
#if defined(__APPLE__)
.section __TEXT,__bun_builtins,regular,no_dead_strip
#define BUN_SYM(x) _##x
#elif defined(_WIN32)
.section .bunblt,"dr"
#define BUN_SYM(x) x
#else
.pushsection .note.GNU-stack, "", %progbits
.popsection
.section .bun_builtins,"a",%progbits
#define BUN_SYM(x) x
#endif

.globl BUN_SYM(bun_internal_modules_header)
.globl BUN_SYM(bun_internal_modules_data)
.p2align 4
BUN_SYM(bun_internal_modules_header):
.incbin "InternalModuleRegistryConstants.bin", 0, ${blobDataOffset}
BUN_SYM(bun_internal_modules_data):
.incbin "InternalModuleRegistryConstants.bin", ${blobDataOffset}
`,
);

// The C++ view of the section header/index above. Included by InternalModuleRegistry.cpp and ModuleLoader.cpp.
generated.set(
  path.join(codegenPath, "InternalModuleRegistryConstants.h"),
  `// clang-format off
// Generated by src/codegen/bundle-modules.ts
#pragma once
#include <cstdint>
#include <optional>

namespace Bun {
namespace InternalModuleRegistryConstants {

struct Header {
  char magic[8];
  uint32_t version;
  uint32_t sourceStamp;
  uint32_t moduleCount;
  uint32_t modulesOffset;
  uint32_t depOffsetsOffset;
  uint32_t depsOffset;
  uint32_t dataOffset;
  uint32_t dataLength;
  uint32_t engineStamp;
  uint32_t reserved;
};
static_assert(sizeof(Header) == ${BUILTINS_HEADER_SIZE});

// Offsets are relative to bun_internal_modules_data. name and url are NUL-terminated.
struct ModuleRecord {
  uint32_t nameOffset;
  uint32_t nameLength;
  uint32_t urlOffset;
  uint32_t urlLength;
  uint32_t codeOffset;
  uint32_t codeLength;
};

static constexpr uint32_t moduleCount = ${nativeStartIndex};

static constexpr std::optional<JSC::RemovableFeature> moduleFeatures[${moduleList.length}] = {
  ${moduleList
    .map(featureOfId)
    .map(feature => (feature ? `Bun::Feature::${feature}` : "std::nullopt"))
    .join(",\n  ")}
};

static constexpr char publicModuleNames[] =
  ${jsModules
    .map(id => idToPublicSpecifierOrEnumName(id))
    .map(name => JSON.stringify(name.startsWith("internal:") ? "" : name).slice(0, -1) + '\\0"')
    .join("\n  ")};

static constexpr uint32_t lazyFunctionTableOffsets[moduleCount + 1] = { ${lazyFunctionTableOffsets.join(",")} };
static constexpr uint8_t lazyFunctionTable[] = { ${lazyFunctionTable.concat(0).join(",")} };

static constexpr uint32_t patchesForThreadsOffsets[moduleCount + 1] = { ${patchesForThreadsOffsets.join(",")} };
static constexpr uint8_t dictionaryForThreads[] = { ${[0, ...Buffer.from(dictionaryForThreads)].join(",")} };
static constexpr uint8_t patchesForThreads[] = { ${patchesForThreads.concat(0).join(",")} };

#ifdef BUN_DYNAMIC_JS_LOAD_PATH
static constexpr const char* fileNames[moduleCount] = {
  ${jsModules.map(id => JSON.stringify(id.replace(/\.[mc]?[tj]s$/, ".js"))).join(",\n  ")}
};
#endif

} // namespace InternalModuleRegistryConstants
} // namespace Bun

extern "C" const Bun::InternalModuleRegistryConstants::Header bun_internal_modules_header;
extern "C" const char bun_internal_modules_data[];
`,
);

// This code slice is used in InternalModuleRegistry.cpp. It defines the loading function for modules.
// JS modules (ids below nativeStartIndex, in enum order) are rows of the section index above rather
// than switch arms; native modules keep a switch.
generated.set(
  path.join(codegenPath, "InternalModuleRegistry+createInternalModuleById.h"),
  `// clang-format off
JSValue InternalModuleRegistry::createInternalModuleById(JSGlobalObject* globalObject, VM& vm, Field id)
{
  if (static_cast<size_t>(id) < ${nativeStartIndex}) {
    return generateInternalModule(globalObject, vm, static_cast<uint32_t>(id));
  }
  switch (id) {
    // Native modules
    ${moduleList
      .map((id, n) => [id, n] as const)
      .filter(([, n]) => n >= nativeStartIndex)
      .map(([id, n]) => {
        const feature = featureOfId(id, n);
        const generator = `generateNativeModule_${nativeModuleEnums[id]}`;
        return feature
          ? `case Field::${idToEnumName(id)}: {
      if (Bun__throwIfModuleIsRemoved(globalObject, static_cast<uint16_t>(Bun::Feature::${feature}), ${JSON.stringify(id)}, ${id.length})) [[unlikely]]
        return {};
      return generateNativeModule(globalObject, vm, ${recordedPointer(features, feature, "Abort", generator)});
    }`
          : `case Field::${idToEnumName(id)}: {
      return generateNativeModule(globalObject, vm, ${generator});
    }`;
      })
      .join("\n    ")}
    default: {
      __builtin_unreachable();
    }
  }
  __builtin_unreachable();
}
`,
);

// This is a generated map for rust code (included by the `resolved_source_tag` module in
// src/jsc/lib.rs). Keys are the canonical builtin specifier strings fed to
// `ResolvedSourceTag::from_name`.
generated.set(
  path.join(codegenPath, "generated_resolved_source_tag.rs"),
  `// Generated by src/codegen/bundle-modules.ts — do not edit.
// Canonical builtin-module specifier -> InternalModuleRegistry tag (\`(1 << 9) | id\`),
// kept in lock-step with SyntheticModuleType.h.
bun_core::comptime_string_map! {
#[allow(dead_code, unreachable_pub, unused)]
static INTERNAL_MODULE_TAG: ResolvedSourceTag = {
${jsModules
  .flatMap((id, n) => {
    const name = idToPublicSpecifierOrEnumName(id);
    const entry = `    b"${name}" => ResolvedSourceTag(${(1 << 9) | n}),`;
    // Rust's HardcodedModule surfaces this module as its npm specifier, so alias it to the same tag.
    return name === "vercel_fetch" ? [entry, `    b"@vercel/fetch" => ResolvedSourceTag(${(1 << 9) | n}),`] : [entry];
  })
  .join("\n")}
    // Native modules come after the JS modules.
${Object.entries(nativeModuleEnumToId)
  .map(
    ([_id, n], i) =>
      `    b"${moduleList[nativeStartIndex + i]}" => ResolvedSourceTag(${(1 << 9) | (n + nativeStartIndex)}),`,
  )
  .join("\n")}
};
}
#[allow(dead_code, unreachable_pub, unused)]
pub static INTERNAL_MODULE_FEATURE: [Option<bun_removable_features::Feature>; ${moduleList.length}] = [
${moduleList
  .map(featureOfId)
  .map(feature =>
    feature ? `    Some(bun_removable_features::Feature::${featureNamed(features, feature).rustName}),` : "    None,",
  )
  .join("\n")}
];
`,
);

// Module keys with no InternalModuleRegistry entry that the resolver's alias table can still answer with
// (HardcodedModule.rs). They get ids after the registry range so `builtinModuleKeys` covers every alias target.
const registryModuleKeys = [
  ...jsModules.map(id => idToPublicSpecifierOrEnumName(id)),
  ...Object.keys(nativeModuleEnumToId).map((_id, i) => moduleList[nativeStartIndex + i]),
];
const builtinModuleKeyList = [
  ...registryModuleKeys,
  ...["bun", "bun:main", "bun:wrap", "bun:test", "node:buffer"].filter(k => !registryModuleKeys.includes(k)),
];

// C++: canonical key string per InternalModuleRegistry id (+ extras), for handing JSC an Identifier without a round
// trip through the resolver (ZigGlobalObject.cpp moduleLoaderResolve).
generated.set(
  path.join(codegenPath, "BuiltinModuleKeys.h"),
  `// Generated by src/codegen/bundle-modules.ts — do not edit.
#pragma once
namespace Bun {
static constexpr unsigned builtinModuleKeyCount = ${builtinModuleKeyList.length};
static constexpr ASCIILiteral builtinModuleKeys[builtinModuleKeyCount] = {
${builtinModuleKeyList.map(k => `    "${k}"_s,`).join("\n")}
};
}
`,
);

// Rust: the same index for a canonical key (the registry ids are `tag & ~(1 << 9)`; extras follow).
generated.set(
  path.join(codegenPath, "generated_builtin_module_key_index.rs"),
  `// Generated by src/codegen/bundle-modules.ts — do not edit. Index into BuiltinModuleKeys.h.
bun_core::comptime_string_map! {
#[allow(dead_code, unreachable_pub, unused)]
static BUILTIN_MODULE_KEY_INDEX: u16 = {
${builtinModuleKeyList.map((k, i) => `    b"${k}" => ${i},`).join("\n")}
};
}
`,
);

// This is a generated enum for c++ code (headers-handwritten.h)
generated.set(
  path.join(codegenPath, "SyntheticModuleType.h"),
  `enum SyntheticModuleType : uint32_t {
    JavaScript = 0,
    PackageJSONTypeModule = 1,
    PackageJSONTypeCommonJS = 2,
    Wasm = 3,
    ObjectModule = 4,
    File = 5,
    ESM = 6,
    JSONForObjectLoader = 7,
    ExportsObject = 8,
    ExportDefaultObject = 9,
    CommonJSCustomExtension = 10,
    ExportDefaultOnly = 11,
    // Built in modules are loaded through InternalModuleRegistry by numerical ID.
    // In this enum are represented as \`(1 << 9) & id\`
    InternalModuleRegistryFlag = 1 << 9,
${jsModules.map((id, n) => `    ${idToEnumName(id)} = ${(1 << 9) | n},`).join("\n")}
    // Native modules come after the JS modules
${Object.entries(nativeModuleEnumToId)
  .map(([id, n], i) => `    ${id} = ${(1 << 9) | (i + nativeStartIndex)},`)
  .join("\n")}
};

`,
);

// This is used in ModuleLoader.cpp to link to all the headers for native modules.
generated.set(
  path.join(codegenPath, "NativeModuleImpl.h"),
  Object.values(nativeModuleEnums)
    .map(value => `#include "../../jsc/modules/${value}Module.h"`)
    .join("\n") + "\n",
);

generated.set(path.join(codegenPath, "GeneratedJS2Native.h"), getJS2NativeCPP(guards));

generated.set(
  path.join(typesPath, "generated.d.ts"),
  (() => {
    let dts = `
// Generated by src/codegen/bundle-modules.ts — do not edit.

declare module "module" {
  global {
    interface PropertyDescriptor {
      __proto__?: any;
    }

    interface Function {
      readonly $call: Function.prototype["call"];
      readonly $apply: Function.prototype["apply"];
    }

    namespace NodeJS {
      interface Require {

`;

    dts += `        (id: "bun"): typeof import("bun");\n`;
    dts += `        (id: "bun:test"): typeof import("bun:test");\n`;
    dts += `        (id: "bun:jsc"): typeof import("bun:jsc");\n`;

    for (const id of jsModules) {
      let internalName = idToPublicSpecifierOrEnumName(id);
      if (internalName.startsWith("internal:")) internalName = internalName.replace(":", "/");

      dts += `        (id: "${internalName}"): typeof import("${importPath(path.join(BASE, id))}").default;\n`;
    }

    dts += `
      }
    }
  }
}
`;

    for (const name of jsclasses) {
      dts += `\ndeclare function $inherits${name}(value: any): value is ${name};`;
    }

    return dts;
  })(),
);

for (const name of fs.readdirSync(path.join(BASE, "eval")).filter(isTypeScriptSource)) {
  const {
    outputs: [output],
  } = await Bun.build({
    entrypoints: [path.join(BASE, "eval", name)],

    // Shrink it.
    minify: !debug,

    target: "bun",
    format: "esm",
    env: "disable",
    define: {
      "process.platform": JSON.stringify(options.platform),
      "process.arch": JSON.stringify(options.arch),
    },
  });
  generated.set(path.join(codegenPath, "eval", name), await output.text());
}

writeOutputs(generated);
