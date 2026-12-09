"use on demand";
import { Buf, concat, splitInclusive, stripPrefix, stripSuffix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, kept, lower, startsWithText } from "../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, mappedList, only, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type RejectedOptionWord, ThrownRejectedOptionWord } from "../../aot/engine/shared.ts";
import { CodeGenerationFromStrings, codeGenerationFromStringsFromFlagValue } from "../../bun-core/code-generation.ts";
import { BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE, BUN_DEBUG_TEST_AOT_WORDS, BUN_INSPECT } from "../../bun-core/env-var.ts";
import { ThrownParseIntError, parseInt } from "../../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { editDistance_U8CopiedIterU8, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { fdCwd } from "../../bun-core/util.ts";
import type { Args, ParamHelp, UnknownLongFlag } from "../../clap/index.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../../common/answers.ts";
import { bunAotCheckOptionWord } from "../../model/aot-interface/linked.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import {
  AotOptions,
  DependencyTypeErrors,
  EXPLAIN_SET_ALLOCATIONS,
  EXPLAIN_SET_CHECKS,
  EXPLAIN_SET_CHECKS_JSON,
  EXPLAIN_SET_FORMS,
  EXPLAIN_SET_JSON,
  EXPLAIN_SET_RUNTIME_USE,
  EXPLAIN_SET_STATISTICS,
  EXPLAIN_SET_TEXT,
  type ExplainSet,
  ReplacedByTests,
} from "../../options-types/aot-options.ts";
import { Format } from "../../options-types/bundle-enums.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { CompileTarget } from "../../options-types/compile-target.ts";
import { type ContextData, DebuggerKind, HotReload } from "../../options-types/context.ts";
import { SourceMapMode } from "../../options-types/schema.ts";
import { TrimRequest } from "../../options-types/trim.ts";
import { AUTO_PARAMS, BUILD_ONLY_PARAMS } from "./arguments.ts";
import { RequestOrigin, requestOriginSubject } from "./compile-command.ts";
import { CompileFailureKind, compileFailureWriteMessage } from "./compile-command/failure.ts";
import { printErrorAndNotes } from "./compile-command/printing.ts";
import { noteEnvironmentFiles, printBuildIdAndExit, setCrashReport, useCheckResult, useGraphDescriptor } from "./run-compiled.ts";
import {
  execArgvOptionsAdmitsInspector,
  execArgvOptionsFeatures,
  execArgvOptionsFirstThatLoadsCode,
  readExecArgv,
} from "./startup-options.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  type TrimError,
  TrimErrorKind,
  TrimRequestErrorKind,
  trimErrorWriteMessage,
  trimRequestErrorForUnknownFeatures,
  trimRequestErrorForUnknownNames,
} from "../../trim/error.ts";
import {
  type Feature,
  type TrimFeature,
  featureFromName,
  runRemovableBody,
  trimFeatureFromName,
} from "../../trim/removable-features/index.ts";

const AOT_CAN_T: Bytes = letters("--aot can't compile code passed with -e, -p or --interactive. Pass a file instead");

const AOT_DOES_NOT_SUPPORT_HOT: Bytes = letters(
  "--aot does not support --hot: the program is compiled once, before it starts. Use --hot without --aot, or run the command again after a change",
);

const AOT_DOES_NOT_SUPPORT_WATCH: Bytes = letters(
  "--aot does not support --watch: the program is compiled once, before it starts. Watch without --aot, or run the command again after a change",
);

const AOT_DOES_NOT_SUPPORT_THE: Bytes = letters(
  "--aot does not support the debugger (--inspect, BUN_INSPECT) for a program that is compiled. Debug it without --aot",
);

const AOT_HUGE_HEAP: Bytes = letters("--aot-huge-heap is only valid with bun build --compile --aot and bun compile");

const CANNOT_USE_BYTECODE: Bytes = letters(
  "Cannot use --bytecode with bun compile, which compiles to machine code. Remove --bytecode, or add --no-aot",
);

const CANNOT_USE_BOTH: Bytes = letters("Cannot use both --aot and --bytecode. Choose --aot for machine code or --bytecode for bytecode");

const COMPILE_AOT_CANNOT: Bytes = letters(
  "compile.aot cannot be used with bytecode. Choose compile.aot for machine code or bytecode for bytecode",
);

const HARDENING_NAMES_TABLE: Lasting<Bytes[]> = [
  letters("testing=CheckProofsAtRunTime"),
  letters("testing=DisableFrameCells"),
  letters("testing=CheckHoistedCallsAtRunTime"),
  letters("testing=CheckResultFreshnessAtRunTime"),
  letters("check=VerifyEachStage"),
];

const TEST_RUN_WORDS_TABLE: Lasting<Bytes[]> = [
  letters("TestRunSaysItsForm"),
  letters("TestRunShowsStandIn:1"),
  letters("TestRunLayers:0"),
];

const MAX_SUGGESTION_DISTANCE: usize = 3;
const CODE_GENERATION_FLAG: Bytes = bytesOf("--disallow-code-generation-from-strings");

export const COMPILE_AOT_KEYS: Lasting<string[]> = [
  "aot",
  "aotCheck",
  "aotExplain",
  "aotHarden",
  "aotOrder",
  "aotOut",
  "aotRecordOrder",
  "aotTesting",
];

const EXPLAIN_ALLOWED: string = "one of text, json, guards, guards-json, trim, allocations, forms, statistics";
const LOCALES_ALLOWED: string = "a list of locale tags, like en,de-AT";
const HARDENING_ALLOWED: string = "a list of these names: proof-checks, ignore-told-ranges";

/** Each name that `--aot-harden` takes, and the words of the engine that it stands for. None is on by default. */
const HARDENING_NAMES: Lasting<[Bytes, Lasting<Bytes[]>][]> = [
  [letters("proof-checks"), HARDENING_NAMES_TABLE],
  [letters("ignore-told-ranges"), [letters("testing=CheckBoundsAtRunTime")]],
];

/**
 * The words of `BUN_DEBUG_TEST_AOT_WORDS` that start with `TestRun`. With any of them the runner says what the build hands over.
 * `TestRunLayers:0` asks for one program, which every run is.
 */
const TEST_RUN_WORDS: Lasting<Bytes[]> = TEST_RUN_WORDS_TABLE;

const EXPLAIN_NAMES: Lasting<[Bytes, ExplainSet][]> = [
  [NOTHING, EXPLAIN_SET_TEXT],
  [letters("text"), EXPLAIN_SET_TEXT],
  [letters("json"), EXPLAIN_SET_JSON],
  [letters("guards"), EXPLAIN_SET_CHECKS],
  [letters("guards-json"), EXPLAIN_SET_CHECKS_JSON],
  [letters("trim"), EXPLAIN_SET_RUNTIME_USE],
  [letters("allocations"), EXPLAIN_SET_ALLOCATIONS],
  [letters("forms"), EXPLAIN_SET_FORMS],
  [letters("statistics"), EXPLAIN_SET_STATISTICS],
];

const enum Form {
  Flag,
  One,
  Many,
  Lists,
}

const DEVELOPER_FLAGS: Lasting<[string, string, Form][]> = [
  ["check", "--aot-check", Form.Many],
  ["harden", "--aot-harden", Form.Many],
  ["testing", "--aot-testing", Form.Many],
  ["references", "--aot-references", Form.One],
  ["cpu", "--aot-cpu", Form.One],
  ["threads", "--aot-threads", Form.One],
  ["erase-types", "--aot-erase-types", Form.Flag],
  ["refuse-code-from-disk", "--aot-refuse-code-from-disk", Form.Flag],
  ["out", "--aot-out", Form.One],
  ["order", "--aot-order", Form.Lists],
  ["record-order", "--aot-record-order", Form.Flag],
  ["symbols", "--aot-symbols", Form.Flag],
  ["no-builtin-modules", "--no-builtin-modules", Form.Flag],
];

class FlagGroup implements Value {
  constructor(
    readonly flags: Lasting<string[]>,
    readonly otherCommands: string,
    readonly otherParams: Lasting<Pinned<ParamHelp>[]>,
  ) {}
}

const RUN_FLAGS: FlagGroup = new FlagGroup(["--aot", "--aot-allow-code-from-disk"], "bun build", BUILD_ONLY_PARAMS);

const BUILD_FLAGS: FlagGroup = new FlagGroup(
  ["--aot", "--aot-allow-code-from-disk", "--aot-huge-heap"],
  "bun run and bun test",
  AUTO_PARAMS,
);

const enum OptionNameKind {
  Compile,
  Aot,
  Explain,
  HugeHeap,
  InPlace,
  FunctionSource,
  Obfuscate,
  ExternalSourceMap,
  Inspector,
  CodeFromDisk,
  ExecArgv,
  Trim,
  TrimWithout,
  TrimTemplate,
  TrimLocales,
  CodeGenerationFromStrings,
  Threads,
  References,
  Developer,
}
type OptionName =
  | { readonly kind: OptionNameKind.Compile }
  | { readonly kind: OptionNameKind.Aot }
  | { readonly kind: OptionNameKind.Explain }
  | { readonly kind: OptionNameKind.HugeHeap }
  | { readonly kind: OptionNameKind.InPlace }
  | { readonly kind: OptionNameKind.FunctionSource }
  | { readonly kind: OptionNameKind.Obfuscate }
  | { readonly kind: OptionNameKind.ExternalSourceMap }
  | { readonly kind: OptionNameKind.Inspector }
  | { readonly kind: OptionNameKind.CodeFromDisk }
  | { readonly kind: OptionNameKind.ExecArgv }
  | { readonly kind: OptionNameKind.Trim }
  | { readonly kind: OptionNameKind.TrimWithout }
  | { readonly kind: OptionNameKind.TrimTemplate }
  | { readonly kind: OptionNameKind.TrimLocales }
  | { readonly kind: OptionNameKind.CodeGenerationFromStrings }
  | { readonly kind: OptionNameKind.Threads }
  | { readonly kind: OptionNameKind.References }
  | { readonly kind: OptionNameKind.Developer; readonly value: string };

export class TrimFlags implements Value {
  constructor(
    readonly removesUnused: boolean,
    readonly allow: Pinned<Vec<Bytes>>,
    readonly remove: Pinned<Vec<Bytes>>,
    readonly removeInternal: Pinned<Vec<Bytes>>,
    readonly locales: Pinned<Vec<Bytes>> | null,
    readonly logs: boolean,
    readonly isTemplate: boolean,
  ) {}

  asksToRemoveUnused(): boolean {
    "use inline";
    return this.removesUnused || this.allow.length !== 0 || this.remove.length !== 0 || this.locales !== null || this.logs;
  }
}

export class CompileFlags implements Value {
  constructor(
    readonly isExecutable: boolean,
    readonly aot: boolean,
    readonly noAot: boolean,
    readonly explain: Inline<Pinned<Vec<Bytes>>>,
    readonly hasHugeHeap: boolean,
    readonly isInPlace: boolean,
    readonly omitsFunctionSource: boolean,
    readonly obfuscates: boolean,
    /** `--sourcemap=external`. With `--aot` it means what `--obfuscate` means, but for the names that the program itself reads. */
    readonly hasExternalSourceMap: boolean,
    readonly admitsInspector: boolean,
    readonly allowsCodeFromDisk: boolean,
    /** `--check` */
    readonly checksTypes: boolean,
    readonly trim: TrimFlags,
    readonly developerWords: Inline<Pinned<Vec<[string, Bytes | null]>>>,
    readonly isCrossCompile: boolean,
    readonly execArgv: Bytes,
  ) {}
}

export class CompileSettings implements Value {
  constructor(
    readonly aot: Pinned<AotOptions> | null,
    readonly trim: Pinned<TrimRequest>,
  ) {}

  trimRequest(): Pinned<TrimRequest> {
    "use inline";
    const aot = this.aot;
    return aot !== null ? aot.trim : this.trim;
  }
}

export const enum OptionErrorKind {
  Requires,
  EmbeddedOptionLoadsCode,
  BothAotAndNoAot,
  Watch,
  Declarations,
  App,
  Bytecode,
  CrossCompile,
  HardenedBunRunsOnlyCompiledCode,
  InvalidValue,
  DeveloperWord,
  Trim,
  UnknownCompileKey,
  KeyBelongsInCompile,
}
export type OptionError =
  | { readonly kind: OptionErrorKind.Requires; readonly option: OptionName; readonly needed: OptionName }
  | { readonly kind: OptionErrorKind.EmbeddedOptionLoadsCode; readonly option: Bytes; readonly excludedBy: OptionName }
  | { readonly kind: OptionErrorKind.BothAotAndNoAot }
  | { readonly kind: OptionErrorKind.Watch }
  | { readonly kind: OptionErrorKind.Declarations }
  | { readonly kind: OptionErrorKind.App }
  | { readonly kind: OptionErrorKind.Bytecode }
  | { readonly kind: OptionErrorKind.CrossCompile }
  | { readonly kind: OptionErrorKind.HardenedBunRunsOnlyCompiledCode }
  | { readonly kind: OptionErrorKind.InvalidValue; readonly option: OptionName; readonly value: Bytes }
  | { readonly kind: OptionErrorKind.DeveloperWord; readonly key: string; readonly word: Pinned<Buf>; readonly sentence: Pinned<Buf> }
  | { readonly kind: OptionErrorKind.Trim; readonly value: TrimError }
  | { readonly kind: OptionErrorKind.UnknownCompileKey; readonly key: Bytes; readonly suggestion: string | null }
  | { readonly kind: OptionErrorKind.KeyBelongsInCompile; readonly key: Bytes };

function allowedValues(option: OptionName): string {
  switch (option.kind) {
    case OptionNameKind.Explain:
      return EXPLAIN_ALLOWED;
    case OptionNameKind.TrimLocales:
      return LOCALES_ALLOWED;
    case OptionNameKind.Developer:
      if (option.value === "harden") return HARDENING_ALLOWED;
      break;
    case OptionNameKind.References:
      return "one of narrow, wide";
    case OptionNameKind.Threads:
      return "a whole number above zero";
    case OptionNameKind.CodeGenerationFromStrings:
      return '"strict", or no value';
  }
  unreachable();
}

function writeSpelling(option: OptionName, origin: RequestOrigin, out: Pinned<Buf>): void {
  let spelling: string;
  switch (option.kind) {
    case OptionNameKind.Compile:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--compile";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile";
        break;
      }
      unreachable();
    case OptionNameKind.Aot:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--aot";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.aot";
        break;
      }
      unreachable();
    case OptionNameKind.Explain:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--explain";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotExplain";
        break;
      }
      unreachable();
    case OptionNameKind.Trim:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--trim";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.trim";
        break;
      }
      unreachable();
    case OptionNameKind.TrimLocales:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--trim-locales";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.trim.locales";
        break;
      }
      unreachable();
    case OptionNameKind.Obfuscate:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--obfuscate";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.obfuscate";
        break;
      }
      unreachable();
    case OptionNameKind.ExternalSourceMap:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--sourcemap=external";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = 'sourcemap: "external"';
        break;
      }
      unreachable();
    case OptionNameKind.FunctionSource:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--no-compile-function-source";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.functionSource: false";
        break;
      }
      unreachable();
    case OptionNameKind.Inspector:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--compile-inspector";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.inspector";
        break;
      }
      unreachable();
    case OptionNameKind.CodeFromDisk:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--aot-allow-code-from-disk";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.allowCodeFromDisk";
        break;
      }
      unreachable();
    case OptionNameKind.ExecArgv:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--compile-exec-argv";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "compile.execArgv";
        break;
      }
      unreachable();
    case OptionNameKind.CodeGenerationFromStrings:
      if (origin === RequestOrigin.BuildFlag || origin === RequestOrigin.CompileCommand) {
        spelling = "--disallow-code-generation-from-strings";
        break;
      }
      if (origin === RequestOrigin.BuildApi) {
        spelling = "disallowCodeGenerationFromStrings";
        break;
      }
      unreachable();
    case OptionNameKind.HugeHeap:
      spelling = "--aot-huge-heap";
      break;
    case OptionNameKind.InPlace:
      spelling = "--compile-in-place";
      break;
    case OptionNameKind.TrimWithout:
      spelling = "--trim-without";
      break;
    case OptionNameKind.TrimTemplate:
      spelling = "--trim-template";
      break;
    case OptionNameKind.Threads:
      spelling = "--aot-threads";
      break;
    case OptionNameKind.References:
      spelling = "--aot-references";
      break;
    case OptionNameKind.Developer: {
      if (option.value === "check" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotCheck";
        break;
      }
      if (option.value === "harden" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotHarden";
        break;
      }
      if (option.value === "testing" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotTesting";
        break;
      }
      if (option.value === "out" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotOut";
        break;
      }
      if (option.value === "order" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotOrder";
        break;
      }
      if (option.value === "record-order" && origin === RequestOrigin.BuildApi) {
        spelling = "compile.aotRecordOrder";
        break;
      }
      const key = option.value;
      spelling = developerFlagName(key);
      break;
    }
  }
  out.addText(spelling);
}

function developerFlagName(key: string): string {
  let flag: [string, string, Form] | null = null;
  for (const item of DEVELOPER_FLAGS) {
    const flagKey = item[0];
    if (flagKey === key) {
      flag = item;
      break;
    }
  }
  return flag![1];
}

export function optionErrorWriteMessage(self: OptionError, origin: RequestOrigin, out: Pinned<Buf>): void {
  switch (self.kind) {
    case OptionErrorKind.Requires: {
      const { option, needed } = self;
      writeSpelling(option, origin, out);
      out.addText(" requires ");
      writeSpelling(needed, origin, out);
      if (origin === RequestOrigin.BuildApi && needed.kind === OptionNameKind.Aot) {
        out.addShort(0x65757274203an, 6);
        return;
      }
      return;
    }
    case OptionErrorKind.EmbeddedOptionLoadsCode: {
      const option = self.option;
      writeSpelling(self.excludedBy, origin, out);
      out.addText(" does not support ");
      out.add(option);
      out.addShort(0x206e6920n, 4);
      writeSpelling({ kind: OptionNameKind.ExecArgv }, origin, out);
      out.addText(" because the executable only runs code that was compiled into it");
      return;
    }
    case OptionErrorKind.BothAotAndNoAot:
      out.addText("Cannot use both --aot and --no-aot");
      return;
    case OptionErrorKind.Watch: {
      const withoutCompiling = origin === RequestOrigin.CompileCommand ? letters("with --no-aot") : letters("without --aot");
      out.addText(requestOriginSubject(origin));
      out.addText(" does not support --watch: the executable is compiled once. Watch ");
      out.add(withoutCompiling);
      out.addText(", or run the command again after a change");
      return;
    }
    case OptionErrorKind.Declarations:
      out.addText("--dts requires --outdir, and cannot be used with --compile");
      return;
    case OptionErrorKind.App:
      out.addText(requestOriginSubject(origin));
      out.addText(" does not support --app");
      return;
    case OptionErrorKind.Bytecode: {
      let message: Bytes;
      switch (origin) {
        case RequestOrigin.CompileCommand:
          message = CANNOT_USE_BYTECODE;
          break;
        case RequestOrigin.BuildFlag:
          message = CANNOT_USE_BOTH;
          break;
        default:
          message = COMPILE_AOT_CANNOT;
          break;
      }
      out.add(message);
      return;
    }
    case OptionErrorKind.CrossCompile:
      compileFailureWriteMessage({ kind: CompileFailureKind.CrossCompilation }, origin, CompileTarget.default(), out);
      return;
    case OptionErrorKind.HardenedBunRunsOnlyCompiledCode:
      writeSpelling({ kind: OptionNameKind.CodeFromDisk }, origin, out);
      out.addText(" is not available in this build of Bun. Its executables only run code that was compiled into them");
      return;
    case OptionErrorKind.InvalidValue: {
      const { option, value } = self;
      out.addText("Invalid value for ");
      writeSpelling(option, origin, out);
      out.addShort(0x22203an, 3);
      out.add(value);
      out.addText('". Must be ');
      out.addText(allowedValues(option));
      return;
    }
    case OptionErrorKind.DeveloperWord: {
      const { key, word, sentence } = self;
      if (origin === RequestOrigin.BuildApi) {
        writeSpelling({ kind: OptionNameKind.Developer, value: key }, origin, out);
      } else {
        out.addShort(0x2d746f612d2dn, 6);
        out.add(word.bytes());
      }
      out.addShort(0x203an, 2);
      out.add(sentence.bytes());
      return;
    }
    case OptionErrorKind.Trim: {
      const error = self.value;
      trimErrorWriteMessage(error, out);
      return;
    }
    case OptionErrorKind.UnknownCompileKey:
      writeUnknownCompileKey(self.key, self.suggestion, out);
      return;
    case OptionErrorKind.KeyBelongsInCompile: {
      const key = self.key;
      out.push(ch('"'));
      out.add(key);
      out.addText('" goes inside compile. Write compile: { ');
      out.add(key);
      out.addShort(0x7d202e2e2e203an, 7);
      return;
    }
  }
  unreachable();
}

function writeUnknownCompileKey(key: Bytes, suggestion: string | null, out: Pinned<Buf>): void {
  out.addShort(0x2e656c69706d6f63n, 8);
  out.add(key);
  out.addText(" is not a valid option.");
  if (suggestion !== null) {
    out.addText(" Did you mean compile.");
    out.addText(suggestion);
    out.push(ch("?"));
  }
  out.addText(' Options that start with "aot": ');
  out.addText(COMPILE_AOT_KEYS.join(", "));
}

export function resolve(flags: Pinned<CompileFlags>): CompileSettings {
  checkCombination(flags);
  const explain = explainSet(flags.explain.all());
  const trim = resolveTrim(flags);
  if (!flags.aot) return new CompileSettings(null, trim);
  const embedded = readExecArgv(flags.execArgv);
  const obfuscates = flags.obfuscates || flags.hasExternalSourceMap;
  // The source text has every name that an obfuscated build leaves out.
  const embedsFunctionSource = !flags.omitsFunctionSource && !obfuscates;
  const admitsInspector = flags.admitsInspector || execArgvOptionsAdmitsInspector(embedded);
  if (!embedsFunctionSource || !admitsInspector) {
    const option = execArgvOptionsFirstThatLoadsCode(embedded);
    if (option !== null) {
      const excludedBy: OptionName = flags.omitsFunctionSource
        ? { kind: OptionNameKind.FunctionSource }
        : flags.obfuscates
          ? { kind: OptionNameKind.Obfuscate }
          : flags.hasExternalSourceMap
            ? { kind: OptionNameKind.ExternalSourceMap }
            : { kind: OptionNameKind.Aot };
      throw new ThrownOptionError({ kind: OptionErrorKind.EmbeddedOptionLoadsCode, option: kept(option.label), excludedBy });
    }
  }
  const keepsNames = flags.hasExternalSourceMap && !flags.obfuscates;
  const codeGenerationFromStrings = embedded.codeGenerationFromStrings;
  const featuresOfEmbeddedOptions = pinned(execArgvOptionsFeatures(embedded));
  const warnsOfRejections = embedded.warnsOfRejections;
  const { allowsCodeFromDisk: loadsCodeFromDisk, isInPlace: runsInPlace, checksTypes: looksForTypeErrors } = flags;
  const options = pinned(
    new AotOptions(
      embedsFunctionSource,
      explain,
      trim.moved(),
      /* takesFirstTexts */ false,
      /* emitsSymbols */ false,
      /* omitsBuiltinModules */ false,
      obfuscates,
      keepsNames,
      codeGenerationFromStrings,
      admitsInspector,
      featuresOfEmbeddedOptions.moved(),
      warnsOfRejections,
      loadsCodeFromDisk,
      /* isolatesCodeFromDisk */ false,
      /* onlyTestsLoadCodeFromDisk */ false,
      /* orderFiles */ new Buf(),
      /* recordsOrder */ false,
      /* otherProducts */ new Vec<Pinned<Buf>>(),
      /* writesNoExecutable */ false,
      /* discardsFirstVisits */ false,
      /* checkOrder */ 1,
      /* typeErrorsWarn */ false,
      runsInPlace,
      /* missingTsconfigOverride */ null,
      /* checksOnly */ false,
      looksForTypeErrors,
      DependencyTypeErrors.NotChecked,
      /* runsTests */ false,
      /* hasGlobalsOfVitest */ false,
      /* countsExecutions */ false,
      /* beforeRead */ null,
      /* entryPointsRunAgain */ false,
      /* typescriptDropsAbsentExports */ false,
      /* runsInSeveralRealms */ false,
      ReplacedByTests.default().moved(),
      /* preload */ null,
      /* threadCount */ null,
      /* platform */ null,
      /* userDefinedNames */ new Vec<Bytes>(),
      /* optionWords */ new Vec<Bytes>(),
      /* hardeningNames */ new Vec<Bytes>(),
      /* hardeningWords */ new Vec<Bytes>(),
    ),
  );
  for (const developerWord of flags.developerWords.all()) {
    const key = developerWord[0];
    applyDeveloperWord(key, developerWord[1], options);
  }
  return new CompileSettings(options, TrimRequest.default());
}

function checkCombination(flags: Pinned<CompileFlags>): void {
  if (flags.aot && flags.noAot) throw new ThrownOptionError({ kind: OptionErrorKind.BothAotAndNoAot });
  if (!flags.isExecutable) checkRequiresExecutable(flags);
  if (flags.aot) {
    checkAotCombination(flags);
    return;
  }
  checkRequiresAot(flags);
}

function checkRequiresExecutable(flags: Pinned<CompileFlags>): void {
  const trim = flags.trim;
  let option: OptionName;
  if (flags.aot) option = { kind: OptionNameKind.Aot };
  else if (trim.asksToRemoveUnused()) option = { kind: OptionNameKind.Trim };
  else if (trim.removeInternal.length !== 0) option = { kind: OptionNameKind.TrimWithout };
  else if (trim.isTemplate) option = { kind: OptionNameKind.TrimTemplate };
  else return;
  throw new ThrownOptionError({ kind: OptionErrorKind.Requires, option, needed: { kind: OptionNameKind.Compile } });
}

function checkRequiresAot(flags: Pinned<CompileFlags>): void {
  let option: OptionName;
  if (flags.explain.length !== 0) {
    option = { kind: OptionNameKind.Explain };
  } else if (flags.hasHugeHeap) {
    option = { kind: OptionNameKind.HugeHeap };
  } else if (flags.isInPlace) {
    option = { kind: OptionNameKind.InPlace };
  } else if (flags.obfuscates) {
    option = { kind: OptionNameKind.Obfuscate };
  } else if (flags.admitsInspector) {
    option = { kind: OptionNameKind.Inspector };
  } else if (flags.allowsCodeFromDisk) {
    option = { kind: OptionNameKind.CodeFromDisk };
  } else if (flags.developerWords.length > 0) {
    const key = flags.developerWords.room[0][0];
    option = { kind: OptionNameKind.Developer, value: key };
  } else {
    return;
  }
  throw new ThrownOptionError({ kind: OptionErrorKind.Requires, option, needed: { kind: OptionNameKind.Aot } });
}

function checkAotCombination(flags: Pinned<CompileFlags>): void {
  "use inline";
  if (flags.isCrossCompile) throw new ThrownOptionError({ kind: OptionErrorKind.CrossCompile });
}

export function explainSet(values: Lasting<Bytes[]>): ExplainSet {
  let set: ExplainSet = 0;
  for (const value of values) {
    let found: [Bytes, u16] | null = null;
    for (const item of EXPLAIN_NAMES) {
      const name = item[0];
      if (isSame(name, value)) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const member = found[1];
      set |= member;
    } else {
      throw new ThrownOptionError({ kind: OptionErrorKind.InvalidValue, option: { kind: OptionNameKind.Explain }, value });
    }
  }
  return set;
}

function checkUnknownNames(names: Pinned<Vec<Bytes>>): void {
  "use inline";
  const error = trimRequestErrorForUnknownNames(names);
  if (error !== null) throw new ThrownOptionError({ kind: OptionErrorKind.Trim, value: { kind: TrimErrorKind.Request, value: error } });
}

function resolveTrim(flags: Pinned<CompileFlags>): Pinned<TrimRequest> {
  const trim = flags.trim;
  const unknown_ = pinned(new Vec<Bytes>());
  const allow = pinned(roomy<TrimFeature>(trim.allow.length));
  for (const name of trim.allow.all()) {
    const feature = trimFeatureFromName(name);
    if (feature !== null) allow.push(feature);
    else unknown_.push(name);
  }
  const remove = pinned(roomy<TrimFeature>(trim.remove.length));
  for (const name of trim.remove.all()) {
    const feature = trimFeatureFromName(name);
    if (feature !== null) remove.push(feature);
    else unknown_.push(name);
  }
  checkUnknownNames(unknown_);
  const name = remove.all().find(item => allow.all().includes(item)) ?? null;
  if (name !== null) {
    throw new ThrownOptionError({
      kind: OptionErrorKind.Trim,
      value: { kind: TrimErrorKind.Request, value: { kind: TrimRequestErrorKind.AllowedAndRemoved, value: name } },
    });
  }
  const unknownInternal = pinned(new Vec<Bytes>());
  const removeInternal = pinned(roomy<Feature>(trim.removeInternal.length));
  for (const name of trim.removeInternal.all()) {
    const feature = featureFromName(name);
    if (feature !== null) removeInternal.push(feature);
    else unknownInternal.push(name);
  }
  const error = trimRequestErrorForUnknownFeatures(unknownInternal);
  if (error !== null) throw new ThrownOptionError({ kind: OptionErrorKind.Trim, value: { kind: TrimErrorKind.Request, value: error } });
  const locales = trim.locales;
  const bytess: Lasting<Pinned<Vec<Bytes>>[]> = locales !== null ? [locales] : [];
  let bytes: Bytes | null = null;
  outer: for (const part of bytess) {
    for (const item of part.all()) {
      if (item.length === 0) {
        bytes = item;
        break outer;
      }
    }
  }
  if (bytes !== null) {
    throw new ThrownOptionError({ kind: OptionErrorKind.InvalidValue, option: { kind: OptionNameKind.TrimLocales }, value: bytes });
  }
  const removesUnused = trim.asksToRemoveUnused();
  const tags = trim.locales;
  const bytess2: Pinned<Vec<Bytes>> | null = tags !== null ? mappedList<Bytes, Bytes>(tags.all(), item => kept(item)) : null;
  return new TrimRequest(
    removesUnused,
    allow.moved(),
    remove.moved(),
    removeInternal.moved(),
    /* locales */ bytess2,
    trim.logs,
    trim.isTemplate,
  );
}

function readOrderFile(path: Bytes, orderFiles: Pinned<Buf>): void {
  const bytes = pinned(File.readFromFd(fdCwd(), path));
  const text = stripPrefix(bytes.bytes(), "\xef\xbb\xbf") ?? bytes.bytes();
  const lastIndex = immutableLastIndexOfChar(text, 10);
  const end = lastIndex !== null ? lastIndex + 1 : 0;
  const all = splitInclusive(text.subarray(0, end), given => given === 10);
  const vec = pinned(new Vec<Bytes>());
  let skips = true;
  for (const item of all) {
    const line = stripSuffix(item, "\n") ?? item;
    const line2 = stripSuffix(line, "\r") ?? line;
    if (skips && (trimAscii(line2).length === 0 || startsWithText(line2, "#"))) continue;
    skips = false;
    vec.push(line2);
  }
  const lines = vec.all();
  let holds: boolean;
  if (!!(lines.length > 0)) {
    const line = lines[0];
    holds = !isSame(line, HEAD);
  } else {
    holds = true;
  }
  if (holds) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} --aot-order: ${asUtf8(path)} is not an order file, so it has no effect\n`,
    );
    flush();
    return;
  }
  for (const line of lines) {
    orderFiles.add(line);
    orderFiles.push(10);
  }
}

const HEAD: Bytes = bytesOf("aot-order v1");

function applyDeveloperWord(key: string, value: Bytes | null, options: Pinned<AotOptions>): void {
  const text = value ?? NOTHING;
  if (key === "references") {
    if (!isText(text, "narrow") && !isText(text, "wide")) {
      throw new ThrownOptionError({ kind: OptionErrorKind.InvalidValue, option: { kind: OptionNameKind.References }, value: text });
    }
  } else if (key === "threads") {
    const result: u32 | null = orNull(() => parseInt<u32>(text, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    const threadCount: u32 | null = result !== null ? (result !== 0 ? result : null) : null;
    const invalid: OptionError = {
      kind: OptionErrorKind.InvalidValue,
      option: { kind: OptionNameKind.Threads },
      value: text,
    };
    if (threadCount === null) throw new ThrownOptionError(invalid);
    options.threadCount = threadCount;
  } else if (key !== "erase-types") {
    if (key === "refuse-code-from-disk") {
      options.loadsCodeFromDisk = false;
    } else {
      if (key === "symbols" && options.obfuscates) {
        throw new ThrownOptionError({
          kind: OptionErrorKind.DeveloperWord,
          key,
          word: Buf.ofText(key),
          sentence: Buf.ofText(
            "cannot be used with --obfuscate or --sourcemap=external, which keep the names of stack frames out of the executable",
          ),
        });
      }
      if (key === "symbols") {
        options.emitsSymbols = true;
      } else if (key === "no-builtin-modules") {
        options.omitsBuiltinModules = true;
      } else if (key !== "out") {
        if (!(key === "order" && text.length === 0)) {
          if (key === "order") {
            try {
              readOrderFile(text, options.orderFiles);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownOptionError({
                kind: OptionErrorKind.DeveloperWord,
                key,
                word: Buf.ofText(key),
                sentence: Buf.ofText(`${asUtf8(text)} cannot be read: ${displayed(e.error)}`),
              });
            }
          } else if (key === "record-order") {
            options.recordsOrder = true;
          } else if (key === "testing" && isText(text, "NoExecutable")) {
            // The other words of --aot-testing are the engine's.
            options.writesNoExecutable = true;
          } else if (key === "testing" && isText(text, "FirstTexts")) {
            options.takesFirstTexts = true;
          } else if (key === "testing" && isText(text, "DiscardsFirstVisits")) {
            options.discardsFirstVisits = true;
          } else if (!(key === "testing" && isText(text, "LowersInParts"))) {
            if (key === "testing" && startsWithText(text, "CheckOrder=")) {
              const order = caught((): u32 => parseInt(text.subarray(11), 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
              const isPermutation = (order: u32): boolean => order % 2 === 1;
              const invalid: OptionError = {
                kind: OptionErrorKind.DeveloperWord,
                key,
                word: optionWord(key, value),
                sentence: Buf.ofText("takes an odd number"),
              };
              let result: u32 | null;
              try {
                if (order instanceof ThrownParseIntError) throw order;
                result = order;
              } catch (e) {
                if (!(e instanceof ThrownParseIntError)) throw e;
                result = null;
              }
              const checkOrder = result !== null && isPermutation(result) ? result : null;
              if (checkOrder === null) throw new ThrownOptionError(invalid);
              options.checkOrder = checkOrder;
            } else if (key === "testing" && isText(text, "TypeErrorsWarn")) {
              options.typeErrorsWarn = true;
            } else if (key === "testing" && isText(text, "IsolatedCodeFromDisk")) {
              if (!options.loadsCodeFromDisk || options.runsInPlace) {
                throw new ThrownOptionError({
                  kind: OptionErrorKind.DeveloperWord,
                  key,
                  word: optionWord(key, value),
                  sentence: Buf.ofText("is for an executable that is built with --aot-allow-code-from-disk"),
                });
              }
              options.isolatesCodeFromDisk = true;
            } else if (key === "harden") {
              const iterator = split(text, letters(","));
              for (;;) {
                const name = iterator.iteratorNext();
                if (name === null) break;
                let found: [Bytes, Lasting<Bytes[]>] | null = null;
                for (const item of HARDENING_NAMES) {
                  const known = item[0];
                  if (isSame(known, name)) {
                    found = item;
                    break;
                  }
                }
                if (found === null) {
                  throw new ThrownOptionError({
                    kind: OptionErrorKind.InvalidValue,
                    option: { kind: OptionNameKind.Developer, value: key },
                    value: name,
                  });
                }
                const words = found[1];
                if (!options.hardeningNames.all().some(x => isSame(x, name))) options.hardeningNames.push(kept(name));
                for (const word of words) {
                  const isNew = !options.optionWords.all().some(x => isSame(x, word));
                  addEngineWord(key, Buf.of(word), options);
                  if (isNew) options.hardeningWords.push(kept(word));
                }
              }
            } else {
              const word = pinned(optionWord(key, value));
              options.hardeningWords.retain(implied => !isSame(implied, word.bytes()));
              addEngineWord(key, word, options);
            }
          }
        }
      }
    }
  }
}

function addEngineWord(key: string, word: Pinned<Buf>, options: Pinned<AotOptions>): void {
  const rejected = runRemovableBody(
    (): RejectedOptionWord | null => {
      // The table of these words is part of the compiler. Without the compiler the build fails whatever the word is.
      try {
        bunAotCheckOptionWord(options.optionWords.all(), word.bytes());
        return null;
      } catch (e) {
        if (!(e instanceof ThrownRejectedOptionWord)) throw e;
        return e.error;
      }
    },
    (): RejectedOptionWord | null => null,
    3,
    135,
  );
  if (rejected !== null) {
    throw new ThrownOptionError({ kind: OptionErrorKind.DeveloperWord, key, word: rejected.word, sentence: rejected.sentence });
  }
  // A name that is written twice asks for nothing more.
  if (!options.optionWords.all().some(x => isSame(x, word.bytes()))) options.optionWords.push(word.bytes());
}

function optionWord(key: string, value: Bytes | null): Buf {
  "use inline";
  const word = pinned(Buf.ofText(key));
  if (value !== null) {
    word.push(ch("="));
    word.add(value);
  }
  return word.moved();
}

function normalizeName(name: Bytes): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const item of name) {
    if (!!(item === 45 || item === 95)) continue;
    all.push(lower(item));
  }
  return all.moved();
}

function suggest(written: Bytes, candidates: Lasting<string[]>): string | null {
  const written2 = pinned(normalizeName(written));
  let best: [string, usize] | null = null;
  for (const candidate of candidates) {
    const distance = editDistance_U8CopiedIterU8(written2.bytes(), normalizeName(bytesOf(candidate)).bytes());
    if (distance <= MAX_SUGGESTION_DISTANCE && (best === null || distance < best[1])) best = [candidate, distance];
  }
  return best !== null ? best[0] : null;
}

export function misplacedKey(key: Bytes, isInsideCompile: boolean): OptionError | null {
  const isAotKey = COMPILE_AOT_KEYS.some(x => isText(key, x));
  if (isInsideCompile) {
    return startsWithText(key, "aot") && !isAotKey
      ? { kind: OptionErrorKind.UnknownCompileKey, key, suggestion: suggest(key, COMPILE_AOT_KEYS) }
      : null;
  }
  return isAotKey ? { kind: OptionErrorKind.KeyBelongsInCompile, key } : null;
}

export function isAotRequested(cmd: Tag, args: Args): boolean {
  if (cmd === Tag.CompileCommand) return !args.flag(letters("--no-aot"));
  return args.flag(letters("--aot"));
}

function exitWithMessage(message: Bytes): never {
  "use inline";
  printErrorAndNotes(message);
  exit(1);
}

function exitWithError(error: OptionError, origin: RequestOrigin): never {
  "use inline";
  const message = pinned(new Buf());
  optionErrorWriteMessage(error, origin, message);
  exitWithMessage(message.bytes());
}

export function codeGenerationFromStrings(execArgv: Bytes): CodeGenerationFromStrings {
  return readExecArgv(execArgv).codeGenerationFromStrings;
}

export function prependCodeGenerationFlag(level: Bytes, execArgv: Bytes): Buf {
  if (codeGenerationFromStringsFromFlagValue(level) === null) {
    throw new ThrownOptionError({
      kind: OptionErrorKind.InvalidValue,
      option: { kind: OptionNameKind.CodeGenerationFromStrings },
      value: level,
    });
  }
  const levelSeparator = level.length === 0 ? NOTHING : letters("=");
  const argumentSeparator = execArgv.length === 0 ? NOTHING : letters(" ");
  return concat(CODE_GENERATION_FLAG, levelSeparator, level, argumentSeparator, execArgv);
}

function applyCodeGenerationFlag(args: Args, ctx: ContextData, origin: RequestOrigin): void {
  const level = args.option(CODE_GENERATION_FLAG);
  if (level === null) return;
  if (!ctx.bundlerOptions.compile) {
    exitWithError(
      {
        kind: OptionErrorKind.Requires,
        option: { kind: OptionNameKind.CodeGenerationFromStrings },
        needed: { kind: OptionNameKind.Compile },
      },
      origin,
    );
  }
  const execArgv = caught(
    (): Pinned<Buf> => prependCodeGenerationFlag(level, ctx.bundlerOptions.compileExecArgv ?? NOTHING),
    ThrownOptionError,
  );
  if (!(execArgv instanceof ThrownOptionError)) {
    ctx.bundlerOptions.compileExecArgv = execArgv.bytes();
    return;
  }
  const error = execArgv.error;
  exitWithError(error, origin);
}

function readDeveloperWords(args: Args): Vec<[string, Bytes | null]> {
  const words = pinned(new Vec<[string, Bytes | null]>());
  for (const [key, name, form] of DEVELOPER_FLAGS) {
    switch (form) {
      case Form.Flag:
        if (args.flag(bytesOf(name))) words.push([key, null]);
        break;
      case Form.One: {
        const value = args.option(bytesOf(name));
        if (value !== null) words.push([key, value]);
        break;
      }
      case Form.Many:
        for (const item of args.options(bytesOf(name))) words.push([key, item]);
        break;
      default:
        for (const part of args.options(bytesOf(name))) {
          const iterator = split(part, letters(","));
          for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
            if (next.length === 0) continue;
            words.push([key, next]);
          }
        }
        break;
    }
  }
  return words.moved();
}

function readBuildFlags(cmd: Tag, args: Args, ctx: ContextData): Pinned<CompileFlags> {
  const options = ctx.bundlerOptions;
  const writesNoAot = cmd === Tag.CompileCommand ? args.flag(letters("--no-aot")) : WRITES_NO_AOT[0];
  const noAot = writesNoAot && args.flag(letters("--aot"));
  const localeLists = args.options(letters("--trim-locales"));
  const isExecutable = options.compile;
  const aot = isAotRequested(cmd, args) || noAot;
  const options2 = pinned(vecOf(args.options(letters("--explain")).slice()));
  const hasHugeHeap = args.flag(letters("--aot-huge-heap"));
  const isInPlace = args.flag(letters("--compile-in-place"));
  const omitsFunctionSource = args.flag(letters("--no-compile-function-source"));
  const obfuscates = args.flag(letters("--obfuscate"));
  const option = args.option(letters("--sourcemap"));
  const hasExternalSourceMap = option !== null && isText(option, "external");
  const admitsInspector = args.flag(letters("--compile-inspector"));
  const allowsCodeFromDisk = args.flag(letters("--aot-allow-code-from-disk"));
  const checksTypes = args.flag(letters("--check"));
  const removesUnused = args.flag(letters("--trim"));
  const all = args.options(letters("--trim-without"));
  const removeInternal = pinned(new Vec<Bytes>());
  for (const part of all) {
    const iterator = split(part, letters(","));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      removeInternal.push(next);
    }
  }
  let locales: Pinned<Vec<Bytes>> | null;
  if (localeLists.length !== 0) {
    const vec = pinned(new Vec<Bytes>());
    for (const part of localeLists) {
      const iterator = split(part, letters(","));
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
    }
    locales = vec;
  } else {
    locales = null;
  }
  const isTemplate = args.flag(letters("--trim-template"));
  const developerWords = pinned(readDeveloperWords(args));
  const compileExecArgv = options.compileExecArgv;
  return new CompileFlags(
    isExecutable,
    aot,
    noAot,
    /* explain */ options2.moved(),
    hasHugeHeap,
    isInPlace,
    omitsFunctionSource,
    obfuscates,
    hasExternalSourceMap,
    admitsInspector,
    allowsCodeFromDisk,
    checksTypes,
    new TrimFlags(
      removesUnused,
      /* allow */ new Vec<Bytes>(),
      /* remove */ new Vec<Bytes>(),
      removeInternal,
      locales,
      /* logs */ false,
      isTemplate,
    ),
    developerWords.moved(),
    /* isCrossCompile */ !options.compileTarget.isThisBun(),
    compileExecArgv ?? NOTHING,
  );
}

export function parseBuildFlags(cmd: Tag, args: Args, ctx: ContextData): void {
  "use cold";
  const executable = args.option(letters("--aot-stored-strings"));
  if (executable !== null) absent("bun_runtime::cli::compile_command::stored_strings::print_stored_strings_and_exit");
  const argsExecutable = args.option(letters("--aot-stored-strings-json"));
  if (argsExecutable !== null) absent("bun_runtime::cli::compile_command::stored_strings::print_stored_strings_and_exit");
  const origin = cmd === Tag.CompileCommand ? RequestOrigin.CompileCommand : RequestOrigin.BuildFlag;
  applyCodeGenerationFlag(args, ctx, origin);
  const settings = caught(() => resolve(readBuildFlags(cmd, args, ctx)), ThrownOptionError);
  if (settings instanceof ThrownOptionError) {
    const error = settings.error;
    exitWithError(error, origin);
  }
  const options = ctx.bundlerOptions;
  if (settings.trimRequest().removesUnused && !args.flag(letters("--compile-autoload-bunfig"))) options.compileAutoloadBunfig = false;
  options.aot = settings.aot;
  options.trim.become(settings.trim);
}

/** `bun test --aot` runs compiled code. `bun run --aot` checks the program and runs it from its source. */
function compilesBeforeRun(cmd: Tag, args: Args): boolean {
  return args.flag(letters("--debug-aot")) || (cmd === Tag.TestCommand && args.flag(letters("--aot")));
}

export function checksBeforeEachRun(cmd: Tag, args: Args): boolean {
  if (cmd === Tag.RunAsNodeCommand) return false;
  return args.option(letters("--aot-checked")) !== null || (args.flag(letters("--aot")) && !compilesBeforeRun(cmd, args));
}

export function parseRuntimeFlags(cmd: Tag, args: Args, ctx: ContextData): void {
  if (cmd === Tag.RunAsNodeCommand) return;
  const hasAotFlag =
    args.option(letters("--aot-decode-crash-report")) !== null ||
    args.flag(letters("--aot-build-id")) ||
    args.option(letters("--aot-graph-fd")) !== null ||
    args.option(letters("--aot-checked")) !== null ||
    args.flag(letters("--aot")) ||
    args.flag(letters("--debug-aot")) ||
    args.flag(letters("--aot-allow-code-from-disk")) ||
    args.flag(letters("--aot-huge-heap"));
  if (hasAotFlag) applyRuntimeFlags(cmd, args, ctx);
}

function applyRuntimeFlags(cmd: Tag, args: Args, ctx: ContextData): void {
  "use cold";
  noteEnvironmentFiles(args.options(letters("--env-file")));
  if (args.flag(letters("--aot-build-id"))) printBuildIdAndExit();
  const report = args.option(letters("--aot-decode-crash-report"));
  if (report !== null) setCrashReport(report);
  const descriptor = args.option(letters("--aot-graph-fd"));
  if (descriptor !== null) {
    useGraphDescriptor(descriptor);
    return;
  }
  const checkResult = args.option(letters("--aot-checked"));
  if (checkResult !== null) {
    useCheckResult(checkResult);
    return;
  }
  const hasHugeHeap = args.flag(letters("--aot-huge-heap"));
  const compiles = compilesBeforeRun(cmd, args);
  if (hasHugeHeap && !compiles) exitWithMessage(AOT_HUGE_HEAP);
  const loadsCodeFromDisk = args.flag(letters("--aot-allow-code-from-disk"));
  if (!(args.flag(letters("--aot")) || compiles)) {
    if (loadsCodeFromDisk) exitWithMessage(letters("--aot-allow-code-from-disk requires --aot"));
    return;
  }
  if (args.flag(letters("--aot")) && WRITES_NO_AOT[0]) exitWithError({ kind: OptionErrorKind.BothAotAndNoAot }, RequestOrigin.BuildFlag);
  checkRuntimeConflicts(ctx, compiles);
  const notEmpty = BUN_DEBUG_TEST_AOT_WORDS.getNotEmpty();
  const testWords = notEmpty !== null && compiles && cmd === Tag.TestCommand ? notEmpty : null;
  const all: Lasting<Bytes[]> = testWords !== null ? [testWords] : [];
  // A word that begins with `TestRun` is the test runner's, and `erase-types` and `out=<file>` are the front end's. The others go to the engine, which refuses every word that is not its own.
  const yes = pinned(new Vec<Bytes>());
  const no = pinned(new Vec<Bytes>());
  for (const part of all) {
    const iterator = split(part, letters(","));
    for (let word = iterator.iteratorNext(); word !== null; word = iterator.iteratorNext()) {
      if (startsWithText(word, "TestRun") || isText(word, "erase-types") || isText(word, "FirstTexts") || startsWithText(word, "out=")) {
        yes.push(word);
      } else {
        no.push(word);
      }
    }
  }
  const word = findUnknownTestRunWord(yes.all());
  if (word !== null) exitWithUnknownTestRunWord(word);
  // `VirtualMachine.useIsolationSourceProviderCache()`: there the transpiler hands the loader the record of a module, which says that it is TypeScript.
  // The process that runs the program gets the words of this one.
  // A test writes a module at run time and imports it, as under plain `bun test`.
  const embedsFunctionSource = !(cmd === Tag.TestCommand && args.flag(letters("--no-compile-function-source")));
  const takesFirstTexts = yes.all().some(other => isText(other, "FirstTexts"));
  const bytess = yes.all();
  let found: Bytes | null = null;
  for (const item of bytess) {
    const rest = stripPrefix(item, "out=");
    if (rest !== null) {
      found = rest;
      break;
    }
  }
  const entryPointsRunAgain = cmd === Tag.TestCommand && ctx.testOptions.repeatCount > 1;
  const typescriptDropsAbsentExports =
    cmd === Tag.TestCommand && ctx.testOptions.isolate && !(BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE.get() ?? false);
  const runsInSeveralRealms = cmd === Tag.TestCommand && ctx.testOptions.isolate;
  const list = mappedList<Bytes, Bytes>(no.all(), item => kept(item));
  const warnsOfRejections = args.option(letters("--unhandled-rejections")) !== null;
  const checksOnly = !compiles;
  const runsTests = cmd === Tag.TestCommand;
  const countsExecutions = cmd === Tag.TestCommand && compiles && ctx.testOptions.coverage.enabled;
  const loadsCodeFromDisk2 = loadsCodeFromDisk || (cmd === Tag.TestCommand && compiles);
  const onlyTestsLoadCodeFromDisk = !loadsCodeFromDisk && cmd === Tag.TestCommand && compiles;
  ctx.bundlerOptions.aot = new AotOptions(
    embedsFunctionSource,
    /* explain */ 0,
    TrimRequest.default().moved(),
    takesFirstTexts,
    /* emitsSymbols */ false,
    /* omitsBuiltinModules */ false,
    /* obfuscates */ false,
    /* keepsNames */ false,
    CodeGenerationFromStrings.Allowed,
    /* admitsInspector */ false,
    /* featuresOfEmbeddedOptions */ new Vec<Feature>(),
    warnsOfRejections,
    loadsCodeFromDisk2,
    /* isolatesCodeFromDisk */ false,
    onlyTestsLoadCodeFromDisk,
    /* orderFiles */ new Buf(),
    /* recordsOrder */ false,
    /* otherProducts */ new Vec<Pinned<Buf>>(),
    /* writesNoExecutable */ false,
    /* discardsFirstVisits */ false,
    /* checkOrder */ 1,
    /* typeErrorsWarn */ false,
    /* runsInPlace */ true,
    /* missingTsconfigOverride */ null,
    checksOnly,
    /* looksForTypeErrors */ false,
    DependencyTypeErrors.NotChecked,
    runsTests,
    /* hasGlobalsOfVitest */ false,
    countsExecutions,
    /* beforeRead */ null,
    entryPointsRunAgain,
    typescriptDropsAbsentExports,
    runsInSeveralRealms,
    ReplacedByTests.default().moved(),
    /* preload */ null,
    /* threadCount */ null,
    /* platform */ null,
    /* userDefinedNames */ new Vec<Bytes>(),
    /* optionWords */ list.moved(),
    /* hardeningNames */ new Vec<Bytes>(),
    /* hardeningWords */ new Vec<Bytes>(),
  );
}

function findUnknownTestRunWord(words: Lasting<Bytes[]>): Bytes | null {
  "use inline";
  return words.find(item => startsWithText(item, "TestRun") && !TEST_RUN_WORDS.some(other => isSame(other, item))) ?? null;
}

function exitWithUnknownTestRunWord(word: Bytes): never {
  const message = pinned(Buf.ofText("unknown word "));
  message.add(word);
  message.addText(" in BUN_DEBUG_TEST_AOT_WORDS. The words that start with TestRun are ");
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of TEST_RUN_WORDS) {
    if (!isFirst) all.addShort(0x202cn, 2);
    isFirst = false;
    all.add(item);
  }
  message.add(all.bytes());
  exitWithMessage(message.bytes());
}

function checkRuntimeConflicts(ctx: ContextData, compiles: boolean): void {
  const hotReload = ctx.debug.hotReload;
  if (!(hotReload === HotReload.None || !compiles)) {
    if (hotReload === HotReload.Watch && compiles && ctx.debug.watchFlag) exitWithMessage(AOT_DOES_NOT_SUPPORT_WATCH);
    exitWithMessage(AOT_DOES_NOT_SUPPORT_HOT);
  }
  const hasDebugger = ctx.runtimeOptions.debugger_.kind !== DebuggerKind.Unspecified || BUN_INSPECT.getNotEmpty() !== null;
  if (compiles && hasDebugger) exitWithMessage(AOT_DOES_NOT_SUPPORT_THE);
  if (ctx.runtimeOptions.eval_.script.length !== 0 || ctx.runtimeOptions.interactive) exitWithMessage(AOT_CAN_T);
}

/** Asked where the build that compiles begins. A page, which `--target=browser` makes of HTML entry points, doesn't come by. */
export function checkBuildConflicts(ctx: ContextData, origin: RequestOrigin): void {
  let error: OptionError;
  if (ctx.debug.hotReload !== HotReload.None) error = { kind: OptionErrorKind.Watch };
  else if (ctx.bundlerOptions.dts) error = { kind: OptionErrorKind.Declarations };
  else if (ctx.bundlerOptions.bake) error = { kind: OptionErrorKind.App };
  else if (ctx.bundlerOptions.bytecode) error = { kind: OptionErrorKind.Bytecode };
  else return;
  exitWithError(error, origin);
}

export function noteOptionsWithoutEffect(ctx: ContextData): void {
  const sourceMap = ctx.args.sourceMap;
  if (sourceMap !== null && (sourceMap === SourceMapMode.Inline || sourceMap === SourceMapMode.Linked)) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} only --sourcemap=external has an effect with --aot: a compiled program already reports source positions\n`,
    );
  }
  const options = ctx.bundlerOptions;
  const bytecodeFlags: [[boolean, string], [boolean, string], [boolean, string]] = [
    [options.bytecodeDepth !== 0xffffffff, "--bytecode-depth"],
    [options.bytecodeOrder.length !== 0, "--bytecode-order"],
    [!options.optimizeBytecode, "--no-optimize-bytecode"],
  ];
  const all: Lasting<[boolean, string][]> = [bytecodeFlags[0], bytecodeFlags[1], bytecodeFlags[2]];
  for (const item of all) {
    const isWritten = item[0];
    if (!isWritten) continue;
    const flag = item[1];
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} ${flag} has no effect with --aot: the program is compiled to machine code\n`,
    );
  }
  const outputFormat = options.outputFormat;
  if (outputFormat === Format.Cjs || outputFormat === Format.Iife) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} --format has no effect with --aot: each file keeps the module format it is written in\n`,
    );
  }
}

/** `--no-aot` is a flag of `bun compile` alone: the other commands meet it among the flags they don't know. */
const WRITES_NO_AOT: Lasting<boolean[]> = only<boolean>(false);

function unknownFlagMessage(group: FlagGroup, flag: UnknownLongFlag): Pinned<Buf> | null {
  if (!startsWithText(flag.name, "aot")) return null;
  const message = pinned(new Buf());
  if (group.otherParams.some(x => x.names.long !== null && isSame(x.names.long, flag.name))) {
    if (flag.isFromBunOptions) return null;
    message.addShort(0x2d2dn, 2);
    message.add(flag.name);
    message.addText(" is only valid with ");
    message.addText(group.otherCommands);
    message.push(ch("."));
  } else {
    message.addText("unknown flag --");
    message.add(flag.name);
    message.push(ch("."));
    const suggestion = suggest(flag.name, group.flags);
    if (suggestion !== null) {
      message.addText(" Did you mean ");
      message.addText(suggestion);
      message.push(ch("?"));
    }
  }
  message.addText(" The --aot flags for this command are ");
  message.addText(group.flags.join(", "));
  return message;
}

export function rejectUnknownFlags(cmd: Tag, unknown_: Lasting<UnknownLongFlag[]>): void {
  "use cold";
  let group: FlagGroup;
  switch (cmd) {
    case Tag.AutoCommand:
    case Tag.RunCommand:
    case Tag.TestCommand:
      group = RUN_FLAGS;
      break;
    case Tag.BuildCommand:
    case Tag.CompileCommand:
      group = BUILD_FLAGS;
      break;
    default:
      return;
  }
  const writesNoAot = (flag: UnknownLongFlag): boolean => isText(flag.name, "no-aot") && !flag.isFromBunOptions;
  if (unknown_.some(x => writesNoAot(x))) WRITES_NO_AOT[0] = true;
  let message: Pinned<Buf> | null = null;
  for (const item of unknown_) {
    const flagMessage = unknownFlagMessage(group, item);
    if (flagMessage !== null) {
      message = flagMessage;
      break;
    }
  }
  if (message !== null) exitWithMessage(message.bytes());
}

export class ThrownOptionError {
  constructor(readonly error: OptionError) {}
}
