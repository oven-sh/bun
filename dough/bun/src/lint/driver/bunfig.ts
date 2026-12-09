"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, upper } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { numberFract } from "../../../rust/formatting.ts";
import { i64OfFloat } from "../../../rust/integers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { EArray, EObject } from "../../ast/e.ts";
import { DataKind, type Expr, dataTagName } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import type { Loc } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { constBytesEq } from "../../bun-core/index.ts";
import { editDistance_U8CopiedIterU8, split } from "../../bun-core/string/immutable.ts";
import { type ParamHelp, Values } from "../../clap/index.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { boolCmp } from "../../common/answers.ts";
import { ThrownInvalidOption, ThrownUsageError, ThrownVecU8 } from "../../common/records.ts";
import { Settings } from "../../format/js/sort-imports/settings.ts";
import { FormatOptions } from "../../format/options.ts";
import { Severity } from "../context.ts";
import { error_Unit } from "./args.ts";
import {
  INVALID_FIX_TYPE,
  Options as DriverCliOptions,
  Override as DriverCliOverride,
  PARAMS as DRIVER_CLI_PARAMS,
  Wildcard,
} from "./cli.ts";
import { CATEGORIES, isCategory } from "./configs.ts";
import { Options as DriverFmtCliOptions, Override as DriverFmtCliOverride, PARAMS as FMT_CLI_PARAMS, optionOf } from "./fmt/cli.ts";
import { formatByName, formatUnknownFormatError } from "./format/index.ts";
import { invalidSeverity } from "./native.ts";
import { fromParsed } from "../json.ts";
import { globError } from "../linter/config/shape.ts";
import { writeJson } from "../linter/message.ts";
import { severityOf as linterResolvedSeverityOf } from "../linter/resolved.ts";
import { type Step, StepKind } from "../linter/schema/validate.ts";
import { numberToString } from "../utils/text.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { type Json, JsonKind, jsonAsStr, jsonClone, jsonIntoString } from "../../sema/json.ts";

/** Each of a command's flags is in one of the four lists, by its long name. */
class Table implements Value {
  constructor(
    readonly section: string,
    public params: Lasting<Pinned<ParamHelp>[]>,
    /** The flags that describe the project. The key is the name in camelCase. */
    readonly flags: Lasting<Bytes[]>,
    /** Same, but the key has a different name or is parsed by hand. */
    readonly renamed: Lasting<[Bytes, Bytes][]>,
    /** Keys that have no flag. */
    readonly withoutFlag: Lasting<Bytes[]>,
    /**
     * The flags that say what a single run does. A config file that silently rewrites code, or makes the command print
     * something other than the report, is a trap, so the key is rejected with a message that mentions the flag.
     */
    readonly actions: Lasting<Bytes[]>,
  ) {}

  /** The flag with the long name `name`, which must exist. */
  param(this: Pinned<Table>, name: Bytes): Pinned<ParamHelp> {
    let at: usize = 0;
    while (at < this.params.length) {
      const long = this.params[at].names.long;
      if (long !== null && constBytesEq(long, name)) return this.params[at];
      at++;
    }
    unreachable();
  }

  /** The flag that `key` sets the default for. */
  paramOf(this: Pinned<Table>, key: Bytes, at: Loc): Pinned<ParamHelp> {
    const result = this.renamed.find(item => isSame(item[0], key)) ?? null;
    const renamed = result !== null ? result[1] : null;
    let flag: Bytes | null;
    if (renamed !== null) {
      flag = renamed;
    } else {
      const bytes =
        this.flags.find(item => {
          const buffer = pinned(keyOf(item));
          return isSame(buffer.bytes(), key);
        }) ?? null;
      flag = bytes;
    }
    if (flag !== null) {
      const flag2 = flag;
      const param = this.params.find(item => item.names.long !== null && isSame(item.names.long, flag2)) ?? null;
      if (param !== null) return param;
    }
    const bytes =
      this.actions.find(item => {
        const buffer = pinned(keyOf(stripPrefix(item, "no-") ?? item));
        return isSame(buffer.bytes(), key);
      }) ?? null;
    if (bytes !== null)
      return reject<Pinned<ParamHelp>>(at, [
        letters('"'),
        key,
        letters('" cannot be set in bunfig.toml\n  Use --'),
        bytes,
        letters(" on the command line"),
      ]);
    const section = bytesNear(this.section);
    const bytes2 =
      this.renamed.find(item => {
        const buffer = pinned(keyOf(item[1]));
        return isSame(buffer.bytes(), key);
      }) ?? null;
    if (bytes2 !== null) {
      const meant = bytes2[0];
      return reject<Pinned<ParamHelp>>(at, [notAKey(key, section, meant).bytes()]);
    }
    const renamed2 = this.renamed;
    const withoutFlag = this.withoutFlag;
    const flags = this.flags;
    let best: [usize, Pinned<Buf>] | null = null;
    let top: usize | null = null;
    for (const item of renamed2) {
      const it = pinned(Buf.of(item[0]));
      const distance = editDistance_U8CopiedIterU8(key, it.bytes());
      if (top === null || orderOf(distance, top) < 0) {
        best = [distance, it];
        top = distance;
      }
    }
    for (const item of withoutFlag) {
      const it = pinned(Buf.of(item));
      const distance = editDistance_U8CopiedIterU8(key, it.bytes());
      if (top === null || orderOf(distance, top) < 0) {
        best = [distance, it];
        top = distance;
      }
    }
    for (const flag of flags) {
      const it = pinned(keyOf(flag));
      const distance = editDistance_U8CopiedIterU8(key, it.bytes());
      if (top === null || orderOf(distance, top) < 0) {
        best = [distance, it];
        top = distance;
      }
    }
    const closest = best !== null && best[0] <= Math.trunc(Math.max(key.length, 3) / 3) ? best : null;
    const closest2 = closest !== null ? closest[1].bytes() : null;
    return reject<Pinned<ParamHelp>>(at, [notAKey(key, section, closest2).bytes()]);
  }

  /** Applies `key = value` as if it were the flag. */
  set(this: Pinned<Table>, key: Key, value: Expr, set: (a: Bytes, b: Bytes | null, c: boolean) => void): void {
    "use inline";
    applyValue(this.paramOf(key.name.bytes(), key.at), value, set);
  }
}

const FORMAT_TABLE: Lasting<Bytes[]> = [
  letters("disable-nested-config"),
  letters("editorconfig"),
  letters("config-precedence"),
  letters("ignore-path"),
  letters("with-node-modules"),
  letters("error-on-unmatched-pattern"),
  letters("ignore-unknown"),
  letters("log-level"),
  letters("threads"),
  letters("allow-unsupported"),
  letters("flavor"),
  letters("print-width"),
  letters("tab-width"),
  letters("use-tabs"),
  letters("semi"),
  letters("single-quote"),
  letters("jsx-single-quote"),
  letters("quote-props"),
  letters("trailing-comma"),
  letters("bracket-spacing"),
  letters("bracket-same-line"),
  letters("arrow-parens"),
  letters("object-wrap"),
  letters("single-attribute-per-line"),
  letters("html-whitespace-sensitivity"),
  letters("vue-indent-script-and-style"),
  letters("prose-wrap"),
  letters("embedded-language-formatting"),
  letters("end-of-line"),
  letters("require-pragma"),
  letters("check-ignore-pragma"),
  letters("insert-pragma"),
  letters("experimental-ternaries"),
  letters("experimental-operator-position"),
  letters("sort-imports"),
  letters("sort-tailwindcss"),
  letters("sort-package-json"),
  letters("jsdoc"),
  letters("svelte"),
  letters("insert-final-newline"),
];

const FORMAT_CHECK_ETC: Lasting<Bytes[]> = [
  letters("check"),
  letters("list-different"),
  letters("write"),
  letters("stdin-filepath"),
  letters("staged"),
  letters("changed"),
  letters("find-config-path"),
  letters("range-start"),
  letters("range-end"),
  letters("cursor-offset"),
  letters("init"),
  letters("doctor"),
  letters("format"),
  letters("migrate"),
  letters("list-files"),
  letters("debug-check"),
  letters("timing"),
  letters("color"),
  letters("cwd"),
  letters("version"),
  letters("help"),
  letters("all"),
  letters("help-all"),
  letters("no-script"),
];

const BUNFIG_FORMAT_KEPT: Pinned<Table> = FORMAT();

const LINT_TABLE: Lasting<Bytes[]> = [
  letters("config"),
  letters("config-lookup"),
  letters("flavor"),
  letters("ext"),
  letters("ignore-path"),
  letters("ignore"),
  letters("warn-ignored"),
  letters("quiet"),
  letters("silent"),
  letters("max-warnings"),
  letters("deny-warnings"),
  letters("format"),
  letters("all"),
  letters("inline-config"),
  letters("report-unused-inline-configs"),
  letters("suppressions-location"),
  letters("pass-on-unpruned-suppressions"),
  letters("error-on-unmatched-pattern"),
  letters("pass-on-no-patterns"),
  letters("exit-on-fatal-error"),
  letters("allow-unsupported"),
  letters("type-aware"),
  letters("infer-globals"),
  letters("tsconfig"),
  letters("project"),
  letters("type-check"),
  letters("disable-nested-config"),
  letters("fix-type"),
  letters("threads"),
];

const NATIVE_PLUGIN_RULES: Bytes = bytesOf("native-plugin-rules");
const UNUSED_SEVERITY: Bytes = bytesOf("report-unused-disable-directives-severity");
const LINT_SETTINGS_ETC: Lasting<Bytes[]> = [letters("settings"), letters("overrides")];

const LINT_FIX_ETC: Lasting<Bytes[]> = [
  letters("fix"),
  letters("fix-dry-run"),
  letters("fix-suggestions"),
  letters("fix-dangerously"),
  letters("init"),
  letters("stdin"),
  letters("stdin-filename"),
  letters("staged"),
  letters("changed"),
  letters("print-config"),
  letters("doctor"),
  letters("rules"),
  letters("explain"),
  letters("list-files"),
  letters("env-info"),
  letters("stats"),
  letters("inspect-config"),
  letters("suppress-all"),
  letters("suppress-rule"),
  letters("prune-suppressions"),
  letters("output-file"),
  letters("color"),
  letters("timing"),
  letters("debug"),
  letters("cwd"),
  letters("version"),
  letters("help"),
  letters("help-all"),
  letters("no-script"),
];

const BUNFIG_LINT_KEPT: Pinned<Table> = LINT();
const USE_NONE_OR: Bytes = letters('\n  Use "none", or all four parts in the order you want: "options-scripts-markup-styles"');
const A_PLUGIN_NEEDS: Bytes = letters("A plugin needs a specifier\n  A path, or the name of a package");

/** An error in a section, and its location in the file. */
class BunfigError implements Value {
  constructor(
    readonly at: Loc,
    readonly message: Inline<Pinned<Buf>>,
  ) {}
}

function reject<U>(at: Loc, parts: Lasting<Bytes[]>): U {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  throw new ThrownBunfigError(new BunfigError(at, all.moved()));
}

function reject_Unit(at: Loc, parts: Lasting<Bytes[]>): void {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  throw new ThrownBunfigError(new BunfigError(at, all.moved()));
}

function reject_VecU8(at: Loc, parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  throw new ThrownBunfigError(new BunfigError(at, all.moved()));
}

function expected<U>(what: string, value: Expr): U {
  const received = bytesNear(dataTagName(value.data));
  return reject<U>(value.loc, [letters("expected "), bytesNear(what), letters(" but received "), received]);
}

function expected_Unit(what: string, value: Expr): void {
  const received = bytesNear(dataTagName(value.data));
  reject_Unit(value.loc, [letters("expected "), bytesNear(what), letters(" but received "), received]);
}

function expected_VecU8(what: string, value: Expr): Buf {
  const received = bytesNear(dataTagName(value.data));
  return reject_VecU8(value.loc, [letters("expected "), bytesNear(what), letters(" but received "), received]);
}

/** `max-warnings` as a key: `maxWarnings`. */
function keyOf(flag: Bytes): Buf {
  const key = pinned(new Buf(flag.length));
  const iterator = split(flag, letters("-"));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const start = key.length;
    key.add(part);
    if (start < key.length && start > 0) key.room[start] = upper(key.room[start]);
  }
  return key.moved();
}

/** Error message for `key`, which isn't a key of the `section` table. `meant` is the key to suggest, if any. */
function notAKey(key: Bytes, section: Bytes, meant: Bytes | null): Buf {
  "use inline";
  const message = pinned(concat(letters('Unknown key "'), key, letters('" in ['), section, letters("]")));
  if (meant !== null) message.add(concat(letters('\n  Did you mean "'), meant, letters('"?')).bytes());
  return message.moved();
}

function bunfigAt(value: Expr): (a: Pinned<Buf>) => Pinned<BunfigError> {
  "use inline";
  const at = value.loc;
  return (given: Pinned<Buf>): Pinned<BunfigError> => new BunfigError(at, given.moved());
}

/** Applies `value` as the value of the flag `param`. */
function applyValue(param: Pinned<ParamHelp>, value: Expr, set: (a: Bytes, b: Bytes | null, c: boolean) => void): void {
  const name = param.names.long ?? NOTHING;
  const takesValue = param.takesValue;
  const data = value.data;
  if (takesValue === Values.None && data.kind === DataKind.EBoolean) {
    const it = data.value;
    try {
      set(name, null, it);
    } catch (e) {
      if (!(e instanceof ThrownUsageError)) throw e;
      throw new ThrownBunfigError(bunfigAt(value)(e.error));
    }
    return;
  }
  if (takesValue === Values.None) {
    expected_Unit("boolean", value);
    return;
  }
  if (takesValue === Values.Many && data.kind === DataKind.EArray) {
    for (const item of storeRefAsPtr<EArray>(data.value)!.slice()) {
      try {
        set(name, bunfigTextOf(param, item, "string").bytes(), true);
      } catch (e) {
        if (!(e instanceof ThrownUsageError)) throw e;
        throw new ThrownBunfigError(bunfigAt(item)(e.error));
      }
    }
    return;
  }
  if (takesValue === Values.Many) {
    try {
      set(name, bunfigTextOf(param, value, "array").bytes(), true);
    } catch (e) {
      if (!(e instanceof ThrownUsageError)) throw e;
      throw new ThrownBunfigError(bunfigAt(value)(e.error));
    }
    return;
  }
  try {
    set(name, bunfigTextOf(param, value, "string").bytes(), true);
  } catch (e) {
    if (!(e instanceof ThrownUsageError)) throw e;
    throw new ThrownBunfigError(bunfigAt(value)(e.error));
  }
}

/**
 * The text you'd write after the flag `param` to pass `value`. A flag takes a number if the help shows its value as
 * `<n>`. `what` is the expected type to mention in the error when the flag takes a string.
 */
function bunfigTextOf(param: Pinned<ParamHelp>, value: Expr, what: string): Buf {
  const x = new Ref<Json | null>(fromParsed(value)).value;
  const paramX = param.id.value;
  if (x !== null && x.kind === JsonKind.Number && paramX.length === 1 && paramX[0] === ch("n")) {
    const number = x.value;
    return numberToString(number);
  }
  if (paramX.length === 1 && paramX[0] === ch("n")) return expected_VecU8("number", value);
  if (x !== null && x.kind === JsonKind.String) {
    const text = x.value;
    return text.taken().moved();
  }
  return expected_VecU8(what, value);
}

class Key implements Value {
  constructor(
    readonly name: Pinned<Buf>,
    readonly at: Loc,
  ) {}
}

/** The keys of the table `section`, with their values. */
function entries(section: Expr): Vec<[Key, Expr]> {
  const data = section.data;
  if (data.kind !== DataKind.EObject) return expected<Vec<[Key, Expr]>>("object", section);
  const table = data.value;
  const all = storeRefAsPtr<EObject>(table)!.properties.all();
  const vec = pinned(new Vec<[Key, Expr]>());
  for (const item of all) {
    const f = (it: Pinned<Property>): [Key, Expr] | null => {
      const key = it.key;
      if (key === null) return null;
      const value = it.value;
      if (value === null) return null;
      const json = fromParsed(key);
      if (json === null) return null;
      const name = jsonIntoString(json);
      if (name === null) return null;
      return [new Key(name, key.loc), value];
    };
    const key = f(item);
    if (key === null) continue;
    vec.push(key);
  }
  return vec.moved();
}

function FORMAT(): Pinned<Table> {
  return new Table(
    /* section */ "fmt",
    FMT_CLI_PARAMS,
    /* flags */ FORMAT_TABLE,
    /* renamed */ [
      [letters("config"), letters("config")],
      [letters("ignorePatterns"), letters("ignore-pattern")],
    ],
    /* withoutFlag */ [letters("overrides")],
    /* actions */ FORMAT_CHECK_ETC,
  );
}

/** Value type of an option in a `Feature` table. */
const enum ValueType {
  Boolean,
  String,
  Strings,
  /** An array with mixed items. The code that consumes it validates the items. */
  Array,
}

function valueTypeCheck(self: ValueType, value: Expr): void {
  const data = value.data;
  if (
    (self === ValueType.Boolean && data.kind === DataKind.EBoolean) ||
    (self === ValueType.String && data.kind === DataKind.EString) ||
    (self === ValueType.Array && data.kind === DataKind.EArray)
  )
    return;
  if (self === ValueType.Strings && data.kind === DataKind.EArray) {
    const result =
      storeRefAsPtr<EArray>(data.value)!
        .slice()
        .find(item => !item.isString()) ?? null;
    if (result !== null) expected_Unit("string", result);
    return;
  }
  if (self === ValueType.Boolean) {
    expected_Unit("boolean", value);
    return;
  }
  if (self === ValueType.String) {
    expected_Unit("string", value);
    return;
  }
  expected_Unit("array", value);
}

/** How a feature's table is stored in `Options.format`. */
const enum AsKind {
  /** As one JSON value. The function validates it. */
  Json,
  /** As one entry per option. */
  Parts,
}
type As = { readonly kind: AsKind.Json; readonly value: (a: Bytes) => void } | { readonly kind: AsKind.Parts };

function checkSortImports(json: Bytes): void {
  "use inline";
  const sort = pinned(Settings.default());
  sort.set(letters("sortImports"), json);
  sort.compile();
}

/** A `[fmt]` key that takes `true`, `false`, or a table of options. */
class Feature implements Value {
  constructor(
    readonly flag: Bytes,
    /** Its name in `Options.format`. */
    readonly name: Bytes,
    readonly table: As,
    /** Each option is stored as `<name>.<key>`. */
    readonly options: Lasting<[Bytes, ValueType][]>,
  ) {}

  /** Strips the `<name>.` prefix from an entry of `Feature.options`. */
  keyOf(name: Bytes): Bytes {
    "use inline";
    const from = this.name.length + 1;
    return from <= name.length ? cut(name, from) : NOTHING;
  }

  /** Applies the `value` that `[fmt]` has for this feature. */
  set(value: Expr, options: Pinned<DriverFmtCliOptions>): void {
    const data = value.data;
    if (data.kind === DataKind.EBoolean) {
      const it = data.value;
      try {
        options.set(this.flag, null, it);
      } catch (e) {
        if (!(e instanceof ThrownUsageError)) throw e;
        throw new ThrownBunfigError(bunfigAt(value)(e.error));
      }
      return;
    }
    if (data.kind !== DataKind.EObject) {
      expected_Unit("boolean or object", value);
      return;
    }
    const table: Pinned<Vec<[Key, Expr]>> = entries(value);
    const parts = pinned(new Vec<[Bytes, Pinned<Buf>]>());
    const all: Lasting<[Key, Expr][]> = table.all();
    for (const [key, value] of all) {
      const result = this.options.find(item => isSame(this.keyOf(item[0]), key.name.bytes())) ?? null;
      if (result === null) {
        const options = this.options;
        const at = key.at;
        const concat2 = pinned(concat(letters("fmt."), this.name));
        let best: [usize, Pinned<Buf>] | null = null;
        let top: usize | null = null;
        for (const option of options) {
          const it = pinned(Buf.of(this.keyOf(option[0])));
          const distance = editDistance_U8CopiedIterU8(key.name.bytes(), it.bytes());
          if (top === null || orderOf(distance, top) < 0) {
            best = [distance, it];
            top = distance;
          }
        }
        const closest = best !== null && best[0] <= Math.trunc(Math.max(key.name.length, 3) / 3) ? best : null;
        const closest2 = closest !== null ? closest[1].bytes() : null;
        reject_Unit(at, [notAKey(key.name.bytes(), concat2.bytes(), closest2).bytes()]);
        return;
      }
      const [name, valueType] = result;
      valueTypeCheck(valueType, value);
      if (this.table.kind === AsKind.Json) continue;
      const json = jsonOf(value);
      let text: Pinned<Buf>;
      if (json.kind === JsonKind.String) {
        const jsonText = json.value;
        text = pinned(jsonText.taken());
      } else {
        const text2 = pinned(new Buf());
        writeJson(text2, json);
        text = text2;
      }
      if (FormatOptions.default().set(name, text.bytes()) instanceof ThrownInvalidOption) {
        const hint = isText(name, "svelte.sortOrder") ? USE_NONE_OR : NOTHING;
        reject_Unit(value.loc, [letters("Invalid "), name, letters(" value: "), text.bytes(), letters("."), hint]);
        return;
      }
      parts.push([name, text]);
    }
    const whole = pinned(new Buf());
    const table2 = this.table;
    if (table2.kind === AsKind.Json) {
      const check_ = table2.value;
      writeJson(whole, jsonOf(value));
      const at = value.loc;
      try {
        check_(whole.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownBunfigError(new BunfigError(at, e.error.moved()));
      }
    } else {
      whole.addShort(0x65757274n, 4);
    }
    options.format.push([this.name, whole]);
    options.format.add(parts.all());
  }
}

const FEATURES: [Feature, Feature, Feature, Feature, Feature] = [
  new Feature(
    /* flag */ letters("sort-imports"),
    /* name */ letters("sortImports"),
    /* table */ { kind: AsKind.Json, value: checkSortImports },
    /* options */ [
      [letters("sortImports.groups"), ValueType.Array],
      [letters("sortImports.customGroups"), ValueType.Array],
      [letters("sortImports.internalPattern"), ValueType.Strings],
      [letters("sortImports.newlinesBetween"), ValueType.Boolean],
      [letters("sortImports.order"), ValueType.String],
      [letters("sortImports.ignoreCase"), ValueType.Boolean],
      [letters("sortImports.sortSideEffects"), ValueType.Boolean],
      [letters("sortImports.partitionByComment"), ValueType.Boolean],
      [letters("sortImports.partitionByNewline"), ValueType.Boolean],
    ],
  ),
  new Feature(
    /* flag */ letters("sort-tailwindcss"),
    /* name */ letters("sortTailwindcss"),
    /* table */ { kind: AsKind.Json, value: (given: Bytes): void => {} },
    /* options */ [
      [letters("sortTailwindcss.stylesheet"), ValueType.String],
      [letters("sortTailwindcss.config"), ValueType.String],
      [letters("sortTailwindcss.functions"), ValueType.Strings],
      [letters("sortTailwindcss.attributes"), ValueType.Strings],
      [letters("sortTailwindcss.preserveWhitespace"), ValueType.Boolean],
      [letters("sortTailwindcss.preserveDuplicates"), ValueType.Boolean],
    ],
  ),
  new Feature(
    /* flag */ letters("sort-package-json"),
    /* name */ letters("sortPackageJson"),
    /* table */ { kind: AsKind.Parts },
    /* options */ [[letters("sortPackageJson.sortScripts"), ValueType.Boolean]],
  ),
  new Feature(
    /* flag */ letters("jsdoc"),
    /* name */ letters("jsdoc"),
    /* table */ { kind: AsKind.Parts },
    /* options */ [
      [letters("jsdoc.capitalizeDescriptions"), ValueType.Boolean],
      [letters("jsdoc.commentLineStrategy"), ValueType.String],
      [letters("jsdoc.separateTagGroups"), ValueType.Boolean],
      [letters("jsdoc.separateReturnsFromParam"), ValueType.Boolean],
      [letters("jsdoc.bracketSpacing"), ValueType.Boolean],
      [letters("jsdoc.descriptionWithDot"), ValueType.Boolean],
      [letters("jsdoc.addDefaultToDescription"), ValueType.Boolean],
      [letters("jsdoc.preferCodeFences"), ValueType.Boolean],
      [letters("jsdoc.lineWrappingStyle"), ValueType.String],
      [letters("jsdoc.descriptionTag"), ValueType.Boolean],
      [letters("jsdoc.keepUnparsableExampleIndent"), ValueType.Boolean],
    ],
  ),
  new Feature(
    /* flag */ letters("svelte"),
    /* name */ letters("svelte"),
    /* table */ { kind: AsKind.Parts },
    /* options */ [
      [letters("svelte.sortOrder"), ValueType.String],
      [letters("svelte.allowShorthand"), ValueType.Boolean],
      [letters("svelte.indentScriptAndStyle"), ValueType.Boolean],
    ],
  ),
];

/** Parses `file`'s `[fmt]` section. */
export function format(file: Expr): Pinned<DriverFmtCliOptions> | null {
  const section = file.get(letters("format"));
  if (section !== null)
    return reject<Pinned<DriverFmtCliOptions> | null>(section.loc, [letters("Unknown section [format]\n  Did you mean [fmt]?")]);
  const fileSection = file.get(letters("fmt"));
  if (fileSection === null) return null;
  const options = pinned(DriverFmtCliOptions.default());
  const all = entries(fileSection).all();
  for (const [key, value] of all) {
    // `--no-config` negates a flag that takes a value.
    if (isText(key.name.bytes(), "config") && value.data.kind === DataKind.EBoolean && !value.data.value) {
      options.configLookup = false;
      continue;
    }
    if (isText(key.name.bytes(), "overrides")) {
      options.overrides.become(overrides(value));
      continue;
    }
    setInFormat(key, value, options);
  }
  return options;
}

/** Applies `key = value` from `[fmt]` or from the `options` of an override. */
function setInFormat(key: Key, value: Expr, options: Pinned<DriverFmtCliOptions>): void {
  let feature: Feature | null = null;
  for (const item of [FEATURES[0], FEATURES[1], FEATURES[2], FEATURES[3], FEATURES[4]] as const) {
    if (isSame(item.name, key.name.bytes())) {
      feature = item;
      break;
    }
  }
  if (feature !== null) {
    feature.set(value, options);
    return;
  }
  BUNFIG_FORMAT_KEPT.set(key, value, (flag, value2, isOn) => {
    options.set(flag, value2, isOn);
    // The flag only reports an invalid value once the first file is formatted. Here it's checked right away.
    const given = options.format.length > 0 && value2 !== null ? options.format.room[options.format.length - 1] : null;
    if (given !== null && isSame(key.name.bytes(), given[0])) {
      const [name, value] = given;
      if (FormatOptions.default().set(name, value.bytes()) instanceof ThrownInvalidOption) {
        error_Unit([letters("Invalid "), name, letters(" value: "), value.bytes(), letters(".")]);
        return;
      }
    }
  });
}

/** Parses one glob or an array of globs. */
function patterns(value: Expr): Vec<Pinned<Buf>> {
  const json = jsonOf(value);
  let all: Pinned<Vec<Pinned<Buf>>>;
  if (json.kind === JsonKind.String) {
    const one = json.value;
    all = vecOf([pinned(one.taken())]);
  } else if (json.kind === JsonKind.Array) {
    const jsonAll = json.value;
    valueTypeCheck(ValueType.Strings, value);
    const drainFrom = jsonAll.drainFrom(0);
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of drainFrom) {
      const buf = jsonIntoString(item);
      if (buf === null) continue;
      vec.push(buf);
    }
    all = vec;
  } else {
    return expected<Vec<Pinned<Buf>>>("string or array", value);
  }
  const bufs = all.all();
  let patternError: Pinned<Buf> | null = null;
  for (const buf of bufs) {
    const error = globError(buf.bytes());
    if (error !== null) {
      patternError = error;
      break;
    }
  }
  if (patternError !== null) return reject<Vec<Pinned<Buf>>>(value.loc, [patternError.bytes()]);
  return all.moved();
}

/** Parses `[[fmt.overrides]]`. Same shape as in a `.prettierrc`. `options` takes the `[fmt]` keys that affect output. */
function overrides(value: Expr): Records<DriverFmtCliOverride> {
  const items = tablesOf(value, letters("fmt"));
  const all = pinned(new Records<DriverFmtCliOverride>());
  all.reserve(items.length);
  for (const item of items) {
    const f = (expr: Expr): Pinned<DriverFmtCliOverride> => {
      const it = pinned(DriverFmtCliOverride.default());
      const keys = entries(expr).all();
      for (const [key, value] of keys) {
        if (isText(key.name.bytes(), "files")) {
          it.files.become(patterns(value));
        } else if (isText(key.name.bytes(), "excludeFiles")) {
          it.excluded.become(patterns(value));
        } else if (isText(key.name.bytes(), "options")) {
          const f = (table: Expr): Pinned<Vec<[Bytes, Pinned<Buf>]>> => {
            // `parser` only makes sense for some files, so it's allowed here and not at the top level.
            const options = pinned(DriverFmtCliOptions.default());
            const keys = entries(table).all();
            for (const [key, value] of keys) {
              if (isText(key.name.bytes(), "parser")) {
                const set = (flag: Bytes, value: Bytes | null, isOn: boolean): void => {
                  options.set(flag, value, isOn);
                };
                applyValue(BUNFIG_FORMAT_KEPT.param(letters("parser")), value, set);
                continue;
              }
              const found = BUNFIG_FORMAT_KEPT.flags.some(item => {
                if (optionOf(item) === null) return false;
                const it = pinned(keyOf(item));
                return isSame(it.bytes(), key.name.bytes());
              });
              if (!found) {
                const flags = BUNFIG_FORMAT_KEPT.flags;
                const bufs: Lasting<Pinned<Buf>[]> = [Buf.ofText("parser")];
                const at = key.at;
                let best: [usize, Pinned<Buf>] | null = null;
                let top: usize | null = null;
                for (const flag of flags) {
                  if (optionOf(flag) === null) continue;
                  const it = pinned(keyOf(flag));
                  const distance = editDistance_U8CopiedIterU8(key.name.bytes(), it.bytes());
                  if (top === null || orderOf(distance, top) < 0) {
                    best = [distance, it];
                    top = distance;
                  }
                }
                for (const buf of bufs) {
                  const distance = editDistance_U8CopiedIterU8(key.name.bytes(), buf.bytes());
                  if (top === null || orderOf(distance, top) < 0) {
                    best = [distance, buf];
                    top = distance;
                  }
                }
                const closest = best !== null && best[0] <= Math.trunc(Math.max(key.name.length, 3) / 3) ? best : null;
                const closest2 = closest !== null ? closest[1].bytes() : null;
                return reject<Vec<[Bytes, Pinned<Buf>]>>(at, [
                  notAKey(key.name.bytes(), letters("fmt.overrides.options"), closest2).bytes(),
                ]);
              }
              setInFormat(key, value, options);
            }
            return options.format.moved();
          };
          it.format.become(f(value));
        } else {
          const at = key.at;
          let best: [usize, Pinned<Buf>] | null = null;
          let top: usize | null = null;
          for (const item of [letters("files"), letters("excludeFiles"), letters("options")] as const) {
            const it = pinned(Buf.of(item));
            const distance = editDistance_U8CopiedIterU8(key.name.bytes(), it.bytes());
            if (top === null || orderOf(distance, top) < 0) {
              best = [distance, it];
              top = distance;
            }
          }
          const found: [usize, Pinned<Buf>] | null = best;
          const closest = found !== null && found[0] <= Math.trunc(Math.max(key.name.length, 3) / 3) ? found : null;
          const closest2 = closest !== null ? closest[1].bytes() : null;
          return reject<DriverFmtCliOverride>(at, [notAKey(key.name.bytes(), letters("fmt.overrides"), closest2).bytes()]);
        }
      }
      needsFiles(expr, it.files.all());
      return it;
    };
    all.push(f(item));
  }
  return all.moved();
}

/** The tables in `value`, which is the `overrides` array of `section`. */
function tablesOf(value: Expr, section: Bytes): Lasting<Expr[]> {
  const data = value.data;
  if (data.kind === DataKind.EArray) return storeRefAsPtr<EArray>(data.value)!.slice();
  if (data.kind === DataKind.EObject)
    return reject<Lasting<Expr[]>>(value.loc, [
      letters('"overrides" is an array of tables\n  Write [['),
      section,
      letters(".overrides]], with two brackets"),
    ]);
  return expected<Lasting<Expr[]>>("array", value);
}

/** Rejects `item`, an entry of `overrides`, if it has no `files` to say what it applies to. */
function needsFiles(exprs: Expr, files: Lasting<Pinned<Buf>[]>): void {
  if (files.length === 0) reject_Unit(exprs.loc, [letters('an override needs "files"')]);
}

function LINT(): Pinned<Table> {
  return new Table(
    /* section */ "lint",
    DRIVER_CLI_PARAMS,
    /* flags */ LINT_TABLE,
    /* renamed */ [
      [letters("ignorePatterns"), letters("ignore-pattern")],
      [letters("nativePluginRules"), NATIVE_PLUGIN_RULES],
      [letters("reportUnusedDisableDirectives"), letters("report-unused-disable-directives")],
      [letters("reportUnusedDisableDirectives"), UNUSED_SEVERITY],
      [letters("plugins"), letters("plugin")],
      [letters("rules"), letters("rule")],
      [letters("globals"), letters("global")],
      [letters("parserOptions"), letters("parser-options")],
      [letters("categories"), letters("allow")],
      [letters("categories"), letters("warn")],
      [letters("categories"), letters("deny")],
    ],
    /* withoutFlag */ LINT_SETTINGS_ETC,
    /* actions */ LINT_FIX_ETC,
  );
}

/**
 * Parses `off`, `warn`, `error`, or the matching number. `subject` is the rule or category name, for the error
 * message.
 */
function severityOf(bytes: Bytes, value: Expr): Severity {
  const settingJson = jsonOf(value);
  return linterResolvedSeverityOf(settingJson) ?? reject<Severity>(value.loc, [invalidSeverity(bytes, settingJson).bytes()]);
}

/** Byte offset of a value in bunfig.toml, and of the values nested in it. */
export class ValueOffsets implements Value {
  constructor(
    public at: usize,
    readonly items: Inline<Pinned<Records<ValueOffsets>>>,
    /** Each key, the key's offset, and its value. */
    readonly entries: Inline<Pinned<Vec<[Pinned<Buf>, usize, Pinned<ValueOffsets>]>>>,
  ) {}

  moved(): ValueOffsets {
    return new ValueOffsets(this.at, this.items.moved(), this.entries.moved());
  }

  become(this: Pinned<ValueOffsets>, other: ValueOffsets): void {
    this.at = other.at;
    this.items.become(other.items);
    this.entries.become(other.entries);
  }

  clone(this: Pinned<ValueOffsets>): ValueOffsets {
    return new ValueOffsets(
      this.at,
      recordsOver(recordsMade(this.items.length, i => this.items.room[i].clone())),
      vecOf(this.entries.all().map(x => [pinned(x[0].clone()), x[1], pinned(x[2].clone())])),
    );
  }

  static fromValue(value: Expr): ValueOffsets {
    const tree = pinned(
      new ValueOffsets(Math.max(value.loc, 0), new Records<ValueOffsets>(), new Vec<[Pinned<Buf>, usize, Pinned<ValueOffsets>]>()),
    );
    if (!isSafeToRecurse(init())) return tree.moved();
    const data = value.data;
    if (data.kind === DataKind.EArray) {
      const all = storeRefAsPtr<EArray>(data.value)!.slice();
      const records = pinned(new Records<ValueOffsets>());
      records.reserve(all.length);
      for (const item of all) records.push(ValueOffsets.fromValue(item));
      tree.items.become(records);
    } else if (data.kind === DataKind.EObject) {
      let result: Pinned<Vec<[Key, Expr]>>;
      try {
        result = entries(value);
      } catch (e) {
        if (!(e instanceof ThrownBunfigError)) throw e;
        result = new Vec<[Key, Expr]>();
      }
      const all = result.all();
      const vec = pinned(new Vec<[Pinned<Buf>, usize, Pinned<ValueOffsets>]>());
      vec.reserve(all.length);
      for (const item of all) {
        const key = item[0];
        vec.push([key.name, Math.max(key.at, 0), ValueOffsets.fromValue(item[1])]);
      }
      tree.entries.become(vec);
    }
    return tree.moved();
  }

  /**
   * Returns the offset of the value at `path`, or of the deepest value that exists along it. With `isAboutKey`,
   * returns the offset of the last key instead.
   */
  find(this: Pinned<ValueOffsets>, path: Lasting<Step[]>, isAboutKey: boolean): usize {
    let current = this;
    let at: usize = this.at;
    for (let depth = 0; depth < path.length; depth++) {
      const step = path[depth];
      let next: [usize, Pinned<ValueOffsets>] | null;
      if (step.kind === StepKind.Index) {
        const index = step.value;
        if (index < current.items.length) {
          const it = current.items.room[index];
          next = [it.at, it];
        } else {
          next = null;
        }
      } else {
        const key = step.value;
        const it = current.entries.all().find(item => isSame(item[0].bytes(), key.bytes())) ?? null;
        next = it !== null ? [it[1], it[2]] : null;
      }
      if (next === null) break;
      const [keyAt, next2] = next;
      const isLast = depth + 1 === path.length;
      current = next2;
      at = isLast && isAboutKey ? keyAt : next2.at;
    }
    return at;
  }
}

/** One entry of `plugins` in `[lint]`. */
export class BunfigPlugin implements Value {
  constructor(
    /** `name`: the prefix for its rules, if it differs from the plugin's own name. */
    readonly alias: Pinned<Buf> | null,
    readonly at: usize,
  ) {}

  clone(): BunfigPlugin {
    const alias = this.alias;
    return new BunfigPlugin(alias !== null ? alias.clone() : null, this.at);
  }
}

/**
 * Parses `plugins`. An entry is a path or the name of a package, or `{ name = "..", specifier = ".." }`, as in
 * oxlint's `jsPlugins`.
 */
function plugins(value: Expr): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>] {
  const data = value.data;
  if (data.kind !== DataKind.EArray) return expected<[Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>]>("array", value);
  const items = data.value;
  const specifiers = pinned(new Vec<Pinned<Buf>>());
  const pluginEntries = pinned(new Vec<BunfigPlugin>());
  for (const item of storeRefAsPtr<EArray>(items)!.slice()) {
    let specifier: Pinned<Buf> | null = null;
    let alias: Pinned<Buf> | null = null;
    if (item.data.kind === DataKind.EObject) {
      const keys = entries(item).all();
      for (const [key, value] of keys) {
        if (isText(key.name.bytes(), "specifier")) {
          const text = jsonAsStr(jsonOf(value));
          specifier = text !== null ? Buf.of(text) : expected_VecU8("string", value);
        } else if (isText(key.name.bytes(), "name")) {
          const text = jsonAsStr(jsonOf(value));
          const name = text !== null ? pinned(Buf.of(text)) : pinned(expected_VecU8("string", value));
          if (name.length === 0)
            return reject<[Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>]>(value.loc, [letters("A plugin's name can't be empty")]);
          alias = name;
        } else {
          const known = pinned(Buf.ofText("name"));
          const known2 = pinned(Buf.ofText("specifier"));
          const at = key.at;
          let best: [usize, Pinned<Buf>] | null = null;
          let top: usize | null = null;
          for (const item of [known, known2] as const) {
            const distance = editDistance_U8CopiedIterU8(key.name.bytes(), item.bytes());
            if (top === null || orderOf(distance, top) < 0) {
              best = [distance, item];
              top = distance;
            }
          }
          const found: [usize, Pinned<Buf>] | null = best;
          const closest = found !== null && found[0] <= Math.trunc(Math.max(key.name.length, 3) / 3) ? found : null;
          const closest2 = closest !== null ? closest[1].bytes() : null;
          return reject<[Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>]>(at, [
            notAKey(key.name.bytes(), letters("lint.plugins"), closest2).bytes(),
          ]);
        }
      }
    } else {
      const text = jsonAsStr(jsonOf(item));
      specifier = text !== null ? Buf.of(text) : expected_VecU8("string", item);
    }
    if (specifier === null) return reject<[Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>]>(item.loc, [A_PLUGIN_NEEDS]);
    specifiers.push(specifier);
    pluginEntries.push(new BunfigPlugin(alias, Math.max(item.loc, 0)));
  }
  return [specifiers, pluginEntries];
}

/** One entry of `[lint.rules]` or of an override's `rules`. */
export class BunfigRule implements Value {
  constructor(
    public keyAt: usize,
    /** `null` if `--rule` has overridden this entry. */
    public setting: Json | null,
    readonly offsets: Inline<Pinned<ValueOffsets>>,
  ) {}

  moved(): BunfigRule {
    return new BunfigRule(this.keyAt, this.setting, this.offsets.moved());
  }

  become(this: Pinned<BunfigRule>, other: BunfigRule): void {
    this.keyAt = other.keyAt;
    this.setting = other.setting;
    this.offsets.become(other.offsets);
  }

  clone(this: Pinned<BunfigRule>): BunfigRule {
    const json = this.setting;
    return new BunfigRule(this.keyAt, json !== null ? jsonClone(json) : null, this.offsets.clone());
  }
}

function jsonOf(value: Expr): Json {
  return fromParsed(value) ?? reject<Json>(value.loc, [letters("this value is nested too deeply")]);
}

/**
 * Parses `[lint.rules]` or an override's `rules`, and records where each entry is. This doesn't go through `--rule`,
 * because that flag parses levn, which can't express every string.
 */
function bunfigRules(table: Expr): [Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Records<BunfigRule>>, Pinned<Vec<Wildcard>>] {
  const rules = pinned(new Vec<[Pinned<Buf>, Json]>());
  const ruleEntries = pinned(new Records<BunfigRule>());
  const wildcards = pinned(new Vec<Wildcard>());
  const all = entries(table).all();
  for (const [rule, setting] of all) {
    const data = setting.data;
    let first: Expr;
    if (data.kind === DataKind.EArray) {
      const ptr = storeRefAsPtr<EArray>(data.value)!.slice();
      first = ptr.length > 0 ? ptr[0] : setting;
    } else {
      first = setting;
    }
    const keyAt = Math.max(rule.at, 0);
    if (Wildcard.pluginOf(rule.name.bytes()) !== null) {
      if (linterResolvedSeverityOf(jsonOf(first)) !== Severity.Off)
        return reject<[Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Records<BunfigRule>>, Pinned<Vec<Wildcard>>]>(first.loc, [
          Wildcard.mustBeOff(rule.name.bytes()).bytes(),
        ]);
      wildcards.push(new Wildcard(rule.name, keyAt));
      continue;
    }
    severityOf(rule.name.bytes(), first);
    const settingValue = jsonOf(setting);
    ruleEntries.push(new BunfigRule(keyAt, jsonClone(settingValue), ValueOffsets.fromValue(setting)));
    rules.push([rule.name, settingValue]);
  }
  return [rules, ruleEntries, wildcards];
}

/** Parses `[[lint.overrides]]`. */
function lintOverrides(value: Expr): Records<DriverCliOverride> {
  const items = tablesOf(value, letters("lint"));
  const all = pinned(new Records<DriverCliOverride>());
  all.reserve(items.length);
  for (const item of items) {
    const f = (expr: Expr): Pinned<DriverCliOverride> => {
      const it = pinned(DriverCliOverride.default());
      const keys = entries(expr).all();
      for (const [key, value] of keys) {
        if (isText(key.name.bytes(), "files")) {
          it.files.become(patterns(value));
        } else if (isText(key.name.bytes(), "excludeFiles")) {
          it.excluded.become(patterns(value));
        } else if (isText(key.name.bytes(), "rules")) {
          const [lhs, lhs2, lhs3]: [Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Records<BunfigRule>>, Pinned<Vec<Wildcard>>] =
            bunfigRules(value);
          it.rules.become(lhs);
          it.ruleLocations.become(lhs2);
          it.wildcards.become(lhs3);
        } else if (isText(key.name.bytes(), "globals")) {
          it.globals.become(globals(value));
        } else if (isText(key.name.bytes(), "settings")) {
          it.settings.become(settings(value));
        } else {
          const at = key.at;
          let best: [usize, Pinned<Buf>] | null = null;
          let top: usize | null = null;
          for (const item of [
            letters("files"),
            letters("excludeFiles"),
            letters("rules"),
            letters("globals"),
            letters("settings"),
          ] as const) {
            const it = pinned(Buf.of(item));
            const distance = editDistance_U8CopiedIterU8(key.name.bytes(), it.bytes());
            if (top === null || orderOf(distance, top) < 0) {
              best = [distance, it];
              top = distance;
            }
          }
          const found: [usize, Pinned<Buf>] | null = best;
          const closest = found !== null && found[0] <= Math.trunc(Math.max(key.name.length, 3) / 3) ? found : null;
          const closest2 = closest !== null ? closest[1].bytes() : null;
          return reject<DriverCliOverride>(at, [notAKey(key.name.bytes(), letters("lint.overrides"), closest2).bytes()]);
        }
      }
      needsFiles(expr, it.files.all());
      return it;
    };
    all.push(f(item));
  }
  return all.moved();
}

/** Parses `[lint.globals]` or an override's `globals`. As in ESLint, a boolean says whether the global is writable. */
function globals(table: Expr): Vec<[Pinned<Buf>, Json]> {
  const all = entries(table).all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) {
    const f = ([name, expr]: [Key, Expr]): [Pinned<Buf>, Json] => {
      const parsed = fromParsed(expr);
      let kind: Bytes;
      if (parsed !== null && parsed.kind === JsonKind.Bool && parsed.value) {
        kind = letters("writable");
      } else if (parsed !== null && parsed.kind === JsonKind.Bool && !parsed.value) {
        kind = letters("readonly");
      } else if (parsed !== null && parsed.kind === JsonKind.String && isText(parsed.value.bytes(), "writable")) {
        kind = letters("writable");
      } else if (parsed !== null && parsed.kind === JsonKind.String && isText(parsed.value.bytes(), "readonly")) {
        kind = letters("readonly");
      } else if (parsed !== null && parsed.kind === JsonKind.String && isText(parsed.value.bytes(), "off")) {
        kind = letters("off");
      } else {
        const message = pinned(new Buf());
        writeJson(message, jsonOf(expr));
        message.addText(" is not a valid value for the global ");
        message.add(name.name.bytes());
        message.addText('\n  Expected "readonly", "writable", or "off"');
        return reject<[Pinned<Buf>, Json]>(expr.loc, [message.bytes()]);
      }
      return [name.name, { kind: JsonKind.String, value: pinned(Buf.of(kind)) }];
    };
    vec.push(f(item));
  }
  return vec.moved();
}

/** Parses `[lint.settings]` or an override's `settings`. */
function settings(table: Expr): Vec<[Pinned<Buf>, Json]> {
  const all = entries(table).all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const [name, value] of all) vec.push([name.name, jsonOf(value)]);
  return vec.moved();
}

/** Parses `file`'s `[lint]` section. */
export function lint(file: Expr): Pinned<DriverCliOptions> | null {
  const options = pinned(DriverCliOptions.default());
  const section = file.get(letters("lint"));
  if (section === null) return null;
  const all = entries(section).all();
  for (const [key, value] of all) {
    const set = (flag: Bytes, value: Bytes | null, isOn: boolean): void => {
      options.set(flag, value, isOn);
    };
    if (isText(key.name.bytes(), "reportUnusedDisableDirectives") && value.data.kind !== DataKind.EBoolean) {
      // One key for two flags, as in ESLint's `linterOptions`.
      const severity = severityOf(key.name.bytes(), value);
      options.reportUnusedDisableDirectivesSeverity = severity;
    } else if (isText(key.name.bytes(), "reportUnusedInlineConfigs")) {
      options.reportUnusedInlineConfigs = severityOf(key.name.bytes(), value);
    } else if (isText(key.name.bytes(), "maxWarnings")) {
      const json = jsonOf(value);
      if (json.kind === JsonKind.Number) {
        const count = json.value;
        if (numberFract(+count) === 0) {
          options.maxWarnings = i64OfFloat(count);
          continue;
        }
      }
      if (json.kind === JsonKind.Number)
        return reject<Pinned<DriverCliOptions> | null>(value.loc, [letters("maxWarnings must be a whole number")]);
      return expected<Pinned<DriverCliOptions> | null>("number", value);
    } else if (isText(key.name.bytes(), "fixType")) {
      try {
        BUNFIG_LINT_KEPT.set(key, value, set);
      } catch (e) {
        if (!(e instanceof ThrownBunfigError)) throw e;
        const failure = e.error;
        if (isSame(failure.message.bytes(), INVALID_FIX_TYPE))
          failure.message.become(Buf.ofText('Unknown fix type\n  Expected "directive", "problem", "suggestion", or "layout"'));
        throw new ThrownBunfigError(failure);
      }
    } else if (isText(key.name.bytes(), "format")) {
      // With the flag, an unknown name is only reported when the report is printed.
      BUNFIG_LINT_KEPT.set(key, value, set);
      const format = options.format;
      const name = format !== null ? format.bytes() : NOTHING;
      const all: Lasting<boolean[]> = [false, true];
      if (all.every(x => formatByName(name, x) === null)) {
        return reject<Pinned<DriverCliOptions> | null>(value.loc, [formatUnknownFormatError(name).bytes()]);
      }
    } else if (isText(key.name.bytes(), "nativePluginRules")) {
      const data = value.data;
      let text: Pinned<Buf>;
      switch (data.kind) {
        case DataKind.EBoolean:
          if (data.value) {
            text = Buf.ofText("true");
            break;
          }
          text = Buf.ofText("false");
          break;
        case DataKind.EArray: {
          // A trailing comma makes it a list, whatever it contains.
          const list = mappedList<Expr, Pinned<Buf>>(storeRefAsPtr<EArray>(data.value)!.slice(), item =>
            bunfigTextOf(BUNFIG_LINT_KEPT.param(NATIVE_PLUGIN_RULES), item, "string"),
          );
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const item of list.all()) {
            if (!isFirst) buf.push(ch(","));
            isFirst = false;
            buf.add(item.bytes());
          }
          const buf2 = pinned(new Buf());
          const bufs: Lasting<Pinned<Buf>[]> = [buf, Buf.ofText(",")];
          for (const buf of bufs) buf2.add(buf.bytes());
          text = buf2;
          break;
        }
        default:
          return expected<Pinned<DriverCliOptions> | null>("boolean or array", value);
      }
      try {
        set(NATIVE_PLUGIN_RULES, text.bytes(), true);
      } catch (e) {
        if (!(e instanceof ThrownUsageError)) throw e;
        throw new ThrownBunfigError(bunfigAt(value)(e.error));
      }
    } else if (isText(key.name.bytes(), "globals")) {
      options.globals.become(globals(value));
    } else if (isText(key.name.bytes(), "categories")) {
      // oxlint applies `-A`, `-W` and `-D` in order, and `all` covers every other category, so it goes first.
      const categories = pinned(entries(value));
      sortSliceByKey(categories.all(), it => !isText(it[0].name.bytes(), "all"), boolCmp);
      const keys = categories.all();
      for (const [name, value] of keys) {
        if (!isCategory(name.name.bytes())) {
          const bytess: Lasting<Bytes[]> = [letters("nursery"), letters("all")];
          const at = name.at;
          let best: [usize, Pinned<Buf>] | null = null;
          let top: usize | null = null;
          for (const item of CATEGORIES) {
            const it = pinned(Buf.of(item));
            const distance = editDistance_U8CopiedIterU8(name.name.bytes(), it.bytes());
            if (top === null || orderOf(distance, top) < 0) {
              best = [distance, it];
              top = distance;
            }
          }
          for (const item of [letters("nursery"), letters("all")] as const) {
            const it = pinned(Buf.of(item));
            const distance = editDistance_U8CopiedIterU8(name.name.bytes(), it.bytes());
            if (top === null || orderOf(distance, top) < 0) {
              best = [distance, it];
              top = distance;
            }
          }
          const closest = best !== null && best[0] <= Math.trunc(Math.max(name.name.length, 3) / 3) ? best : null;
          const closest2 = closest !== null ? closest[1].bytes() : null;
          return reject<Pinned<DriverCliOptions> | null>(at, [notAKey(name.name.bytes(), letters("lint.categories"), closest2).bytes()]);
        }
        const severity = severityOf(name.name.bytes(), value);
        let flag: Bytes;
        switch (severity) {
          case Severity.Off:
            flag = letters("allow");
            break;
          case Severity.Warn:
            flag = letters("warn");
            break;
          default:
            flag = letters("deny");
            break;
        }
        try {
          set(flag, name.name.bytes(), true);
        } catch (e) {
          if (!(e instanceof ThrownUsageError)) throw e;
          throw new ThrownBunfigError(bunfigAt(value)(e.error));
        }
      }
    } else if (isText(key.name.bytes(), "plugins")) {
      const [lhs, lhs2]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<BunfigPlugin>>] = plugins(value);
      options.plugin.become(lhs);
      options.bunfigPlugins.become(lhs2);
    } else if (isText(key.name.bytes(), "rules")) {
      const [lhs, lhs2, lhs3]: [Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Records<BunfigRule>>, Pinned<Vec<Wildcard>>] = bunfigRules(value);
      options.rule.become(lhs);
      options.bunfigRules.become(lhs2);
      options.wildcards.become(lhs3);
    } else if (isText(key.name.bytes(), "settings")) {
      options.settings.become(settings(value));
    } else if (isText(key.name.bytes(), "overrides")) {
      options.overrides.become(lintOverrides(value));
    } else if (isText(key.name.bytes(), "parserOptions")) {
      const keys = entries(value).all();
      for (const [name, value] of keys) options.addParserOptions(vecOf([[name.name, jsonOf(value)]]));
    } else {
      BUNFIG_LINT_KEPT.set(key, value, set);
    }
  }
  options.clearToolSpecificFlags();
  return options;
}

export class ThrownBunfigError {
  constructor(readonly error: Pinned<BunfigError>) {}
}
