"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { stripPrefixOfText } from "../../../../rust/formatting.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, isSameSlice, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, letters, oneAt, subarray } from "dough";
import { INFOS, INFOS_AT_HAND, VERSIONS, WRITTEN_OTHERWISE, builtinKinds, builtinMembers, builtinNames } from "../../../ahead.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import { settings as astSettings } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { modules } from "../../modules.ts";
import { objectBoolOr, objectStrings, optionsGet, optionsObject } from "../../options.ts";
import { Range } from "./semver.ts";
import { type Member, type Part, TableRootsDataBuiltinAsTrace } from "./table.ts";
import { Message } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import {
  Mode,
  ReferenceKind,
  ReferenceTracker,
  TRACE_MAP_EMPTY_Unit,
  type Trace,
  TraceMap,
  TraceMapAsTrace,
  TrackedReference,
} from "../../utils/eslint-utils/reference-tracker.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, mentionBit } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../../sema/json.ts";

const GET_BUILTIN_MODULE_BIT: u32 = bitOfName("getBuiltinModule");
const META_BIT: u32 = bitOfName("meta");

/** The Node.js versions that added something, as parts of `data::VERSIONS`, latest first. */
export class Info implements Value {
  constructor(
    readonly supported: Part,
    readonly experimental: Part,
  ) {}
}

function versions(part: Part): Lasting<Bytes[]> {
  const [from, to]: [usize, usize] = part.range();
  return from <= to && to <= 450 ? subarray(VERSIONS, from, to) : [];
}

function versionsToString(versions: Lasting<Bytes[]>): string {
  let text: string = "";
  for (let index = 0; index < versions.length; index++) {
    const [a, b, c] = versions[index];
    const before = index === 0 ? "" : index === 1 ? " (backported: ^" : ", ^";
    text = text + `${before}${a}.${b}.${c}`;
  }
  if (versions.length > 1) text += utf8Of(ch(")"));
  return text;
}

const NOT_EXPERIMENTAL_TILL: Message = Message.new(
  "not-experimental-till",
  "The '{{name}}' is not an experimental feature until Node.js {{experimental}}. The configured version range is '{{version}}'.",
);

const NOT_SUPPORTED_TILL: Message = Message.new(
  "not-supported-till",
  "The '{{name}}' is still an experimental feature and is not supported until Node.js {{supported}}. The configured version range is '{{version}}'.",
);

const NOT_SUPPORTED_YET: Message = Message.new(
  "not-supported-yet",
  "The '{{name}}' is still an experimental feature The configured version range is '{{version}}'.",
);

function versionText(option: Json | null): Bytes | null {
  if (option === null) return null;
  const json = jsonGet(option, letters("version"));
  if (json === null) return null;
  const str = jsonAsStr(json);
  return str !== null && str.length !== 0 ? str : null;
}

/** `getVersionRange` */
export function versionRange(option: Json | null): Range | null {
  "use inline";
  const text = versionText(option);
  if (text === null) return null;
  return Range.parse(text);
}

/** `getConfiguredNodeVersion`'s result if nothing is configured. */
export const DEFAULT_NODE_VERSION: Bytes = bytesOf(">=16.0.0");

/**
 * `getConfiguredNodeVersion`, without the part that reads the rule's options. `parse` is `new Range(text)` and returns
 * `null` where that throws. Returns `null` where upstream falls back to `DEFAULT_NODE_VERSION`.
 */
export function configuredNodeVersionAs<T>(file: File, parse: (a: Bytes) => T | null): T | null {
  const settings = astSettings(file);
  for (const name of [letters("n"), letters("node")] as const) {
    const text = versionText(jsonGet(settings, name));
    const found = text !== null ? parse(text) : null;
    if (found !== null) return found;
  }
  const fileModules = modules(file);
  if (fileModules === null) return null;
  const package_ = fileModules.packageJson(file.path);
  if (package_ === null) return null;
  const json = jsonGet(package_, letters("engines"));
  let engines: Bytes | null;
  if (json !== null) {
    const f = (it: Json): Bytes | null => {
      const json = jsonGet(it, letters("node"));
      if (json === null) return null;
      return jsonAsStr(json);
    };
    engines = f(json);
  } else {
    engines = null;
  }
  const found = engines !== null ? parse(engines) : null;
  if (found !== null) return found;
  const json2 = jsonGet(package_, letters("devEngines"));
  if (json2 === null) return null;
  const runtime = jsonGet(json2, letters("runtime"));
  if (runtime === null) return null;
  const array = jsonAsArray(runtime);
  const entries: Lasting<Json[]> = array !== null ? array : [runtime];
  let node: Json | null = null;
  for (const entry of entries) {
    const json = jsonGet(entry, letters("name"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    if (bytes !== null && isText(bytes, "node")) {
      const json = jsonGet(entry, letters("version"));
      if ((json !== null ? jsonAsStr(json) : null) !== null) {
        node = entry;
        break;
      }
    }
  }
  if (node === null) return null;
  const json4 = jsonGet(node, letters("version"));
  if (json4 === null) return null;
  const str = jsonAsStr(json4);
  if (str === null) return null;
  return parse(str);
}

function isInRange(feature: Lasting<Bytes[]>, requested: Range): boolean {
  "use inline";
  const since = Range.since(feature);
  return since !== null && requested.isSubsetOf(since);
}

/** The messages to report for a given range of versions. */
class Unsupported implements Value {
  constructor(
    readonly version: Range,
    /** The message for each entry of `data::INFOS`, if it's reported. */
    readonly message: Pinned<Vec<Message | null>>,
  ) {}

  static new(version: Range, allowsExperimental: boolean): Unsupported {
    const message = pinned(new Vec<Message | null>());
    message.reserve(387);
    for (const item of INFOS) {
      const f = (info: Info): Message | null => {
        const supported = versions(info.supported);
        const experimental = versions(info.experimental);
        if (allowsExperimental) {
          if (isInRange(experimental, version)) return null;
          if (experimental.length !== 0) return NOT_EXPERIMENTAL_TILL;
        }
        if (isInRange(supported, version)) return null;
        return supported.length === 0 ? NOT_SUPPORTED_YET : NOT_SUPPORTED_TILL;
      };
      message.push(f(item));
    }
    return new Unsupported(version, message);
  }

  /** The message for a reference with this info. */
  messageOf(info: u16): Message | null {
    "use inline";
    return info < this.message.length ? this.message.room[info] : null;
  }

  isReported(member: Member): boolean {
    const all: Lasting<ReferenceKind[]> = [KINDS[0], KINDS[1], KINDS[2]];
    let left = vecOf(all).all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const info = member.info(left2[0], builtinKinds);
      if (info === null) continue;
      if (this.messageOf(info) !== null) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Adds the names of `member`'s direct and nested members that are reported. */
  addReported(member: Member, seen: Pinned<Vec<Lasting<Member[]>>>, names: Pinned<Vec<string>>): void {
    const members = member.members(builtinMembers);
    // Some members contain themselves.
    if (members.length === 0 || seen.all().some(x => isSameSlice(x, members))) return;
    seen.push(members);
    for (const member of members) {
      if (this.isReported(member)) {
        const name = member.getName(builtinNames);
        if (!names.all().includes(name)) names.push(member.getName(builtinNames));
      }
      this.addReported(member, seen, names);
    }
  }

  /** The entries of `members` that are reported or have a reported member. */
  filter(members: Part): Vec<Entry> {
    const all = members.members(builtinMembers);
    const vec = pinned(new Vec<Entry>());
    for (const item of all) {
      const reported = pinned(new Vec<string>());
      this.addReported(item, pinned(new Vec<Lasting<Member[]>>()), reported);
      const it = new Entry(
        /* member */ item,
        mentionBit(bytesNear(item.getName(builtinNames))),
        this.isReported(item),
        mappedList<string, u32>(reported.all(), item => mentionBit(bytesNear(item))),
      );
      if (!(it.isReported || it.reported.length !== 0)) continue;
      vec.push(it);
    }
    return vec.moved();
  }
}

const KINDS: [ReferenceKind, ReferenceKind, ReferenceKind] = [ReferenceKind.Read, ReferenceKind.Call, ReferenceKind.Construct];

/** A global variable or a module. */
class Entry implements Value {
  constructor(
    readonly member: Member,
    /** `mentionBit` of the name. */
    readonly bit: u32,
    /** True if a reference to it is reported. */
    readonly isReported: boolean,
    /** `mentionBit` of the names of its reported members. */
    readonly reported: Pinned<Vec<u32>>,
  ) {}
}

/**
 * The entries that the file mentions together with one of their reported members. Tracking references costs far more,
 * so it's only done for these.
 */
function mentionedIn(file: File, entries: Lasting<Entry[]>): Vec<Member> {
  "use inline";
  const all = pinned(new Vec<Member>());
  for (const entry of entries) {
    if (!isMentionedIn(file, entry)) continue;
    all.push(entry.member);
  }
  return all.moved();
}

function isMentionedIn(file: File, entry: Entry): boolean {
  // `export * from "os"` uses all of `os`.
  return (
    mentionsBit(file, entry.bit) &&
    (entry.isReported || file.hasStmts([StmtTag.ExportStar]) || entry.reported.all().some(x => mentionsBit(file, x)))
  );
}

/** A rule's options, and the tables derived from them. */
export class Builtins implements Value {
  constructor(
    readonly globals: Part,
    readonly modules: Part,
    readonly importMeta: Part,
    /** The `version` option, verbatim. */
    readonly version: Pinned<Buf> | null,
    readonly ignores: Inline<Pinned<Vec<Bytes>>>,
    readonly allowsExperimental: boolean,
    /** A cache of the tables per version range, keyed by the range's text. `null` if the text isn't a valid range. */
    readonly known: Inline<Lasting<([Bytes, Tables | null] | null)[]>, 8>,
  ) {}

  static new(options: Lasting<Json[]>, globals: Part, modules: Part, importMeta: Part): Builtins {
    const range = versionRange(optionsGet(options, 0));
    const version = range !== null ? range.raw : null;
    const list = mappedList<string, Bytes>(objectStrings(optionsObject(options, 0), "ignores").all(), item => bytesNear(item));
    return new Builtins(
      globals,
      modules,
      importMeta,
      version,
      /* ignores */ list.moved(),
      /* allowsExperimental */ objectBoolOr(optionsObject(options, 0), "allowExperimental", false),
      /* known */ [null, null, null, null, null, null, null, null],
    );
  }

  tables(this: Pinned<Builtins>, version: Range): Tables {
    const unsupported = Unsupported.new(version, this.allowsExperimental);
    const globals = pinned(unsupported.filter(this.globals));
    const modules = pinned(unsupported.filter(this.modules));
    const importMeta = pinned(unsupported.filter(this.importMeta));
    return new Tables(unsupported, globals, modules, importMeta);
  }

  /** The tables for the version range `text`, if it's a valid range. */
  tablesFor(this: Pinned<Builtins>, text: Bytes): Found | null {
    for (let i = 0; i < 8; i++) {
      if (this.known[i] === null) {
        const turn = beginOnce(addressOfElement(this.known, i));
        try {
          if (this.known[i] === null) {
            this.known[i] = null;
            const bytes = kept(text);
            const parse = Range.parse(text);
            this.known[i] = [bytes, parse !== null ? this.tables(parse) : null];
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      const [range, found] = this.known[i]!;
      if (isSame(range, text)) return found !== null ? { kind: FoundKind.Known, value: found } : null;
    }
    const parse = Range.parse(text);
    const x = parse !== null ? this.tables(parse) : null;
    return x !== null ? { kind: FoundKind.Own, value: boxed<Tables>(x) } : null;
  }

  /** Calls `then` with the tables for the file. */
  withTables(this: Pinned<Builtins>, file: File, then: (a: Tables) => void): void {
    const version = this.version;
    const found =
      version !== null
        ? this.tablesFor(version.bytes())
        : (configuredNodeVersionAs(file, text => this.tablesFor(text)) ?? this.tablesFor(DEFAULT_NODE_VERSION));
    if (found !== null && found.kind === FoundKind.Known) {
      const tables = found.value;
      then(tables);
      return;
    }
    if (found !== null && found.kind === FoundKind.Own) {
      const tables = found.value;
      then(tables.value);
    }
  }

  /** True if the file mentions something that can be reported. If not, the rule has nothing to do. */
  hasCandidates(this: Pinned<Builtins>, file: File): boolean {
    let hasCandidates2: boolean = false;
    this.withTables(file, tables => {
      const all = tables.globals.all();
      const tablesAll = tables.modules.all();
      const all2 = tables.importMeta.all();
      let found: boolean = false;
      outer: {
        for (const item of all) {
          if (isMentionedIn(file, item)) {
            found = true;
            break outer;
          }
        }
        for (const item of tablesAll) {
          if (isMentionedIn(file, item)) {
            found = true;
            break outer;
          }
        }
        for (const item of all2) {
          if (isMentionedIn(file, item)) {
            found = true;
            break outer;
          }
        }
      }
      hasCandidates2 = found;
    });
    return hasCandidates2;
  }

  /** `checkUnsupportedBuiltinReferences`. `prefix` is prepended to each path. */
  report<R>(
    this: Pinned<Builtins>,
    tables: Tables,
    prefix: Lasting<string[]>,
    references: Lasting<TrackedReference[]>,
    cx: Pinned<Cx<R>>,
  ): void {
    for (const reference of references) {
      const at = reference.info;
      const message = tables.unsupported.messageOf(reference.info);
      if (!(message !== null && at < 387)) continue;
      const info = INFOS_AT_HAND[at];
      const all = reference.path.all();
      const path = pinned(new Vec<string>());
      for (const item of prefix) path.push(item);
      for (const item of all) path.push(item);
      const name = path.all().join(".");
      const name2 = stripPrefixOfText(name, "node:") ?? name;
      if (this.ignores.all().some(x => isText(x, name2))) continue;
      let found: [u16, string] | null = null;
      for (const item of [WRITTEN_OTHERWISE[0]] as const) {
        if (item[0] === reference.info) {
          found = item;
          break;
        }
      }
      const supported = found !== null ? found[1] : versionsToString(versions(info.supported));
      const gone = pinned(
        cx
          .report(reference.span, message)
          .data("name", name2)
          .data("experimental", versionsToString(versions(info.experimental)))
          .data("supported", supported)
          .data<Pinned<Buf>>("version", tables.unsupported.version.raw.clone()),
      );
      gone.drop();
    }
  }

  /** `checkUnsupportedBuiltins`, and what `node-builtins` does about `import.meta`. */
  check<R>(this: Pinned<Builtins>, cx: Pinned<Cx<R>>): void {
    const file = cx.base.file;
    this.withTables(file, tables => {
      const tracker = ReferenceTracker.new(file).withMode(Mode.Legacy);
      const modules = pinned(mentionedIn(file, tables.modules.all()));
      if (modules.length !== 0) {
        const modules2: Trace = new TableRootsDataBuiltinAsTrace(modules);
        if (mentionsBit(file, REQUIRE_BIT)) this.report(tables, [], tracker.iterateCjsReferences(modules2).all(), cx);
        const bit = mentionsBit(file, GET_BUILTIN_MODULE_BIT);
        const getBuiltinModule = bit
          ? pinned(tracker.iterateGlobalReferences(new TraceMapAsTrace(boxed(GET_BUILTIN_MODULE))))
          : pinned(new Records<TrackedReference>());
        for (const item of getBuiltinModule.all()) {
          const node = item.expr();
          const call: Call | null = item.getCall();
          if (!(node !== null && call !== null)) continue;
          const expr: Expr | null = call.args().first(Expr);
          const key: Cow<Bytes, Pinned<Buf>> | null = expr !== null ? getStringIfConstant(expr, null) : null;
          if (key === null) continue;
          const trace = modules2.get(cowDeref_U8s(key));
          if (trace === null) continue;
          const [traceKey, next] = trace;
          const info = next.info(ReferenceKind.Read);
          if (info !== null) {
            const read = pinned(new TrackedReference(item.node, item.span, /* path */ new Vec<string>(64), ReferenceKind.Read, info));
            this.report(tables, [traceKey], oneAt(read), cx);
          }
          this.report(tables, [traceKey], tracker.iteratePropertyReferences(node, next).all(), cx);
        }
        this.report(tables, [], tracker.iterateEsmReferences(modules2).all(), cx);
      }
      const globals = pinned(mentionedIn(file, tables.globals.all()));
      if (globals.length !== 0)
        this.report(tables, [], tracker.iterateGlobalReferences(new TableRootsDataBuiltinAsTrace(globals)).all(), cx);
      const importMeta = mentionsBit(file, META_BIT) ? pinned(mentionedIn(file, tables.importMeta.all())) : pinned(new Vec<Member>());
      if (importMeta.length !== 0) {
        const tracker = ReferenceTracker.new(file);
        for (const item of file.exprsOf(ExprTag.ImportMeta)) {
          const e = groupedExpr(file, item);
          this.report(
            tables,
            ["import.meta"],
            tracker.iteratePropertyReferences(e, new TableRootsDataBuiltinAsTrace(importMeta)).all(),
            cx,
          );
        }
        return;
      }
    });
  }
}

/** The tables for a file, either from `Builtins.known` or built just for it. */
const enum FoundKind {
  Known,
  Own,
}
type Found = { readonly kind: FoundKind.Known; readonly value: Tables } | { readonly kind: FoundKind.Own; readonly value: Gc<Ref<Tables>> };

class Tables implements Value {
  constructor(
    readonly unsupported: Unsupported,
    readonly globals: Pinned<Vec<Entry>>,
    readonly modules: Pinned<Vec<Entry>>,
    readonly importMeta: Pinned<Vec<Entry>>,
  ) {}
}

const GET_BUILTIN_MODULE: TraceMap = TraceMap.new([["process", TraceMap.new([["getBuiltinModule", TRACE_MAP_EMPTY_Unit.withCall(true)]])]]);
