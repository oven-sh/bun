// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, latin1, u64, wrapU64 } from "dough";
import { NOTHING, bytesOf, endsWithText, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { Wide } from "../rust/wide.ts";
import { saturatingMulU32 } from "../rust/integers.ts";
import { Backend, Host, Region } from "./own/host.ts";
import { BYTES_TO_COME } from "./constants.ts";
import {
  F64,
  FN_ASM,
  FN_NOT_FOR_BASELINE,
  FN_PUTS_OFF,
  G_POINTED_TO,
  I32,
  I8,
  IDENTIFIERS_AHEAD,
  KBOOL,
  KCHAR,
  KDOUBLE,
  KFLOAT,
  KINT,
  KLDOUBLE,
  KLLONG,
  KLONG,
  KPTR,
  KSHORT,
  KSTRUCT,
  KUINT,
  KULLONG,
  KULONG,
  KUSHORT,
  KVOID,
} from "./constants-2.ts";
import { MOST_BYTES_COMPILED_AT_ONCE, MOST_BYTES_OF_TEXT, Q_CONST } from "./constants-3.ts";
import { TF_AS_ON_WINDOWS, TF_OLD, TF_VARIADIC, TUNING_COST_OF_TURN } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Compiler, Diagnostic, Failed } from "./records-2.ts";
import { FnIr, Generators, Global } from "./records-3.ts";
import { Interface, Interrupted, Ir, Machine } from "./records-4.ts";
import { ObjectPlaceKind, Options } from "./records-5.ts";
import type { ObjectPlace } from "./records-5.ts";
import { Signature, Source, Surroundings } from "./records-6.ts";
import { Tu, Tuning, ValueType } from "./records-7.ts";
import { ThrownBuf, ThrownDiagnostic, ThrownString } from "./records-8.ts";
import {
  BYTES_23_DEFINE_20___GNUC__GNU__INLINE___20_1_A,
  BYTES_23_DEFINE_20___GNUC__STDC__INLINE___20_1,
  BYTES_2F,
  BYTES_A,
} from "./literals.ts";
import { BODY_NONE } from "./tables-2.ts";
import { OWN_HEADERS, TUNING_WHEN_IT_RUNS_ELSEWHERE } from "./tables-3.ts";
import { lexTextAdd, newLexText } from "./lex.ts";
import { name } from "./lex-2.ts";
import { fileOfAssembly, isAssembly } from "./asm-unit.ts";
import { externalDeclarations, translationUnit } from "./stmt-4.ts";
import { uVecWithFirst, uVecWithFirstFor1 } from "./util.ts";
import { irDefault, irSymbolsNamed, irWithRoom, labelsOfAsm } from "./ir.ts";
import { completeStatement } from "./object-assembled.ts";
import { linkProgram, report, reportInterface, reportU64 } from "./program-2.ts";
import { addFile, linkWith } from "./library.ts";
import { optionsDefinitionsForFeatures } from "./features.ts";
import { globalIdentifiersAheadOf, globalOpenFile, globalOpenPartsOf, globalOpenSource } from "./pp.ts";
import { startMain } from "./pp-3.ts";
import {
  x64GeneratorDefault,
  x64GeneratorGenerate,
  x64GeneratorPlaceConstants,
  x64GeneratorPlaceOf,
  x64WriteWayIntoCompiler,
} from "./x64.ts";
import { targetMacros } from "./target.ts";
import { kind } from "./types.ts";
import { arm64GeneratorDefault, arm64GeneratorGenerate, arm64GeneratorPlaceOf } from "./arm64.ts";
import { tierStateDefault, tierStateHasWork } from "./tier.ts";
import { optimizeWhatIsCalled } from "./tier-2.ts";
import { heat } from "./tier-3.ts";
import { canGrow, fail, linkDefault, linkName, linkReadFile, newLink, noteCodeOf } from "./link.ts";
import { aliased } from "./link-2.ts";
import { settle } from "./link-3.ts";
import { newTu } from "./unit.ts";
import TEXT_PREDEFINED_H from "./text/predefined.h.txt" with { type: "text" };

/** None if the file is too large. Leaves room for what follows it, for whose sake the text is not to move. */
export function sinkWithRoom(sink: Buf, bytes: usize): Buf | null {
  if (bytes > MOST_BYTES_OF_TEXT) return null;
  if (sink.room.length - sink.length < bytes + 0x1000) sink.reserve(bytes + (0 + Math.trunc(bytes / 4)) + 0x100000);
  return sink;
}

export function diagnosticDefault(): Diagnostic {
  return new Diagnostic("", new Buf(), 0, 0, new Buf());
}

export function tuningDefault(): Tuning {
  return new Tuning(0, 0, false, null, 0);
}

export function tuningInlining(inline: u32, inlineAlways: u32): Tuning {
  return new Tuning(inline, inlineAlways, false, null, 0);
}

export function tuningStartOfCounter(tuning: Tuning, f: FnIr): u64 {
  return tuningStartOfCounterFor(tuning, f.node1 + f.stmt1, (f.flags & FN_PUTS_OFF) !== 0);
}

export function tuningStartOfCounterFor(tuning: Tuning, size: u32, isUrgent: boolean): u64 {
  const bySize = (): u32 => {
    if (!isUrgent) return saturatingMulU32(size, tuning.turnsPerNode);
    return 20;
  };
  const x: u32 | null = tuning.optimizesAfter;
  return u64(Math.min(x !== null ? x : bySize(), 0x4000000)) * u64(TUNING_COST_OF_TURN);
}

export function optionsDefault(): Options {
  return new Options(
    Arch.X64,
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    new Buf(),
    null,
    new Wide(0n, 0n),
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    0,
    false,
    0,
    false,
    false,
    false,
    false,
    false,
    null,
    [],
    null,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  );
}

export function interfaceDefault(): Interface {
  return new Interface([], [], [], []);
}

export function globalDefault(): Global {
  return new Global(
    optionsDefault(),
    tuningDefault(),
    false,
    null,
    false,
    [],
    new Buf(),
    0,
    0,
    [],
    [],
    [],
    0,
    [],
    [],
    linkDefault(),
    [],
    [],
    [],
    0,
    false,
    false,
    false,
    false,
    null,
    null,
    new Wide(0n, 0n),
    false,
    false,
    0,
    [],
    0,
    [],
    [],
    [],
    [],
    generatorsDefault(),
    tierStateDefault(),
    0n,
    0,
    diagnosticDefault(),
  );
}

export function diagnosticFrom(message: string): Diagnostic {
  const base = diagnosticDefault();
  return new Diagnostic(message, base.path, base.line, base.column, base.lineText);
}

export function generatorsDefault(): Generators {
  return new Generators(x64GeneratorDefault(), arm64GeneratorDefault());
}

export function globalOptimizesAhead(global: Global): boolean {
  return global.backend !== null && global.link.memory === null;
}

export function globalGenerate(global: Global, ir: Ir, f: FnIr): void {
  if (globalOptimizesAhead(global)) {
    const all = irSymbolsNamed(ir);
    for (const g of all) {
      const g2 = aliased(global.link, g);
      global.link.syms[g2].fl = (global.link.syms[g2].fl | G_POINTED_TO) >>> 0;
    }
  }
  const link = global.link;
  const tuning = global.tuning;
  if ((f.flags & FN_NOT_FOR_BASELINE) !== 0) {
    const name = latin1(linkName(link, f.func));
    fail(link, `unsupported: "${name}" cannot be optimized, which a calling convention or musttail asks for`);
    return;
  }
  const x = global.options.target;
  if (x === Arch.X64) {
    x64GeneratorGenerate(global.generators.x64, ir, f, link, tuning);
  } else {
    arm64GeneratorGenerate(global.generators.arm64, ir, f, link, tuning);
  }
  if ((f.flags & FN_ASM) !== 0) globalCompleteAssembly(global, ir);
  noteCodeOf(global.link, f.func);
}

export function globalCompleteAssembly(global: Global, ir: Ir): void {
  "use cold";
  const old = global.link.statementsPlaced;
  global.link.statementsPlaced = [];
  for (const item of old) {
    const n = item[0];
    const at = item[1];
    const d = ir.nodes[n];
    const all = labelsOfAsm(ir.extra, d);
    const all2: Gc<u32[]> = [];
    for (const item2 of all) {
      all2.push(globalPlaceOf(global, ir, item2));
    }
    const given = (place: ObjectPlace): ObjectPlace => {
      if (place.kind === ObjectPlaceKind.OfLabel) {
        const i = place.value;
        return { kind: ObjectPlaceKind.InProgram, first: 0, second: all2[i] };
      }
      if (place.kind === ObjectPlaceKind.OfOperand) {
        const i = place.value;
        const address = ir.nodes[ir.extra[d.b + 1 + i]];
        return { kind: ObjectPlaceKind.Absolute, value: wrapU64(i64(ir.vars[address.a].off + (address.b | 0))) };
      }
      return place;
    };
    completeStatement(global.link, d.a, new Surroundings(at, given));
  }
}

/** Where a label of the function that has just been compiled lies. Zero stands for its end. */
export function globalPlaceOf(global: Global, ir: Ir, l: u32): u32 {
  const x = global.options.target;
  if (x === Arch.X64) return x64GeneratorPlaceOf(global.generators.x64, ir, l);
  return arm64GeneratorPlaceOf(global.generators.arm64, ir, l);
}

export function valueType(tu: Tu, ty: u32): ValueType {
  const t = tu.types[ty >>> 2];
  {
    switch (t.kind) {
      case KVOID: {
        return ValueType.Void;
      }
      case KBOOL: {
        return ValueType.Bool;
      }
      case 2:
      case 3:
      case 4: {
        if (t.mt === I8) return ValueType.I8;
        return ValueType.U8;
      }
      case KSHORT: {
        return ValueType.I16;
      }
      case KUSHORT: {
        return ValueType.U16;
      }
      case KINT: {
        return ValueType.I32;
      }
      case KUINT: {
        return ValueType.U32;
      }
      case KLONG: {
        if (t.mt === I32) return ValueType.I32;
        return ValueType.I64;
      }
      case KULONG: {
        if (t.mt === I32) return ValueType.U32;
        return ValueType.U64;
      }
      case KLLONG: {
        return ValueType.I64;
      }
      case KULLONG: {
        return ValueType.U64;
      }
      case KFLOAT: {
        return ValueType.F32;
      }
      case KDOUBLE:
      case KLDOUBLE: {
        if (t.mt === F64) return ValueType.F64;
        break;
      }
      case KPTR: {
        if (kind(tu, t.base) === KCHAR && (t.base & Q_CONST) !== 0) return ValueType.String;
        if (kind(tu, t.base) === KSTRUCT) {
          const x: Bytes = name(tu, int(tu.types[t.base >>> 2].len & 0xffffffffn));
          if (isText(x, "NapiEnv") || isText(x, "napi_env__")) return ValueType.NapiEnv;
          if (isText(x, "napi_value__")) return ValueType.NapiValue;
          if (isText(x, "napi_callback_info__")) return ValueType.NapiCallbackInfo;
          return ValueType.Pointer;
        }
        return ValueType.Pointer;
      }
    }
    return ValueType.Other;
  }
}

export function signatureForExport(tu: Tu, ty: u32): Signature {
  const t = tu.types[ty >>> 2];
  const promote = (v: ValueType): ValueType => {
    {
      if ((t.fl & TF_OLD) === 0) return v;
      switch (v) {
        case ValueType.F32: {
          return ValueType.F64;
        }
        case ValueType.Bool:
        case ValueType.I8:
        case ValueType.U8:
        case ValueType.I16:
        case ValueType.U16: {
          return ValueType.I32;
        }
      }
      return v;
    }
  };
  const x2 = t.fl & TF_AS_ON_WINDOWS;
  const x = x2 === 0 ? valueType(tu, t.base) : ValueType.Other;
  const from = t.first;
  const to = from + t.nall;
  const all: Gc<ValueType[]> = [];
  for (let i = from; i < to; i++) {
    all.push(promote(valueType(tu, tu.params[i].ty)));
  }
  return new Signature(x, all, (t.fl & TF_VARIADIC) !== 0);
}

export function compilerCompile(host: Host, options: Options, backend: Backend | null, sources: Source[], goesOn: boolean): Compiler {
  return compilerCompileFor(host, options, backend, null, sources, goesOn);
}

export function compilerCompileToRun(host: Host, options: Options, machine: Machine, sources: Source[]): Compiler {
  return compilerCompileFor(host, options, null, machine, sources, false);
}

export function compilerCompileFor(
  host: Host,
  options: Options,
  backend: Backend | null,
  machine: Machine | null,
  sources: Source[],
  goesOn: boolean,
): Compiler {
  let memory: Region | null = null;
  let ways: [u32, u32, boolean] | null = null;
  if (machine !== null) {
    ways = [machine.firstCall, machine.counterRanOut, machine.optimizesMeanwhile];
    memory = machine.memory;
  }
  const base = globalDefault();
  const g = new Global(
    options,
    base.tuning,
    base.lazy,
    backend,
    options.expandsWhatIsSkipped,
    base.toCheck,
    newLexText(),
    base.knownNames,
    base.prelude,
    base.files,
    base.fileIndex,
    base.includeDirs,
    base.firstSystemDir,
    base.frameworkDirs,
    base.tus,
    newLink(host, options.target, memory),
    uVecWithFirst(1, BODY_NONE.copy()),
    base.heads,
    base.templates,
    base.templatesBeingRead,
    base.declaresBound,
    base.hasTraps,
    base.hasWideVectors,
    base.misplacesVectors,
    base.intrinsics,
    base.generics,
    base.featuresOfMachine,
    base.hasAlwaysInline,
    base.mayNeedConstants,
    base.bytesSearched,
    base.mayDefineLabels,
    base.statementsRead,
    base.spare,
    uVecWithFirstFor1(64, [0, 0, 0]),
    base.exported,
    base.generated,
    base.generators,
    base.tier,
    base.bytesRead,
    base.identifiersSpared,
    base.error,
  );
  const o = g.options;
  const inline: Bytes = o.gnu89Inline ? BYTES_23_DEFINE_20___GNUC__GNU__INLINE___20_1_A : BYTES_23_DEFINE_20___GNUC__STDC__INLINE___20_1;
  const x: [Bytes, Bytes] = targetMacros(o.target);
  const arch: Bytes = x[0];
  const system: Bytes = x[1];
  const features = optionsDefinitionsForFeatures(o);
  g.prelude = lexTextAdd(g.text, [BYTES_A, arch, system, bytesOf(TEXT_PREDEFINED_H), inline, features.bytes(), o.prelude.bytes()]);
  g.firstSystemDir = o.includeDirs.length;
  const own: Gc<Buf[]> = [Buf.of(OWN_HEADERS)];
  const ofSystem = (dirs: Gc<Buf[]>): Gc<Buf[]> => {
    if (o.noSystemHeaders) return [];
    return dirs;
  };
  const withSlashes = (lists: Gc<Buf[]>[]): Gc<Buf[]> => {
    const slash = (dir: Bytes): Bytes => {
      if (endsWithText(dir, "/")) return NOTHING;
      return BYTES_2F;
    };
    const all: Gc<Buf[]> = [];
    for (const part of lists) {
      for (const item of part) {
        all.push(concat(item.bytes(), slash(item.bytes())));
      }
    }
    return all;
  };
  g.includeDirs = withSlashes([o.includeDirs, o.firstSystemIncludeDirs, own, ofSystem(o.systemIncludeDirs), o.lastIncludeDirs]);
  g.frameworkDirs = withSlashes([o.frameworkDirs, ofSystem(o.systemFrameworkDirs)]);
  const search = g.link.search;
  search.first = o.libraryDirs.map(x => x.clone());
  search.ofFrameworks = o.frameworkDirs.map(x => x.clone());
  search.ofSystem = o.systemLibraryDirs.map(x => x.clone());
  search.prefersArchives = o.prefersArchives;
  if (o.target === Arch.X64) x64GeneratorPlaceConstants(g.generators.x64, g.link);
  const files: Gc<[u32, u32][]> = [];
  for (const source of sources) {
    let source2: Source = source;
    let text: Buf;
    const path = source2.path;
    const before = g.bytesRead;
    const couldNotRead = (): string => `could not read "${latin1(path)}"`;
    if (!endsWithText(path, ".c") && !isAssembly(path)) {
      const x2: Bytes | null = source2.contents;
      const bytes: Buf | null = x2 !== null ? Buf.of(x2) : null;
      const bytes2: Buf | null = bytes !== null ? bytes : linkReadFile(g.link, path);
      let result: true | ThrownBuf;
      try {
        let x3: Buf;
        try {
          if (bytes2 === null) throw new ThrownString(couldNotRead());
          x3 = bytes2;
        } catch (e) {
          if (!(e instanceof ThrownString)) throw e;
          throw new ThrownDiagnostic(diagnosticFrom(e.error));
        }
        addFile(g.link, path, x3);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownBuf)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownBuf)) continue;
      const bytes3 = result.error;
      text = bytes3;
      source2 = source2.withContents(text.bytes());
    }
    let x2: u32;
    try {
      const x3: u32 | null = globalOpenSource(g, source2);
      if (x3 === null) throw new ThrownString(couldNotRead());
      x2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      throw new ThrownDiagnostic(diagnosticFrom(e.error));
    }
    globalOpenPartsOf(g, x2);
    g.link.objects.unitsAhead++;
    files.push([x2, int((g.bytesRead - before) & 0xffffffffn)]);
  }
  const last = files.length - 1;
  if (goesOn && files.length > 0) files[last] = [files[last][0], files[last][1] + BYTES_TO_COME];
  for (const item of g.options.libraries) {
    const name = item.name;
    const isRequired = item.isRequired;
    if (!linkWith(g.link, name.bytes(), null) && isRequired) {
      throw new ThrownDiagnostic(diagnosticFrom(`could not load the library "${latin1(name.bytes())}"`));
    }
  }
  const x2 = ways;
  if (x2 !== null) {
    const firstCall = x2[0];
    const counterRanOut = x2[1];
    const optimizesMeanwhile = x2[2];
    g.lazy = g.bytesRead > MOST_BYTES_COMPILED_AT_ONCE && canGrow(g.link);
    if (files.length === 1) {
      const file = files[0][0];
      g.identifiersSpared = IDENTIFIERS_AHEAD - globalIdentifiersAheadOf(g, file);
    }
    g.tuning = g.tuning.withCounts(true);
    g.tuning = g.tuning.withOptimizesAfter(g.options.optimizesAfter);
    g.tuning = g.tuning.withTurnsPerNode(optimizesMeanwhile ? 100 : 400);
    g.link.indirect = true;
    g.link.firstCall = x64WriteWayIntoCompiler(g.link, firstCall);
    g.link.counterRanOut = x64WriteWayIntoCompiler(g.link, counterRanOut);
  } else {
    g.tuning = TUNING_WHEN_IT_RUNS_ELSEWHERE;
    g.tuning = g.tuning.withInline(g.tuning.inline * bitOf(!g.options.neverOptimizes));
    g.lazy = globalOptimizesAhead(g);
    g.options.leavesOutWhatIsUnused = true;
  }
  const bytes = files.length > 0 ? files[0][1] : 0;
  const compiler = new Compiler(newTu(g, irWithRoom(), bytes), interfaceDefault());
  for (let i = 0; ; i++) {
    const tu = compiler.tu;
    const old = tu.g.link.objects.toAssemble;
    tu.g.link.objects.toAssemble = [];
    for (const path of old) {
      const x3: u32 | null = globalOpenFile(tu.g, path.bytes());
      if (x3 !== null) files.push([x3, 0]);
    }
    if (!(i < files.length)) break;
    const file = files[i][0];
    const bytes2 = files[i][1];
    if (i !== 0) {
      const old2 = tu.g;
      tu.g = globalDefault();
      const old3 = tu.ir;
      tu.ir = irDefault();
      const old4 = tu.moved();
      tu.become(newTu(old2, old3, bytes2));
      tu.g.tus[i - 1] = old4;
    }
    startMain(tu, file);
    if (goesOn && i + 1 === files.length) {
      let result: true | Failed;
      try {
        externalDeclarations(tu);
        result = true;
      } catch (e) {
        if (!(e instanceof Failed)) throw e;
        result = e;
      }
      report(tu, result);
      tu.g.toCheck.length = 0;
      if (globalOptimizesAhead(tu.g)) {
        let result2: true | Failed;
        try {
          optimizeWhatIsCalled(tu);
          result2 = true;
        } catch (e) {
          if (!(e instanceof Failed)) throw e;
          result2 = e;
        }
        report(tu, result2);
      }
      return compiler;
    }
    const x3 = isAssembly(tu.g.files[file].path.bytes());
    let result: true | Failed;
    if (x3) {
      let result2: true | Failed;
      try {
        fileOfAssembly(tu);
        result2 = true;
      } catch (e) {
        if (!(e instanceof Failed)) throw e;
        result2 = e;
      }
      result = result2;
    } else {
      let result2: true | Failed;
      try {
        translationUnit(tu);
        result2 = true;
      } catch (e) {
        if (!(e instanceof Failed)) throw e;
        result2 = e;
      }
      result = result2;
    }
    report(tu, result);
  }
  let result: Interface | Failed;
  try {
    result = linkProgram(compiler.tu);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  compiler.interface_ = reportInterface(compiler.tu, result);
  return compiler;
}

/** With the rest of the last source. */
export function compilerGoOn(compiler: Compiler, source: Source): void {
  const tu = compiler.tu;
  const couldNotRead = (): string => `could not read "${latin1(source.path)}"`;
  let x: u32;
  try {
    const x2: u32 | null = globalOpenSource(tu.g, source);
    if (x2 === null) throw new ThrownString(couldNotRead());
    x = x2;
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    throw new ThrownDiagnostic(diagnosticFrom(e.error));
  }
  tu.main = x;
  tu.file = x;
  tu.endsSeen = 0;
  tu.p = tu.g.files[x].start - 1;
  let result: true | Failed;
  try {
    translationUnit(tu);
    result = true;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  report(tu, result);
  let result2: Interface | Failed;
  try {
    result2 = linkProgram(tu);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result2 = e;
  }
  compiler.interface_ = reportInterface(tu, result2);
}

/** Returns the address of the function. */
export function compilerFirstCall(compiler: Compiler, function_: u32): u64 {
  let result: u64 | Failed;
  try {
    result = settle(compiler.tu, function_);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  return reportU64(compiler.tu, result);
}

/** Returns code that takes over the call, or zero. */
export function compilerCounterRanOut(compiler: Compiler, at: Interrupted): u64 {
  return heat(compiler.tu, at);
}

export function compilerHasWork(compiler: Compiler): boolean {
  return tierStateHasWork(compiler.tu.g.tier);
}
