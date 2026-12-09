"use on demand";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isAsciiDigit, isSame, isText, kept, lower, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { EArray, EObject, EString, Null } from "../../ast/e.ts";
import { type Data, DataKind, Expr, dataEArrayMut, dataEObjectMut, getValueOfData } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { Indentation, IndentationCharacter, Kind0, LOC_EMPTY, Log, Source, locI } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr, parseDecimal, quote } from "../../bun-core/fmt.ts";
import {
  Destination,
  argumentsIntoPrettyBufPrettyFmtInput,
  errGeneric,
  pretty,
  prettyln,
  printTintedTo,
  println,
} from "../../bun-core/output.ts";
import { containsChar, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { fdCwd, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../../common/answers.ts";
import { ThrownParseError } from "../../common/records.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { ThrownJsPrinterErrorError, errorName as jsPrinterErrorErrorName } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { toStrLossy } from "../../model/bstr/ext-slice.ts";
import { __AssertStr } from "../../model/const-format/pmr.ts";
import { exit } from "../../model/core.ts";
import { parseAscii_SubCommand } from "../../model/core/fmt.ts";
import { flush, writer as coreOutputWriter } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { JSONOptions, type JsonResult, PACKAGE_JSON_OPTS, parsePackageJsonUtf8WithOpts, parseUtf8Impl } from "../../parsers/json.ts";
import { ancestors, dirname } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { fromPortable } from "../../paths/portable.ts";
import { ErrorKind, ThrownRuntimeErrorError, errorFromJsPrinterErrorError } from "../error.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { existsZ } from "../../sys/index.ts";

export function subCommandFromStr(s: string): SubCommand {
  if (s === "get") return SubCommand.Get;
  if (s === "set") return SubCommand.Set;
  if (s === "delete") return SubCommand.Delete;
  if (s === "fix") return SubCommand.Fix;
  if (s === "help") return SubCommand.Help;
  throw new ThrownParseError(true);
}

export const enum SubCommand {
  Get,
  Set,
  Delete,
  Fix,
  Help,
}

class PackageJson implements Value {
  constructor(
    public path: Bytes,
    readonly root: Expr,
    readonly contents: Bytes,
    readonly indentation: Indentation,
  ) {}

  source(this: Pinned<PackageJson>): Source {
    return Source.initPathString(this.path, this.contents);
  }
}

/** One step of a key path such as `contributors[0].name` or `keywords[]`. */
class Segment implements Value {
  constructor(
    /** An index when applied to an array, else a property name. Empty only for `[]` (append). */
    readonly name: Bytes,
    /**
     * True for `a[b]`, false for `a.b`. `files[0]=x` and `files[]=x` create an array, and
     * `config.0=x` creates an object.
     */
    readonly bracketed: boolean,
    /** The offset just past this segment in the key. Errors refer to a value as `&key[..end]`. */
    readonly end: usize,
  ) {}

  isAppend(): boolean {
    return this.name.length === 0;
  }

  createsArray(): boolean {
    return this.bracketed && (this.isAppend() || parseDecimal<usize>(this.name, usizeTryFromTryFrom, usizeTryFromWide) !== null);
  }
}

export function pmPkgCommandExec(ctx: ContextData, pm: PackageManager, positionals: Lasting<Bytes[]>, cwd: Bytes): void {
  "use tool";
  if (positionals.length <= 1) {
    pmPkgCommandPrintHelp();
    return;
  }
  const subcommand: SubCommand | null = parseAscii_SubCommand(positionals[1]);
  if (subcommand === null) {
    errGeneric("Unknown subcommand: {s}", [asUtf8(positionals[1])]);
    pmPkgCommandPrintHelp();
    exit(1);
  }
  switch (subcommand) {
    case SubCommand.Get:
      pmPkgCommandExecGet(ctx, subarray(positionals, 2), cwd);
      break;
    case SubCommand.Set:
      pmPkgCommandExecSet(ctx, pm, subarray(positionals, 2), cwd);
      break;
    case SubCommand.Delete:
      pmPkgCommandExecDelete(ctx, pm, subarray(positionals, 2), cwd);
      break;
    case SubCommand.Fix:
      pmPkgCommandExecFix(ctx, pm, cwd);
      break;
    default:
      pmPkgCommandPrintHelp();
      break;
  }
}

const CONCAT_STR: string = "<r><b>bun pm pkg<r> <d>v1.4.6-canary.1 (626d01310)<r>";

function pmPkgCommandPrintHelp(): void {
  // help-text const contains <tag> markup that must be tag-walked
  prettyln(new __AssertStr(CONCAT_STR).x);
  // help-text const contains <tag> markup and literal JSON braces
  pretty(HELP_TEXT, argumentsIntoPrettyBufPrettyFmtInput);
  flush();
}

const HELP_TEXT: string =
  '  Manage data in package.json\n\n<b>Subcommands<r>:\n  <cyan>get<r> <blue>[key ...]<r>          Get values from package.json\n  <cyan>set<r> <blue>key=value ...<r>      Set values in package.json\n    <d>\xe2\x94\x94<r> <cyan>--json<r>             Parse values as JSON (e.g. {"a":1})\n  <cyan>delete<r> <blue>key ...<r>         Delete keys from package.json\n  <cyan>fix<r>                    Auto-correct common package.json errors\n\n<b>Examples<r>:\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>get<r> <blue>name version<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>description="My awesome package"<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>keywords=\'["test","demo","example"]\'<r> <cyan>--json<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>config=\'{"port":3000,"debug":true}\'<r> <cyan>--json<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>scripts.test="bun test"<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>bin.mycli=cli.js<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>set<r> <blue>\'keywords[]=cli\' \'files[0]=dist\'<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>delete<r> <blue>scripts.test devDependencies.webpack<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>delete<r> <blue>\'keywords[0]\'<r>\n  <d>$<r> <b><green>bun pm pkg<r> <cyan>fix<r>\n\n<b>More info<r>: <magenta>https://bun.com/docs/cli/pm#pkg<r>\n';

function pmPkgCommandFindPackageJson(cwd: Bytes): Bytes {
  const iterator = pinned(ancestors(cwd));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    const pkgPath = pinned(GenericPath.fromParts([dir, letters("package.json")]));
    if (existsZ(pkgPath.asSlice())) return kept(pkgPath.asSlice());
  }
  errGeneric("No package.json found");
  exit(1);
}

/** The nearest package.json at or above `cwd`. Its root is an object. */
function pmPkgCommandLoadPackageJson(ctx: ContextData, cwd: Bytes): PackageJson {
  const path = pmPkgCommandFindPackageJson(cwd);
  const b = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (b instanceof ThrownSysErrorError) {
    errGeneric("Failed to read package.json: {s}", [asUtf8(b.error.getName())]);
    exit(1);
  }
  const contents = b.bytes();
  const source = pinned(Source.initPathString(path, contents));
  const log = ctx.logMut();
  let jsonResult: JsonResult | ThrownParsersErrorError;
  const packageJsonUtf8WithOpts = parsePackageJsonUtf8WithOpts(
    new JSONOptions(
      PACKAGE_JSON_OPTS.allowComments,
      PACKAGE_JSON_OPTS.allowTrailingCommas,
      PACKAGE_JSON_OPTS.ignoreLeadingEscapeSequences,
      /* jsonWarnDuplicateKeys */ false,
      PACKAGE_JSON_OPTS.wasOriginallyMacro,
      /* guessIndentation */ true,
      PACKAGE_JSON_OPTS.recordValueLocs,
    ),
    source,
    log,
  );
  jsonResult = packageJsonUtf8WithOpts;
  if (jsonResult instanceof ThrownParsersErrorError) {
    errGeneric("Failed to parse package.json: {s}", [parsersErrorErrorName(jsonResult.error)]);
    exit(1);
  }
  if (jsonResult.root.data.kind !== DataKind.EObject) {
    errGeneric("package.json root must be an object");
    exit(1);
  }
  return new PackageJson(path, jsonResult.root, contents, jsonResult.indentation);
}

function pmPkgCommandExecGet(ctx: ContextData, args: Lasting<Bytes[]>, cwd: Bytes): void {
  const pkg = pinned(pmPkgCommandLoadPackageJson(ctx, cwd));
  if (args.length === 0) {
    const formatted = pmPkgCommandFormatJson(pkg.root);
    println(asUtf8(formatted));
    return;
  }
  const out = pinned(StringArrayHashMap.default2<Expr>());
  for (const key of args) {
    const result = failureOf(() => pmPkgCommandQuery(pkg.root, key, out), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      const e = result.error;
      if (e.kind === ErrorKind.InvalidPath && indexOf(key, letters("[]")) !== null) {
        errGeneric(PM_PKG_COMMAND_EMPTY_BRACKETS);
        exit(1);
      }
      throw new ThrownRuntimeErrorError(e);
    }
  }
  const values = out.inner.getValues<Expr, Vec<Expr>, Expr>();
  if (values.length === 0) {
    println("{}");
    return;
  }
  let value: Expr;
  if (values.length === 1) {
    value = values[0];
  } else {
    const object = EObject.default2();
    const all = out.inner.getKeys();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const value = values[i];
      // `put` borrows the label. print_json writes ill-formed UTF-8 as `\x00`.
      const strLossy = toStrLossy(key);
      const label = strLossy.kind === CowKind.Borrowed ? bytesNear(strLossy.value) : allocSliceCopy2(bytesNear(strLossy.value));
      object.put(label, value);
    }
    value = Expr.init(object, LOC_EMPTY, ownIntoDataStore);
  }
  const formatted = pmPkgCommandFormatJson(value);
  println(asUtf8(formatted));
}

function pmPkgCommandExecSet(ctx: ContextData, pm: PackageManager, args: Lasting<Bytes[]>, cwd: Bytes): void {
  if (args.length === 0) {
    errGeneric("<blue>bun pm pkg set<r> expects a key=value pair of args");
    exit(1);
  }
  const parseJson = pm.options.jsonOutput;
  const pkg = pinned(pmPkgCommandLoadPackageJson(ctx, cwd));
  let root = pkg.root;
  for (const arg of args) {
    const eqPos = indexOf(arg, letters("="));
    if (eqPos === null) {
      errGeneric("Invalid argument: {s} (expected key=value)", [asUtf8(arg)]);
      exit(1);
    }
    const key = arg.subarray(0, eqPos);
    const value = arg.subarray(eqPos + 1);
    if (key.length === 0) {
      errGeneric("Empty key in argument: {s}", [asUtf8(arg)]);
      exit(1);
    }
    if (value.length === 0) {
      errGeneric("Empty value in argument: {s}", [asUtf8(arg)]);
      exit(1);
    }
    const ref = new Ref<Expr>(root);
    try {
      pmPkgCommandSetValue(ref, key, value, parseJson);
    } finally {
      root = ref.value;
    }
  }
  pmPkgCommandSavePackageJson(root, pkg, pm.options.dryRun);
}

function pmPkgCommandExecDelete(ctx: ContextData, pm: PackageManager, args: Lasting<Bytes[]>, cwd: Bytes): void {
  if (args.length === 0) {
    errGeneric("<blue>bun pm pkg <b>delete<r> expects key args");
    exit(1);
  }
  const pkg = pinned(pmPkgCommandLoadPackageJson(ctx, cwd));
  let root = pkg.root;
  let modified: boolean = false;
  for (const key of args) {
    const ref = new Ref<Expr>(root);
    const result = pmPkgCommandDeleteInContainer(ref, pmPkgCommandParseKeyPath(key).all());
    root = ref.value;
    modified ||= result;
  }
  if (modified) pmPkgCommandSavePackageJson(root, pkg, pm.options.dryRun);
}

function pmPkgCommandExecFix(ctx: ContextData, pm: PackageManager, cwd: Bytes): void {
  const pkg = pinned(pmPkgCommandLoadPackageJson(ctx, cwd));
  let root = pkg.root;
  let modified: boolean = false;
  const nameProp = root.get(letters("name"));
  if (nameProp !== null) {
    const data = nameProp.data;
    if (data.kind === DataKind.EString) {
      const str = data.value;
      const nameStr = storeRefAsPtr<Pinned<EString>>(str)!.slice8();
      const lowercase = pinned(new Buf());
      lowercase.reserve(nameStr.length);
      for (const item of nameStr) lowercase.push(lower(item));
      if (!isSame(nameStr, lowercase.bytes())) {
        const ref = new Ref<Expr>(root);
        try {
          pmPkgCommandSetValue(ref, letters("name"), lowercase.bytes(), false);
        } finally {
          root = ref.value;
        }
        modified = true;
      }
    }
  }
  const binProp = root.get(letters("bin"));
  if (binProp !== null) {
    const data = binProp.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
        const value = prop.value;
        if (value === null) continue;
        const data = value.data;
        if (data.kind !== DataKind.EString) continue;
        const str = data.value;
        const binPath = storeRefAsPtr<Pinned<EString>>(str)!.slice8();
        const pkgDir = dirname(pkg.path) ?? cwd;
        const target = fromPortable(binPath);
        const fullPath = pinned(GenericPath.resolve([pkgDir, cowDeref_U8s(target)]));
        fullPath.copyTrailingSepFrom(binPath);
        if (!existsZ(fullPath.asSlice())) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}warn${c.r}${c.d}:${c.r} No bin file found at ${formatted(f => escapeControlCharsFmt_BStr(binPath, f))}\n`,
          );
          flush();
        }
      }
    }
  }
  if (modified) pmPkgCommandSavePackageJson(root, pkg, pm.options.dryRun);
}

function pmPkgCommandFormatJson(expr: Expr): Bytes {
  const bufferWriter = pinned(BufferWriter.init());
  const printer = pinned(Writer.init(bufferWriter));
  const result = printJson(
    printer,
    expr,
    Source.initEmptyFile(letters("expression.json")),
    new PrintJsonOptions(new Indentation(2, 0, IndentationCharacter.Space), null, false),
  );
  let e: ThrownJsPrinterErrorError;
  if (result instanceof ThrownJsPrinterErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
  }
  return kept(printer.ctx.getWritten());
}

export const PM_PKG_COMMAND_EMPTY_BRACKETS: string = "Empty brackets are not valid syntax for retrieving values.";

/**
 * Like in npm, a name that's applied to an array (`maintainers.name`) returns
 * `maintainers[0].name`, and so on.
 */
export function pmPkgCommandQuery(root: Expr, key: Bytes, out: Pinned<StringArrayHashMap<Expr>>): void {
  const path = pinned(pmPkgCommandParseKeyPath(key));
  if (path.all().some(x => x.isAppend())) throw new ThrownRuntimeErrorError({ kind: ErrorKind.InvalidPath });
  const room = pinned(new Buf());
  pmPkgCommandQueryIn(root, path.all(), key, room, false, out);
}

/**
 * `label` is the path walked so far. Once an array was `expanded`, the value is labeled with
 * it instead of `key`.
 */
function pmPkgCommandQueryIn(
  value: Expr,
  path: Lasting<Segment[]>,
  key: Bytes,
  label: Pinned<Buf>,
  expanded: boolean,
  out: Pinned<StringArrayHashMap<Expr>>,
): void {
  if (path.length < 1) {
    out.put(expanded ? label.bytes() : key, value);
    return;
  }
  const segment = path[0];
  const rest = subarray(path, 1);
  const labelLen = label.length;
  const data = value.data;
  if (data.kind === DataKind.EArray) {
    const array = data.value;
    const index = parseDecimal<usize>(segment.name, usizeTryFromTryFrom, usizeTryFromWide);
    if (index !== null) {
      const all = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items);
      if (index < all.length) {
        const item = all[index];
        label.push(91);
        label.addDigits(index);
        label.push(93);
        pmPkgCommandQueryIn(item, rest, key, label, expanded, out);
      }
    } else {
      const all = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items);
      for (let index = 0; index < all.length; index++) {
        const item = all[index];
        label.push(91);
        label.addDigits(index);
        label.push(93);
        pmPkgCommandQueryIn(item, path, key, label, true, out);
        label.truncate(labelLen);
      }
    }
  } else if (data.kind === DataKind.EObject) {
    const next = value.get(segment.name);
    if (next !== null) {
      if (segment.bracketed) label.push(ch("["));
      else if (labelLen > 0) label.push(ch("."));
      label.add(segment.name);
      if (segment.bracketed) label.push(ch("]"));
      pmPkgCommandQueryIn(next, rest, key, label, expanded, out);
    }
  }
  label.truncate(labelLen);
}

/** `[...]` holds one literal name, dots included. `E.Object.put` keeps the slices of `key`. */
function pmPkgCommandParseKeyPath(key: Bytes): Vec<Segment> {
  const segments = pinned(new Vec<Segment>());
  let start: usize = 0;
  while (start < key.length) {
    const index = indexOfAny(key.subarray(start), letters(".["));
    const end = index !== null ? start + index : key.length;
    if (end > start) segments.push(new Segment(key.subarray(start, end), false, end));
    start = end + 1;
    if (end < key.length && key[end] === ch("[")) {
      const close = indexOfCharUsize(key.subarray(start), ch("]"));
      if (close === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.InvalidPath });
      const close2 = start + close;
      segments.push(new Segment(key.subarray(start, close2), true, close2 + 1));
      start = close2 + 1;
    }
  }
  return segments.moved();
}

function pmPkgCommandSetValue(root: Ref<Expr>, key: Bytes, value: Bytes, parseJson: boolean): void {
  "use inline";
  const path = pinned(pmPkgCommandParseKeyPath(key));
  if (path.length === 0) throw new ThrownRuntimeErrorError({ kind: ErrorKind.EmptyKey });
  const expr = pmPkgCommandParseValue(key, value, parseJson);
  pmPkgCommandSetInContainer(root, letters("package.json"), key, path.all(), expr);
}

/**
 * Like in npm, only the final segment may replace a value. Any other value in the way is an
 * error.
 */
function pmPkgCommandSetInContainer(container: Ref<Expr>, containerName: Bytes, key: Bytes, path: Lasting<Segment[]>, value: Expr): void {
  if (path.length < 1) return;
  const segment = path[0];
  const rest = subarray(path, 1);
  const slotName = key.subarray(0, segment.end);
  const ref = new Ref<Data>(container.value.data);
  const array = dataEArrayMut(ref);
  container.value = container.value.withData(ref.value);
  if (array !== null) {
    const len = array.items.length;
    const index2 = parseDecimal<usize>(segment.name, usizeTryFromTryFrom, usizeTryFromWide);
    let index: usize;
    if (segment.isAppend()) {
      index = len;
    } else if (index2 !== null && index2 <= len) {
      index = index2;
    } else {
      if (index2 !== null) {
        errGeneric("{s}: index {s} is out of range for {s} (length {s})", [
          displayed(quote(key)),
          `${index2}`,
          displayed(quote(containerName)),
          `${len}`,
        ]);
        printTintedTo(
          Destination.Stderr,
          c => `${c.blue}note${c.r}${c.d}:${c.r} ${asUtf8(containerName)}[] appends to the end of the array\n`,
        );
        exit(1);
      }
      errGeneric("{s}: {s} is an array, so {s} must be an index or []", [
        displayed(quote(key)),
        displayed(quote(containerName)),
        displayed(quote(segment.name)),
      ]);
      exit(1);
    }
    if (index === len) array.push(Expr.init(new Null(), LOC_EMPTY, ownIntoDataStore));
    if (rest.length === 0) {
      array.items.room[index] = value;
      return;
    }
    const next = rest[0];
    let child = pmPkgCommandChildContainer(array.items.room[index], next, key, slotName);
    array.items.room[index] = child;
    const ref = new Ref<Expr>(child);
    try {
      pmPkgCommandSetInContainer(ref, slotName, key, rest, value);
    } finally {
      child = ref.value;
    }
    return;
  }
  if (segment.isAppend()) {
    errGeneric("{s}: cannot append to {s} because it is not an array", [displayed(quote(key)), displayed(quote(containerName))]);
    exit(1);
  }
  const name = segment.name;
  const ref2 = new Ref<Data>(container.value.data);
  const objectMut = dataEObjectMut(ref2);
  container.value = container.value.withData(ref2.value);
  const object = objectMut!;
  if (rest.length === 0) {
    object.put(name, value);
    return;
  }
  const next = rest[0];
  let child = pmPkgCommandChildContainer(object.get(name), next, key, slotName);
  object.put(name, child);
  const ref3 = new Ref<Expr>(child);
  try {
    pmPkgCommandSetInContainer(ref3, slotName, key, rest, value);
  } finally {
    child = ref3.value;
  }
}

/** A missing or `null` slot gets a new container shaped for `next`. */
function pmPkgCommandChildContainer(existing: Expr | null, next: Segment, key: Bytes, slotName: Bytes): Expr {
  if (existing !== null) {
    const data = existing.data;
    if (data.kind === DataKind.EArray || data.kind === DataKind.EObject) return existing;
  }
  if (existing !== null && existing.data.kind !== DataKind.ENull) {
    errGeneric("{s}: {s} already exists and is not an object or array", [displayed(quote(key)), displayed(quote(slotName))]);
    exit(1);
  }
  if (next.createsArray()) return Expr.init(EArray.default(), LOC_EMPTY, ownIntoDataStore);
  return Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
}

/** With `--json` a value that is not JSON is an error, as in `npm pkg set --json`. */
function pmPkgCommandParseValue(key: Bytes, value: Bytes, parseJson: boolean): Expr {
  const data = allocSliceCopy2(value);
  if (!parseJson) return Expr.init(pinned(EString.init(data)), LOC_EMPTY, ownIntoDataStore);
  const source = pinned(Source.initPathString(key, data));
  const log = Log.init();
  const expr = parseUtf8Impl(source, log, true);
  if (!(expr instanceof ThrownParsersErrorError) && pmPkgCommandHasOnlyJsonLiterals(expr, data)) return expr;
  const msg = log.msgs.all().find(item => item.kind === Kind0.Err) ?? null;
  const reason = msg !== null ? cowDeref_U8s(msg.data.text) : letters("Syntax Error");
  errGeneric('Invalid JSON value for <b>"{s}"<r>: {s}', [asUtf8(key), asUtf8(reason)]);
  printTintedTo(
    Destination.Stderr,
    c => `${c.blue}note${c.r}${c.d}:${c.r} --json parses each value as JSON. To store the text as a string, drop --json.\n`,
  );
  exit(1);
}

/**
 * The JSON parser also accepts JavaScript literals that are not valid JSON, which this
 * rejects: `010` (parsed as 8), `0x10`, `1_000`, `.5`, `5.`, `'text'`.
 */
function pmPkgCommandHasOnlyJsonLiterals(root: Expr, source: Bytes): boolean {
  const pending = pinned(vecOf([root]));
  while (pending.length > 0) {
    const expr = pending.pop();
    const text = source.subarray(locI(expr.loc));
    const data = expr.data;
    switch (data.kind) {
      case DataKind.EString:
        if (!startsWithText(text, '"')) return false;
        break;
      case DataKind.ENumber: {
        const end = indexOfAny(text, letters(",]} \t\r\n")) ?? text.length;
        const text2 = stripPrefix(text.subarray(0, end), "-") ?? text.subarray(0, end);
        let count = 0;
        for (const item of text2) {
          if (!isAsciiDigit(item)) break;
          count++;
        }
        const int_ = text2.subarray(0, count);
        const rest = text2.subarray(count);
        if (!(
          (isText(int_, "0") || (int_.length > 0 && int_[0] !== ch("0"))) &&
          (rest.length === 0 ||
            (rest.length >= 1 && (rest[0] === ch("e") || rest[0] === ch("E"))) ||
            (rest.length >= 2 && rest[0] === ch(".") && rest[1] >= ch("0") && rest[1] <= ch("9"))) &&
          !containsChar(rest, ch("_"))
        ))
          return false;
        break;
      }
      case DataKind.EArray: {
        const array = data.value;
        pending.add(vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items));
        break;
      }
      case DataKind.EObject: {
        const object = data.value;
        for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties)) {
          const key = prop.key;
          const exprs: Lasting<Expr[]> = key !== null ? [key] : [];
          const expr = prop.value;
          const exprs2: Lasting<Expr[]> = expr !== null ? [expr] : [];
          for (const expr of exprs) pending.push(expr);
          for (const item of exprs2) pending.push(item);
        }
        break;
      }
    }
  }
  return true;
}

/** Splices out an array element or removes a property. Returns true if anything was removed. */
function pmPkgCommandDeleteInContainer(container: Ref<Expr>, path: Lasting<Segment[]>): boolean {
  if (path.length < 1) return false;
  const segment = path[0];
  const rest = subarray(path, 1);
  const name = segment.name;
  if (segment.isAppend()) {
    errGeneric("Empty brackets are not valid syntax for deleting values.");
    exit(1);
  }
  const ref = new Ref<Data>(container.value.data);
  const array = dataEArrayMut(ref);
  container.value = container.value.withData(ref.value);
  let expr: Expr;
  if (array !== null) {
    const index = parseDecimal<usize>(name, usizeTryFromTryFrom, usizeTryFromWide);
    if (!(index !== null && index < array.items.length)) return false;
    if (rest.length === 0) {
      array.items.remove(index);
      return true;
    }
    expr = array.items.room[index];
  } else {
    if (rest.length === 0) return pmPkgCommandRemoveProperty(container, name);
    const child = container.value.get(name);
    if (child === null) return false;
    expr = child;
  }
  let child = expr;
  const ref2 = new Ref<Expr>(child);
  const deleteInContainer2 = pmPkgCommandDeleteInContainer(ref2, rest);
  child = ref2.value;
  return deleteInContainer2;
}

function pmPkgCommandRemoveProperty(obj: Ref<Expr>, key: Bytes): boolean {
  if (obj.value.data.kind !== DataKind.EObject) return false;
  const oldLen = storeRefAsPtr<EObject>(getValueOfData(obj.value.data))!.properties.length;
  storeRefAsPtr<EObject>(getValueOfData(obj.value.data))!.properties.retain(prop => {
    const k = prop.key;
    return !(
      k !== null &&
      holdsFor(k.data, data => data.kind === DataKind.EString && isSame(storeRefAsPtr<Pinned<EString>>(data.value)!.data, key))
    );
  });
  return storeRefAsPtr<EObject>(getValueOfData(obj.value.data))!.properties.length !== oldLen;
}

function pmPkgCommandSavePackageJson(root: Expr, pkg: Pinned<PackageJson>, dryRun: boolean): void {
  const preserveNewline = pkg.contents.length > 0 && pkg.contents[pkg.contents.length - 1] === 10;
  const bufferWriter = pinned(BufferWriter.init());
  bufferWriter.buffer.list.reserve(pkg.contents.length + 1);
  bufferWriter.appendNewline = preserveNewline;
  const writer = pinned(Writer.init(bufferWriter));
  const result = printJson(writer, root, pkg.source(), new PrintJsonOptions(pkg.indentation, null, false));
  if (result instanceof ThrownJsPrinterErrorError) {
    errGeneric("Failed to serialize package.json: {s}", [jsPrinterErrorErrorName(result.error)]);
    exit(1);
  }
  const content = writer.ctx.writtenWithoutTrailingZero();
  if (dryRun) {
    let result: true | ThrownErrorError;
    try {
      coreOutputWriter().writeAll(content);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    if (!preserveNewline) {
      let result: true | ThrownErrorError;
      try {
        coreOutputWriter().writeAll(letters("\n"));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
    }
    flush();
    return;
  }
  const pathZ = zBoxFromBytes(pkg.path);
  const result2 = failureOf(() => File.writeFileFd(fdCwd(), zBoxAsZstr(pathZ), content), ThrownSysErrorError);
  if (result2 instanceof ThrownSysErrorError) {
    errGeneric("Failed to write package.json: {s}", [asUtf8(result2.error.getName())]);
    exit(1);
  }
}
