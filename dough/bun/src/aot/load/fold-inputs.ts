"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { floatOf, letters, subarray } from "dough";
import type { Platforms } from "../builtins/table/entries.ts";
import type { LoadMessages } from "../diagnostics.ts";
import { limitIdValue } from "../ir/limits.ts";
import { parseJson } from "./data-modules.ts";
import { lockedBuiltinDefines, runtimeIdentityDefines } from "./locked-builtin-defines.ts";
import type { Manifest } from "../../builtin-sources/index.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { Architecture, LimitId } from "../../codegen/aot-schema-interface.ts";
import {
  GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING,
  GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES,
  isPureGlobalIdentifier,
} from "../../js-parser/defines-table.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { type Interner, KNOWN_Infinity, KNOWN_NaN, KNOWN_undefined, type SemaAtom } from "../../sema/atom.ts";
import { type Constant, ConstantKind, equalsConstant } from "../../sema/fold.ts";
import { FoldInputs } from "../../sema/fold/define-trie.ts";
import {
  Define,
  DefinePath,
  DefineRootKind,
  type DefineValue,
  DefineValueKind,
  FoldOptions,
  equalsDefineRoot,
} from "../../sema/fold/inputs.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";

export const MAX_FOLDED_STRING_BYTES: usize = usizeOf(limitIdValue(LimitId.MaxFoldedStringBytes, Architecture.ARM64));
const MAX_FOLDED_PATTERN_BYTES: usize = 1 << 20;

export class ProgramFacts implements Value {
  constructor(
    public canLoadCodeAtRunTime: boolean,
    readonly canLoadAddonsAtRunTime: boolean,
    readonly canBeClusterWorker: boolean,
    readonly canReplaceBuiltins: boolean,
    readonly canReplaceBuiltinFunctions: boolean,
    readonly processReachesCodeOnItsPrototypes: boolean,
    readonly warningsLoadEvents: boolean,
    readonly canLoadNodePath: boolean,
    readonly takesFirstTexts: boolean,
  ) {}
}

function isReadLeftOutWhereUnused(path: Lasting<Bytes[]>): boolean {
  if (path.length === 1) {
    const name = path[0];
    return isPureGlobalIdentifier(name);
  }
  let found: boolean = false;
  outer: {
    for (const item of GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES) {
      if (isSameList(item, path, (x, y) => isSame(x, y))) {
        found = true;
        break outer;
      }
    }
    for (const item of GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING) {
      if (isSameList(item, path, (x, y) => isSame(x, y))) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

const HOT_RELOADING_CALLS: Lasting<Bytes[]> = [
  letters("accept"),
  letters("decline"),
  letters("dispose"),
  letters("prune"),
  letters("invalidate"),
  letters("on"),
  letters("off"),
  letters("send"),
];

function pathBelowHot(name: Bytes, atoms: Pinned<Interner>): DefinePath {
  "use inline";
  return new DefinePath({ kind: DefineRootKind.ImportMeta }, allocSliceCopy([atoms.intern(letters("hot")), atoms.intern(name)]));
}

function definesWithoutHotReloading(atoms: Pinned<Interner>): Vec<Define> {
  const defines = pinned(new Vec<Define>());
  defines.reserve(8);
  for (const item of HOT_RELOADING_CALLS) {
    defines.push(new Define(pathBelowHot(item, atoms), { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Undefined } }));
  }
  const path = pathBelowHot(letters("data"), atoms);
  const box = boxed<DataValue>({ kind: DataValueKind.Object, value: [] });
  defines.push(new Define(path, { kind: DefineValueKind.Data, value: box.value }));
  return defines.moved();
}

export function createApplicationFoldInputs(
  provided: Pinned<FoldOptions>,
  atoms: Pinned<Interner>,
  platform: Platforms,
  runsInPlace: boolean,
): Pinned<FoldInputs> {
  const heldInEveryRun = runsInPlace ? pinned(new Vec<Define>()) : pinned(collectDefinesHeldInEveryRun(platform, atoms));
  const defines = pinned(definesWithoutHotReloading(atoms));
  const replacedByBunRun = mappedList<Define, DefinePath>(defines.all(), item => item.path);
  defines.add(provided.defines);
  replacedByBunRun.add(provided.userDefined);
  const droppedCalls = pinned(vecOf<DefinePath>(provided.droppedCalls.slice()));
  droppedCalls.pushAll(
    pathBelowHot(HOT_RELOADING_CALLS[0], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[1], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[2], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[3], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[4], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[5], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[6], atoms),
    pathBelowHot(HOT_RELOADING_CALLS[7], atoms),
  );
  const options = pinned(
    new FoldOptions(
      afterConstantGlobals(defines.all(), heldInEveryRun),
      /* userDefined */ allocSliceCopy(replacedByBunRun.all()),
      allocSliceCopy(droppedCalls.all()),
      provided.features,
      provided.featuresAreUnknown,
      provided.preservesUnusedImports,
      provided.minifiesSyntax,
      isReadLeftOutWhereUnused,
      /* maxStringBytes */ MAX_FOLDED_STRING_BYTES,
      /* maxPatternBytes */ MAX_FOLDED_PATTERN_BYTES,
    ),
  );
  const inputs = pinned(FoldInputs.new(options));
  if (runsInPlace) return inputs.forProgramThatRunsInPlace();
  return inputs.copy();
}

export function createRuntimeFoldInputs(
  manifest: Pinned<Manifest>,
  atoms: Pinned<Interner>,
  messages: LoadMessages,
  platform: Platforms,
  facts: Pinned<ProgramFacts>,
): Pinned<FoldInputs> {
  const defines = pinned(runtimeDefines(manifest, atoms, messages));
  const defineFact = (name: Bytes, define: boolean): Define =>
    new Define(definePath(name, atoms), { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Boolean, value: define } });
  defines.pushAll(
    defineFact(letters("CAN_LOAD_CODE_AT_RUN_TIME"), facts.canLoadCodeAtRunTime),
    defineFact(letters("CAN_LOAD_ADDONS_AT_RUN_TIME"), facts.canLoadAddonsAtRunTime),
    defineFact(letters("CAN_BE_CLUSTER_WORKER"), facts.canBeClusterWorker),
    defineFact(letters("CAN_REPLACE_BUILT_INS"), facts.canReplaceBuiltins),
    defineFact(letters("CAN_REPLACE_BUILT_IN_FUNCTIONS"), facts.canReplaceBuiltinFunctions),
    defineFact(letters("PROCESS_REACHES_CODE_ON_ITS_PROTOTYPES"), facts.processReachesCodeOnItsPrototypes),
    defineFact(letters("WARNINGS_LOAD_NODE_EVENTS"), facts.warningsLoadEvents),
    defineFact(letters("CAN_LOAD_NODE_PATH"), facts.canLoadNodePath),
    defineFact(letters("IS_COMPILED_AHEAD_OF_TIME"), !facts.takesFirstTexts),
  );
  const heldInEveryRun = pinned(collectDefinesHeldInEveryRun(platform, atoms));
  const options = pinned(
    new FoldOptions(
      afterConstantGlobals(defines.all(), heldInEveryRun),
      /* userDefined */ [],
      /* droppedCalls */ [],
      /* features */ [],
      /* featuresAreUnknown */ false,
      /* preservesUnusedImports */ false,
      /* minifiesSyntax */ true,
      /* isReadLeftOutWhereUnused */ null,
      /* maxStringBytes */ MAX_FOLDED_STRING_BYTES,
      /* maxPatternBytes */ MAX_FOLDED_PATTERN_BYTES,
    ),
  );
  return FoldInputs.new(options);
}

function collectDefinesHeldInEveryRun(platform: Platforms, atoms: Pinned<Interner>): Vec<Define> {
  "use inline";
  const heldInEveryRun = pinned(lockedBuiltinDefines(platform, atoms));
  heldInEveryRun.add(runtimeIdentityDefines(atoms).all());
  return heldInEveryRun.moved();
}

function afterConstantGlobals(defines: Lasting<Define[]>, heldInEveryRun: Pinned<Vec<Define>>): Lasting<Define[]> {
  const constantGlobals: [[SemaAtom, Constant], [SemaAtom, Constant], [SemaAtom, Constant]] = [
    [KNOWN_undefined, { kind: ConstantKind.Undefined }],
    [KNOWN_NaN, { kind: ConstantKind.Number, value: floatOf(0x7ff8000000000000n) }],
    [KNOWN_Infinity, { kind: ConstantKind.Number, value: floatOf(0x7ff0000000000000n) }],
  ];
  const x = constantGlobals[0];
  const define = new Define(new DefinePath({ kind: DefineRootKind.Global, value: x[0] }, []), {
    kind: DefineValueKind.Constant,
    value: x[1],
  });
  const constantGlobalsX = constantGlobals[1];
  const define2 = new Define(new DefinePath({ kind: DefineRootKind.Global, value: constantGlobalsX[0] }, []), {
    kind: DefineValueKind.Constant,
    value: constantGlobalsX[1],
  });
  const x2 = constantGlobals[2];
  const define3 = new Define(new DefinePath({ kind: DefineRootKind.Global, value: x2[0] }, []), {
    kind: DefineValueKind.Constant,
    value: x2[1],
  });
  heldInEveryRun.retain(held => defines.every(x => !isAtOrUnder(held.path, x.path) || isSameConstant(x, held)));
  const heldInEveryRunDefines = heldInEveryRun.all();
  const all = pinned(new Vec<Define>());
  for (const item of [define, define2, define3] as const) all.push(item);
  all.add(defines);
  all.add(heldInEveryRunDefines);
  return allocSliceCopy(all.all());
}

function isAtOrUnder(path: DefinePath, holder: DefinePath): boolean {
  "use inline";
  return (
    equalsDefineRoot(path.root, holder.root) &&
    path.members.length >= holder.members.length &&
    isSameList(subarray(path.members, 0, holder.members.length), holder.members, (x, y) => x === y)
  );
}

function isSameConstant(define: Define, held: Define): boolean {
  const holds =
    define.path.equals(held.path) &&
    define.value.kind === DefineValueKind.Constant &&
    held.value.kind === DefineValueKind.RuntimeConstant &&
    equalsConstant(define.value.value, held.value.value);
  return holds;
}

function runtimeDefines(manifest: Pinned<Manifest>, atoms: Pinned<Interner>, messages: LoadMessages): Vec<Define> {
  const defines = pinned(roomy<Define>(manifest.getDefines().length));
  const all = manifest.getDefines();
  for (const [name, json] of all) {
    const dataValue = parseJson(json, atoms);
    const value = dataValue !== null ? defineValue(dataValue) : null;
    if (value === null) {
      const buf = pinned(new Buf());
      for (const item of [letters("runtime define "), name, letters(" is not valid JSON")] as const) buf.add(item);
      messages.reportInternalError(buf);
      continue;
    }
    const path = definePath(name, atoms);
    defines.push(new Define(path, value));
  }
  return defines.moved();
}

function definePath(name: Bytes, atoms: Pinned<Interner>): DefinePath {
  const parts = split(name, letters("."));
  const root = atoms.intern(parts.next() ?? NOTHING);
  const members = pinned(new Vec<u32>());
  for (let next = parts.iteratorNext(); next !== null; next = parts.iteratorNext()) members.push(atoms.intern(next));
  return new DefinePath({ kind: DefineRootKind.Global, value: root }, allocSliceCopy(members.all()));
}

function defineValue(value: DataValue): DefineValue | null {
  let constant: Constant;
  switch (value.kind) {
    case DataValueKind.Null:
      constant = { kind: ConstantKind.Null };
      break;
    case DataValueKind.Boolean: {
      const boolean_ = value.value;
      constant = { kind: ConstantKind.Boolean, value: boolean_ };
      break;
    }
    case DataValueKind.Number: {
      const number = value.value;
      constant = { kind: ConstantKind.Number, value: number };
      break;
    }
    case DataValueKind.String: {
      const text = value.value;
      constant = { kind: ConstantKind.String, value: text };
      break;
    }
    case DataValueKind.Array:
    case DataValueKind.Object:
      return { kind: DefineValueKind.Data, value };
    case DataValueKind.Undefined:
    case DataValueKind.BigInt:
    case DataValueKind.Temporal:
      return null;
  }
  return { kind: DefineValueKind.Constant, value: constant };
}
