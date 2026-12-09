"use on demand";
import { Buf, concat, stripPrefix, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiBlank, isText, kept } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import {
  AUTO_REQUIREMENTS_AT_HAND,
  AUTO_TABLE,
  CODE_GENERATION_PARAM,
  HOT_RELOAD_PARAMS,
  INSTALL_PARAM,
  NODE_SHORT_ALIASES,
  UNHANDLED_REJECTIONS_PARAM,
} from "../../ahead.ts";
import {
  CodeGenerationFromStrings,
  codeGenerationFromStringsByFlags,
  codeGenerationFromStringsCmp,
  codeGenerationFromStringsFromFlagValue,
  disallowCodeGenerationForRemovedInterpreter,
  disallowCodeGenerationFromStrings,
} from "../../bun-core/code-generation.ts";
import { unhandled_error_bun_version_string } from "../../bun-core/global.ts";
import { constBytesEq } from "../../bun-core/index.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { appendOptionsEnv, argv, argvIter, isBootstrapFlag, isStackTraceLimitFlag } from "../../bun-core/util.ts";
import { SliceIterator } from "../../clap/args.ts";
import type { Names, ParamHelp } from "../../clap/index.ts";
import { StreamingClap, ThrownArgError } from "../../clap/streaming.ts";
import { ADMITTED_CODE_INSPECTOR, admittedCodeContains } from "../../codegen/aot-schema-interface.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import {
  admittedCodeOf,
  loadsCodeOutsideImage,
  omitsFunctionSource as compiledProgramOmitsFunctionSource,
} from "../../model/jsc/compiled-program.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import type { ContextData } from "../../options-types/context.ts";
import { GlobalCache, mapGet } from "../../options-types/global-cache.ts";
import type { CompiledProgram } from "../../resolver/compiled-program.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import { OptionRequirement } from "../../trim/model.ts";
import { featureSetContains } from "../../trim/removable-features/feature-set.ts";
import { Feature, featureAllOutsideCompiledPrograms } from "../../trim/removable-features/index.ts";
import {
  type RuntimeRequirement,
  RuntimeRequirementKind,
  equalsRuntimeRequirement,
  runtimeRequirementIsAvailable,
} from "../../trim/removable-features/requirement.ts";

const BECAUSE_IT_DOESN: Bytes = letters(" because it doesn't include the Bun command line. Run bun instead");

const BECAUSE_IT_ONLY: Bytes = letters(
  " because it only runs code that was compiled into it. Rebuild it with --compile-inspector to load other code",
);

const BECAUSE_IT_WAS: Bytes = letters(
  " because it was built with --no-compile-function-source, so it only runs code that was compiled into it. Rebuild without that flag",
);

const THE_CODE_THAT: Bytes = letters(
  ": the code that prints its warnings wasn't compiled in. Rebuild with --compile-exec-argv=--unhandled-rejections=<mode>",
);

const THE_PROGRAM_NEVER: Bytes = letters(
  ": the program never uses Bun.sql, so it wasn't compiled in. Rebuild with --compile-exec-argv=--sql-preconnect",
);

export const enum RowNameKind {
  Long,
  Short,
  Positional,
}
export type RowName =
  | { readonly kind: RowNameKind.Long; readonly value: Bytes }
  | { readonly kind: RowNameKind.Short; readonly value: u8 }
  | { readonly kind: RowNameKind.Positional };

function rowNamesParam(row: RowName, names: Names): boolean {
  switch (row.kind) {
    case RowNameKind.Long: {
      const name = row.value;
      const long = names.long;
      if (long !== null && constBytesEq(long, name)) return true;
      return false;
    }
    case RowNameKind.Short: {
      const name = row.value;
      return names.long === null && names.short !== null && names.short === name;
    }
    case RowNameKind.Positional:
      return names.long === null && names.short === null;
  }
}

export function requirementsOf(
  params: Lasting<Pinned<ParamHelp>[]>,
  rows: Lasting<[RowName, RuntimeRequirement][]>,
): Lasting<RuntimeRequirement[]> {
  if (params.length !== 124) unreachable();
  const requirements = filled<RuntimeRequirement>(124, { kind: RuntimeRequirementKind.Nothing });
  let index: usize = 0;
  while (index < 124) {
    let row: usize = 0;
    while (row < rows.length && !rowNamesParam(rows[row][0], params[index].names)) row++;
    if (row === rows.length) unreachable();
    requirements[index] = rows[row][1];
    index++;
  }
  return requirements.slice();
}

export function indexOfLong(params: Lasting<Pinned<ParamHelp>[]>, name: Bytes): usize {
  let index: usize = 0;
  while (index < params.length) {
    const long = params[index].names.long;
    if (long !== null && constBytesEq(long, name)) return index;
    index++;
  }
  unreachable();
}

const enum OptionOriginKind {
  Flag,
  EnvironmentVariable,
  BunfigKey,
  KeyOfNamedFile,
}
type OptionOrigin =
  | { readonly kind: OptionOriginKind.Flag; readonly value: Bytes }
  | { readonly kind: OptionOriginKind.EnvironmentVariable; readonly value: string }
  | { readonly kind: OptionOriginKind.BunfigKey; readonly value: string }
  | { readonly kind: OptionOriginKind.KeyOfNamedFile; readonly first: string; readonly second: Bytes };

const enum Obstacle {
  FeatureRemoved,
  NoCommandLine,
  BuiltWithoutFunctionSource,
  RunsOnlyCompiledCode,
  BuiltWithoutInspector,
  BuiltWithoutSql,
  BuiltWithoutWarningsOfRejections,
}

class UnusableOption implements Value {
  constructor(
    readonly origin: OptionOrigin,
    readonly obstacle: Obstacle,
  ) {}

  /**
   * `--preload` and its kin. `--disallow-code-generation-from-strings=strict` refuses their file in an executable
   * built without `--aot` too.
   */
  loadsFileBeforeProgram(): boolean {
    const label = this.origin;
    let namesFile: boolean;
    switch (label.kind) {
      case OptionOriginKind.Flag: {
        const label2 = label.value;
        if (isText(label2, "--preload") || isText(label2, "--require") || isText(label2, "--import")) namesFile = true;
        else namesFile = false;
        break;
      }
      case OptionOriginKind.EnvironmentVariable: {
        const name = label.value;
        namesFile = name === "BUN_INSPECT_PRELOAD";
        break;
      }
      case OptionOriginKind.BunfigKey:
      case OptionOriginKind.KeyOfNamedFile:
        namesFile = false;
        break;
    }
    return namesFile && (this.obstacle === Obstacle.RunsOnlyCompiledCode || this.obstacle === Obstacle.BuiltWithoutFunctionSource);
  }

  writeMessage(out: Pinned<Buf>): void {
    "use inline";
    this.writeSentence(letters(" can't be used with this executable"), out);
  }

  writeWarning(out: Pinned<Buf>): void {
    this.writeSentence(letters(" is ignored by this executable"), out);
  }

  writeSentence(whatHappens: Bytes, out: Pinned<Buf>): void {
    const label = this.origin;
    switch (label.kind) {
      case OptionOriginKind.Flag: {
        const label2 = label.value;
        out.add(label2);
        break;
      }
      case OptionOriginKind.EnvironmentVariable: {
        const name = label.value;
        out.addText(name);
        break;
      }
      case OptionOriginKind.BunfigKey: {
        const key = label.value;
        out.push(ch('"'));
        out.addText(key);
        out.addText('" in bunfig.toml');
        break;
      }
      case OptionOriginKind.KeyOfNamedFile: {
        const { first: key, second: file } = label;
        out.push(ch('"'));
        out.addText(key);
        out.addShort(0x206e692022n, 5);
        out.add(file);
        break;
      }
    }
    const obstacle = this.obstacle;
    let reason: Bytes;
    switch (obstacle) {
      case Obstacle.FeatureRemoved:
        reason = letters(" because --trim removed the feature it needs");
        break;
      case Obstacle.NoCommandLine:
        reason = BECAUSE_IT_DOESN;
        break;
      case Obstacle.BuiltWithoutFunctionSource:
        reason = BECAUSE_IT_WAS;
        break;
      case Obstacle.RunsOnlyCompiledCode:
        reason = BECAUSE_IT_ONLY;
        break;
      case Obstacle.BuiltWithoutInspector:
        reason = letters(". Rebuild it with --compile-inspector");
        break;
      case Obstacle.BuiltWithoutWarningsOfRejections:
        reason = THE_CODE_THAT;
        break;
      default:
        reason = THE_PROGRAM_NEVER;
        break;
    }
    out.add(whatHappens);
    out.add(reason);
  }
}

export const INSPECTOR_REQUIREMENT: RuntimeRequirement = { kind: RuntimeRequirementKind.Feature, value: Feature.Inspector };

class BuildRecord implements Value {
  constructor(
    readonly omitsFunctionSource: boolean,
    readonly admitsInspector: boolean,
    readonly loadsCodeFromDisk: boolean,
  ) {}

  obstacleTo(requirement: RuntimeRequirement): Obstacle | null {
    switch (requirement.kind) {
      case RuntimeRequirementKind.RuntimeCode:
        if (this.loadsCodeFromDisk) return null;
        if (this.omitsFunctionSource) return Obstacle.BuiltWithoutFunctionSource;
        return !this.admitsInspector ? Obstacle.RunsOnlyCompiledCode : null;
      case RuntimeRequirementKind.WholeRuntime:
        if (this.omitsFunctionSource) return Obstacle.BuiltWithoutFunctionSource;
        return !this.admitsInspector ? Obstacle.RunsOnlyCompiledCode : null;
      case RuntimeRequirementKind.Feature:
        if (requirement.value === Feature.Inspector) return !this.admitsInspector ? Obstacle.BuiltWithoutInspector : null;
        // The build allowed for files that it has not seen, whoever names them.
        // What the build proved holds while nothing but the code it saw runs.
        return null;
      case RuntimeRequirementKind.Nothing:
        return null;
    }
  }
}

function obstacleOfRemoval(requirement: RuntimeRequirement): Obstacle {
  if (requirement.kind === RuntimeRequirementKind.Feature) {
    const feature = requirement.value;
    if (featureSetContains(featureAllOutsideCompiledPrograms(), feature)) return Obstacle.NoCommandLine;
  }
  return Obstacle.FeatureRemoved;
}

/** `build`: what the image of the compiled program records, `null` where no compiled program runs. */
function findObstacle(
  requirement: RuntimeRequirement,
  build: BuildRecord | null,
  isAvailable: (a: RuntimeRequirement) => boolean,
): Obstacle | null {
  const obstacle = build !== null ? build.obstacleTo(requirement) : null;
  if (obstacle !== null) return obstacle;
  const isAvailable2 = !isAvailable(requirement);
  const requirementObstacleOfRemoval = obstacleOfRemoval(requirement);
  return isAvailable2 ? requirementObstacleOfRemoval : null;
}

class WrittenOption implements Value {
  constructor(
    readonly index: usize,
    readonly value: Bytes | null,
  ) {}
}

function walkOptionWords(words: Lasting<Bytes[]>): Vec<WrittenOption> {
  // `AUTO_PARAMS` would retain the help texts in a trimmed executable.
  const params = AUTO_TABLE.converted;
  const iterator = SliceIterator.new(words);
  const stream = StreamingClap.overWords(params, iterator, NODE_SHORT_ALIASES);
  const options = pinned(new Vec<WrittenOption>());
  for (;;) {
    const arg = caught(() => stream.next(), ThrownArgError);
    if (!(!(arg instanceof ThrownArgError) && arg !== null)) break;
    const names = arg.param.names;
    if (names.long === null && names.short === null) break;
    const index = positionFrom(0, params.length, i => params[i] === arg.param);
    options.push(new WrittenOption(index!, arg.value));
  }
  return options.moved();
}

function labelOf(index: usize): Buf {
  const names = AUTO_TABLE.converted[index].names;
  const { long, short } = names;
  if (long !== null) return concat(letters("--"), long);
  if (long === null && short !== null) return Buf.of(twoBytes(ch("-"), short));
  return new Buf();
}

function bootstrapFlagName(flag: Bytes): Bytes {
  const text = stripPrefix(flag, "--") ?? flag;
  // `appendOptionsEnv` leaves a quoted value in the option's word.
  const nameEnd = positionFrom(0, text.length, i => {
    const byte = text[i];
    return byte === ch("=") || isAsciiBlank(byte);
  });
  return text.subarray(0, nameEnd ?? text.length);
}

class ExecArgvOptions implements Value {
  constructor(
    readonly requirements: Pinned<Vec<OptionRequirement>>,
    readonly codeGenerationFromStrings: CodeGenerationFromStrings,
    /** `--unhandled-rejections`, whatever its mode: each mode but the default makes the run time print a warning for some rejection. */
    readonly warnsOfRejections: boolean,
  ) {}
}

function execArgvOptionsFirstWith(self: ExecArgvOptions, requirement: RuntimeRequirement): OptionRequirement | null {
  "use tool";
  return self.requirements.all().find(item => equalsRuntimeRequirement(item.requirement, requirement)) ?? null;
}

export function execArgvOptionsAdmitsInspector(self: ExecArgvOptions): boolean {
  "use tool";
  return execArgvOptionsFirstWith(self, INSPECTOR_REQUIREMENT) !== null;
}

export function execArgvOptionsFeatures(self: ExecArgvOptions): Vec<Feature> {
  "use tool";
  const featureOf2 = (option: OptionRequirement): Feature | null => {
    const requirement = option.requirement;
    if (requirement.kind === RuntimeRequirementKind.Feature) return requirement.value;
    return null;
  };
  const all = self.requirements.all();
  const vec = pinned(new Vec<Feature>());
  for (const item of all) {
    const feature = featureOf2(item);
    if (feature === null) continue;
    vec.push(feature);
  }
  return vec.moved();
}

export function execArgvOptionsFirstThatLoadsCode(self: ExecArgvOptions): OptionRequirement | null {
  "use tool";
  const loadsCode = (option: OptionRequirement): boolean => {
    const requirement = option.requirement;
    if (requirement.kind === RuntimeRequirementKind.RuntimeCode || requirement.kind === RuntimeRequirementKind.WholeRuntime) return true;
    return false;
  };
  return self.requirements.all().find(item => loadsCode(item)) ?? null;
}

function addRequirement(requirements: Pinned<Vec<OptionRequirement>>, requirement: RuntimeRequirement, label: Pinned<Buf>): void {
  "use inline";
  const option = new OptionRequirement(requirement, label.bytes());
  if (!requirements.all().some(other => other.equals(option))) requirements.push(option);
}

function codeGenerationLevel(option: WrittenOption): CodeGenerationFromStrings | null {
  "use inline";
  if (option.index !== CODE_GENERATION_PARAM) return null;
  return codeGenerationFromStringsFromFlagValue(option.value ?? NOTHING);
}

function installsPackages(value: Bytes): boolean {
  const installs = (cache: GlobalCache): boolean => usesPackageManager(cache);
  if (value.length === 0) return true;
  const globalCache = mapGet(true, value);
  return globalCache !== null && installs(globalCache);
}

function requirementOf(option: WrittenOption): RuntimeRequirement {
  "use inline";
  if (option.index === INSTALL_PARAM && !installsPackages(option.value ?? NOTHING)) return { kind: RuntimeRequirementKind.Nothing };
  return AUTO_REQUIREMENTS_AT_HAND[option.index];
}

function readOptionWords(words: Lasting<Bytes[]>): ExecArgvOptions {
  const requirements = pinned(new Vec<OptionRequirement>());
  // The runtime looks for these in every word, a value or what follows a positional included.
  const needsLibrary = (word: Bytes): boolean => {
    return isBootstrapFlag(word) && !isStackTraceLimitFlag(word) && !isText(bootstrapFlagName(word), "trace-env-native-stack");
  };
  for (const flag of words) {
    if (!needsLibrary(flag)) continue;
    const label = pinned(concat(letters("--"), bootstrapFlagName(flag)));
    addRequirement(requirements, { kind: RuntimeRequirementKind.WholeRuntime }, label);
  }
  const options = pinned(walkOptionWords(words));
  for (const option of options.all()) {
    const requirement = requirementOf(option);
    if (requirement.kind !== RuntimeRequirementKind.Nothing) addRequirement(requirements, requirement, labelOf(option.index));
    const index = option.index;
    if (index === HOT_RELOAD_PARAMS[0] || index === HOT_RELOAD_PARAMS[1]) {
      const reloading: RuntimeRequirement = { kind: RuntimeRequirementKind.Feature, value: Feature.HotReload };
      addRequirement(requirements, reloading, labelOf(option.index));
    }
  }
  const writtenOptions = options.all();
  let best: CodeGenerationFromStrings | null = null;
  let top: CodeGenerationFromStrings | null = null;
  for (const writtenOption of writtenOptions) {
    const codeGenerationFromStrings2 = codeGenerationLevel(writtenOption);
    if (codeGenerationFromStrings2 === null) continue;
    if (top === null || codeGenerationFromStringsCmp(codeGenerationFromStrings2, top) >= 0) {
      best = codeGenerationFromStrings2;
      top = codeGenerationFromStrings2;
    }
  }
  return new ExecArgvOptions(
    requirements,
    best ?? CodeGenerationFromStrings.Allowed,
    options.all().some(x => x.index === UNHANDLED_REJECTIONS_PARAM),
  );
}

function isOnlyForDiagnosis(requirement: RuntimeRequirement): boolean {
  return requirement.kind === RuntimeRequirementKind.WholeRuntime;
}

function findUnusableOption(words: Lasting<Bytes[]>, obstacleTo: (a: RuntimeRequirement) => Obstacle | null): UnusableOption | null {
  const all = readOptionWords(words).requirements.all();
  const optionWords = readOptionWords(words).requirements.all();
  let found: UnusableOption | null = null;
  for (const optionWord of optionWords) {
    if (isOnlyForDiagnosis(optionWord.requirement) !== false) continue;
    const f = (option: OptionRequirement): UnusableOption | null => {
      const obstacle = obstacleTo(option.requirement);
      if (obstacle === null) return null;
      return new UnusableOption({ kind: OptionOriginKind.Flag, value: option.label }, obstacle);
    };
    const unusableOption = f(optionWord);
    if (unusableOption === null) continue;
    found = unusableOption;
    break;
  }
  return found;
}

function findIgnoredOptions(words: Lasting<Bytes[]>, obstacleTo: (a: RuntimeRequirement) => Obstacle | null): Vec<UnusableOption> {
  const all = readOptionWords(words).requirements.all();
  const vec = pinned(new Vec<UnusableOption>());
  for (const item of all) {
    if (isOnlyForDiagnosis(item.requirement) !== true) continue;
    const f = (option: OptionRequirement): UnusableOption | null => {
      const obstacle = obstacleTo(option.requirement);
      if (obstacle === null) return null;
      return new UnusableOption({ kind: OptionOriginKind.Flag, value: option.label }, obstacle);
    };
    const unusableOption = f(item);
    if (unusableOption === null) continue;
    vec.push(unusableOption);
  }
  return vec.moved();
}

function usesPackageManager(cache: GlobalCache): boolean {
  "use inline";
  return !(cache === GlobalCache.auto || cache === GlobalCache.disable);
}

function findUnusableBunfigSetting(ctx: ContextData, obstacleTo: (a: RuntimeRequirement) => Obstacle | null): UnusableOption | null {
  const servePlugins = ctx.args.servePlugins;
  const settings: [[string, RuntimeRequirement, boolean], [string, RuntimeRequirement, boolean], [string, RuntimeRequirement, boolean]] = [
    ["preload", { kind: RuntimeRequirementKind.RuntimeCode }, ctx.preloads.length !== 0],
    ["serve.static.plugins", { kind: RuntimeRequirementKind.RuntimeCode }, servePlugins !== null && servePlugins.length !== 0],
    ["install.auto", { kind: RuntimeRequirementKind.Feature, value: Feature.Install }, usesPackageManager(ctx.debug.globalCache)],
  ];
  const all: Lasting<[string, RuntimeRequirement, boolean][]> = [settings[0], settings[1], settings[2]];
  let left = vecOf(all).all();
  let found: UnusableOption | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const isSet = item[2];
    if (!isSet) continue;
    const f = ([key, requirement]: [string, RuntimeRequirement, boolean]): UnusableOption | null => {
      const obstacle = obstacleTo(requirement);
      if (obstacle === null) return null;
      // `ignoreCodeOfBunfig` has dealt with it.
      return obstacle !== Obstacle.RunsOnlyCompiledCode
        ? new UnusableOption({ kind: OptionOriginKind.BunfigKey, value: key }, obstacle)
        : null;
    };
    const unusableOption = f(item);
    if (unusableOption !== null) {
      found = unusableOption;
      break;
    }
  }
  return found;
}

class OptionWord implements Value {
  constructor(readonly value: Pinned<Buf>) {}

  static fromSlice(bytes: Bytes): OptionWord {
    return new OptionWord(Buf.of(bytes));
  }

  static fromBuf(bytes: Pinned<Buf>): OptionWord {
    return new OptionWord(bytes);
  }
}

function splitOptionWords(options: Bytes): Vec<Pinned<Buf>> {
  const words = pinned(vecOf([new OptionWord(new Buf())]));
  // `appendOptionsEnv` inserts from index 1.
  appendOptionsEnv(options, words, OptionWord);
  const all = words.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(Math.max(all.length - 1, 0));
  for (let i = 1; i < all.length; i++) vec.push(all[i].value);
  return vec.moved();
}

export function readExecArgv(execArgv: Bytes): ExecArgvOptions {
  const words = pinned(splitOptionWords(execArgv));
  const all = words.all();
  const words2 = pinned(new Vec<Bytes>());
  words2.reserve(all.length);
  for (const item of all) words2.push(item.bytes());
  return readOptionWords(words2.all());
}

function exitFor(option: UnusableOption): never {
  // Whoever set the flag expects its error, as the engine words it and as an uncaught error is printed.
  if (option.loadsFileBeforeProgram() && codeGenerationFromStringsByFlags() === CodeGenerationFromStrings.Strict) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}EvalError${c.r}${c.d}:${c.r} ${c.b}Code generation from strings disallowed for this context${c.r}\n`,
    );
    const p = unhandled_error_bun_version_string;
    printTintedTo(Destination.Stderr, c => `${c.r}\n${c.d}${p}${c.r}\n`);
    exit(1);
  }
  const message = pinned(new Buf());
  option.writeMessage(message);
  errGeneric("{}", [asUtf8(message.bytes())]);
  exit(1);
}

function exitIfUnusable(option: UnusableOption | null): void {
  "use inline";
  if (option !== null) exitFor(option);
}

function compiledProgram(): Pinned<CompiledProgram> | null {
  "use inline";
  const ref = StandaloneModuleGraph.getRef();
  if (ref === null) return null;
  return ref.standaloneModuleGraphCompiledProgram();
}

function buildOfThisExecutable(): BuildRecord | null {
  const program = compiledProgram();
  if (program === null) return null;
  const admitted = admittedCodeOf(program);
  if (admitted === null) return null;
  // The flag of the image says what its proofs allow for, and an image that admits the inspector has it too. Who may name a file is for `--aot-allow-code-from-disk` to say.
  return new BuildRecord(
    compiledProgramOmitsFunctionSource(program),
    admittedCodeContains(admitted, ADMITTED_CODE_INSPECTOR),
    program.allowsCodeFromDisk && loadsCodeOutsideImage(program),
  );
}

function obstacleInThisExecutable(requirement: RuntimeRequirement): Obstacle | null {
  return findObstacle(requirement, buildOfThisExecutable(), runtimeRequirementIsAvailable);
}

export function refuseCodeWithoutInterpreter(): void {
  "use inline";
  if (isRemoved(Feature.Interpreter)) disallowCodeGenerationForRemovedInterpreter();
}

/** Each mode of `--unhandled-rejections` makes the run time print warnings with Bun's own JavaScript. A build compiles that for the option alone, so the option has to be written into the executable, in whichever mode. What else the program does makes no difference. */
function findUnhandledRejectionsWithoutWarnings(words: Lasting<Bytes[]>): UnusableOption | null {
  const graph = StandaloneModuleGraph.getRef();
  if (graph === null) return null;
  const isRefused =
    graph.standaloneModuleGraphCompiledProgram() !== null &&
    readOptionWords(words).warnsOfRejections &&
    !readExecArgv(graph.compileExecArgv).warnsOfRejections;
  return isRefused
    ? new UnusableOption(
        { kind: OptionOriginKind.Flag, value: letters("--unhandled-rejections") },
        Obstacle.BuiltWithoutWarningsOfRejections,
      )
    : null;
}

/** Before `initialize`, which fixes the engine's options. */
export function refuseCodeTheCompilerDidNotSee(): void {
  "use inline";
}

export function mayRefuseOptions(): boolean {
  "use inline";
  return compiledProgram() !== null;
}

export function rejectUnusableArguments(): void {
  "use cold";
  const iterator = argvIter(argv());
  const words = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= 1)) continue;
    words.push(next);
  }
  // The parser raises the level behind this. What is refused here is refused in the words of the level.
  if (words.all().some(other => isText(other, "--disallow-code-generation-from-strings=strict")))
    disallowCodeGenerationFromStrings(CodeGenerationFromStrings.Strict);
  exitIfUnusable(findUnusableOption(words.all(), obstacleInThisExecutable));
  exitIfUnusable(findUnhandledRejectionsWithoutWarnings(words.all()));
  warnOfIgnoredOptions(words.all());
}

/** `words`: the options of the process, or the `execArgv` of a Worker. */
function warnOfIgnoredOptions(words: Lasting<Bytes[]>): void {
  "use cold";
  for (const option of findIgnoredOptions(words, obstacleInThisExecutable).all()) {
    const message = pinned(new Buf());
    option.writeWarning(message);
    const p = message.bytes();
    printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(p)}\n`);
    flush();
  }
}

export function rejectUnusableBunfigSettings(ctx: ContextData, namedFile: Bytes | null): void {
  "use cold";
  // The file may be there for `bun`. Nobody chose to leave the package manager out of this executable, so it resolves as with "disable".
  if (isRemoved(Feature.Install)) ctx.debug.globalCache = GlobalCache.disable;
  const obstacleToCode = obstacleInThisExecutable({ kind: RuntimeRequirementKind.RuntimeCode });
  // Somebody has named this file for this process, and hears that a part of it is lost.
  if (namedFile !== null && ctx.preloads.length !== 0 && obstacleToCode === Obstacle.RunsOnlyCompiledCode) {
    const message = pinned(new Buf());
    new UnusableOption(
      { kind: OptionOriginKind.KeyOfNamedFile, first: "preload", second: kept(namedFile) },
      Obstacle.RunsOnlyCompiledCode,
    ).writeWarning(message);
    const p = message.bytes();
    printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(p)}\n`);
    flush();
  }
  ignoreCodeOfBunfig(ctx, obstacleToCode);
  exitIfUnusable(findUnusableBunfigSetting(ctx, obstacleInThisExecutable));
}

function ignoreCodeOfBunfig(ctx: ContextData, obstacleToCode: Obstacle | null): void {
  "use inline";
  if (obstacleToCode === Obstacle.RunsOnlyCompiledCode) {
    ctx.preloads.length = 0;
    ctx.args.servePlugins = null;
  }
}

export function rejectUnusableInspectPreload(): void {
  "use cold";
  const obstacle = obstacleInThisExecutable({ kind: RuntimeRequirementKind.RuntimeCode });
  exitIfUnusable(
    obstacle !== null ? new UnusableOption({ kind: OptionOriginKind.EnvironmentVariable, value: "BUN_INSPECT_PRELOAD" }, obstacle) : null,
  );
}
