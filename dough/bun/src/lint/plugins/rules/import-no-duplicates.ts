"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, chunkByList, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, containsChar, indexOfCharUsize, rsplitOnceChar, split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import {
  containsJsLineBreak,
  jsWhitespaceLen,
  trimJsWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceUnstableByKey, sortSliceUnstable_U8sAndU8s } from "../../../collections/index-sort.ts";
import { smallVecU8sAndU8ss2Cmp, u32AndU8AndU8sAndU32CmpOrd2 } from "../../../common/answers.ts";
import { OfBytes4, OfVecBytesAndBytes } from "../../../common/manuals.ts";
import { type Import, ImportSpec, Prop } from "../../ast/decl.ts";
import { type Iter as AstIter, body, settings, slice, span as astSpan } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { ImportAttributes } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerInsertBefore2, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBool, objectBoolOr, optionsObject } from "../../options.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { getLoadedModule, inHashOrder, isWaitingForModules, requestedModules } from "../../oxlint/module-record.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { ResolvedKind, Resolvers } from "../import-resolve.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { type Tokens, type TokensToken, commentsAfter, commentsBefore, commentsIn, tokenBefore, tokensIn } from "../../tokens/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid repeated import of the same module in multiple places. */
export class NoDuplicates implements Value {
  constructor(
    readonly preferInline: boolean,
    readonly considerQueryString: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-duplicates", Kind.Problem).withFixable(Fixable.Code).getNeedsModules().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoDuplicates {
    const options2 = optionsObject(options, 0);
    return new NoDuplicates(
      objectBool(options2, "preferInline") ?? objectBool(options2, "prefer-inline") ?? false,
      objectBoolOr(options2, "considerQueryString", false),
    );
  }

  start(file: File): true | null {
    // oxlint only checks the top level, and uses its module records.
    if (file.language.isOxlint) {
      let isWaitingForModules2 = !isWaitingForModules(file);
      if (isWaitingForModules2) {
        const iterator = body(file).iter();
        let found: Import | null = null;
        let count = 0;
        for (const stmt of body(file).each(Stmt)) {
          const kind = stmt.kind();
          const import2 = kind.kind === StmtKindTag.Import ? kind.value : null;
          if (import2 === null) continue;
          if (!(count++ >= 1)) continue;
          found = import2;
          break;
        }
        isWaitingForModules2 = found !== null;
      }
      return isWaitingForModules2 ? true : null;
    }
    file.stmtsOf(StmtTag.Import);
    const stmtsOf = file.stmtsOf(StmtTag.Import);
    let found: Stmt | null = null;
    let count = 0;
    for (const item of stmtsOf) {
      const fromRaw = Stmt.fromRaw(file, item);
      if (!(count++ >= 1)) continue;
      found = fromRaw;
      break;
    }
    return found !== null ? true : null;
  }

  finish(cx: Pinned<Cx<NoDuplicates>>): void {
    const file = cx.base.file;
    if (!file.language.isOxlint) {
      this.checkResolved(cx);
      return;
    }
    const bySpecifier = pinned(HashMap.default2<Name, Pinned<Vec<Import>>, typeof OfNameName>(OfNameName));
    for (const stmt of body(file).each(Stmt)) {
      const kind = stmt.kind();
      const import_ = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (import_ === null) continue;
      const imports = bySpecifier.getOrInsertWith(import_.spec(), () => new Vec<Import>(64));
      imports.push(import_);
    }
    // Groups the imports by resolved file, or by specifier if it doesn't resolve. Only specifiers that are adjacent
    // in oxlint's hash map end up in one group.
    const groups = pinned(new Vec<Pinned<Vec<Import>>>());
    let previousKey: Cow<Bytes, Pinned<Buf>> | null = null;
    const all = inHashOrder(pinned(requestedModules(file))).all();
    for (const [specifier] of all) {
      const source = specifier.bytes();
      const loadedModule = getLoadedModule(file, source);
      const resolvedAbsolutePath = loadedModule !== null ? loadedModule.path() : source;
      const query = indexOfCharUsize(source, ch("?"));
      const groupingKey: Cow<Bytes, Pinned<Buf>> = query !== null && this.considerQueryString
        ? { kind: CowKind.Owned, value: pinned(concat(resolvedAbsolutePath, query <= source.length ? cut(source, query) : NOTHING)) }
        : { kind: CowKind.Borrowed, value: resolvedAbsolutePath };
      if (!(previousKey !== null && isSame(cowDeref_U8s(previousKey), cowDeref_U8s(groupingKey)))) groups.push(new Vec<Import>());
      const last = groups.length - 1;
      const group = groups.length > 0 ? groups.room[last] : null;
      const eq2 = bySpecifier.find(specifier);
      if (group !== null && eq2 !== null) {
        const imports = bySpecifier.rows.values.room[eq2];
        group.add(imports.all());
      }
      previousKey = groupingKey as Cow<Bytes, Pinned<Buf>> | null;
    }
    for (const group of groups.all()) {
      if (group.length <= 1) continue;
      if (group.all().every(x => pinned(attributesOf(x)).length === 0)) {
        this.checkGroup(group.all(), cx);
        continue;
      }
      // The same file with different attributes is a different module.
      const attributeGroups = pinned(
        HashMap.default2<Pinned<Vec<[Bytes, Bytes]>>, Pinned<Vec<Import>>, typeof OfVecBytesAndBytes>(OfVecBytesAndBytes),
      );
      for (const import_ of group.all()) {
        const imports = attributeGroups.getOrInsertWith(attributesOf(import_), () => new Vec<Import>(64));
        imports.push(import_);
      }
      // oxlint sorts them by attributes.
      const iterator = pinned(attributeGroups.iter<Pinned<Vec<Import>>, Pinned<Vec<Import>>>());
      const all = pinned(new Vec<[Pinned<Vec<[Bytes, Bytes]>>, Pinned<Vec<Import>>]>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next[1].length <= 1) continue;
        all.push(next);
      }
      sortSliceUnstableByKey<[Pinned<Vec<[Bytes, Bytes]>>, Pinned<Vec<Import>>], Pinned<Vec<[Bytes, Bytes]>>>(
        all.all(),
        it => it[0],
        smallVecU8sAndU8ss2Cmp,
      );
      const bytess = all.all();
      for (const [, group] of bytess) this.checkGroup(group.all(), cx);
    }
  }

  resolver(resolvers: Pinned<Resolvers>, file: File, source: Bytes): Cow<Bytes, Pinned<Buf>> {
    // `/^([^?]*)\?(.*)$/`
    const onceChar = splitOnceChar(source, ch("?"));
    const parts = onceChar !== null && !containsJsLineBreak(onceChar[1]) ? onceChar : null;
    if (parts !== null && this.considerQueryString) {
      const [path, query] = parts;
      const resolve = resolvers.resolve(file, path, false);
      const cow: Cow<Bytes, Pinned<Buf>> = resolve.kind === ResolvedKind.File
        ? { kind: CowKind.Owned, value: resolve.value }
        : { kind: CowKind.Borrowed, value: path };
      return { kind: CowKind.Owned, value: pinned(concat(cowDeref_U8s(cow), letters("?"), query)) };
    }
    const resolve = resolvers.resolve(file, source, false);
    const cow: Cow<Bytes, Pinned<Buf>> = resolve.kind === ResolvedKind.File
      ? { kind: CowKind.Owned, value: resolve.value }
      : { kind: CowKind.Borrowed, value: source };
    return cow;
  }

  /** upstream's `getImportMap`: `imported`, `nsImported`, `defaultTypesImported`, `namedTypesImported`. */
  importMap(import_: Import): u8 {
    if (!this.preferInline && import_.isTypeOnly()) {
      if (import_.default() !== null) return 2;
      return 3;
    }
    if (!this.preferInline && import_.named().some(ImportSpec, importSpec => importSpec.isTypeOnly())) return 3;
    return bitOf(import_.namespace() !== null);
  }

  /**
   * The plugin's version: groups the imports of each block, at any depth, by `importMap` and by what its resolvers
   * return.
   */
  checkResolved(cx: Pinned<Cx<NoDuplicates>>): void {
    const file = cx.base.file;
    const resolvers = Resolvers.of(settings(file));
    if (resolvers === null) return;
    const resolved = pinned(HashMap.default2<Name, Cow<Bytes, Pinned<Buf>>, typeof OfNameName>(OfNameName));
    for (const item of file.stmtsOf(StmtTag.Import)) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      const import2 = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (import2 === null) continue;
      const specifier = import2.spec();
      resolved.findOrInsertWith(specifier, () => this.resolver(resolvers, file, specifier.bytes()));
    }
    const stmtsOf = file.stmtsOf(StmtTag.Import);
    const keyed = pinned(new Vec<[u32, u8, Bytes, Import]>());
    for (const item of stmtsOf) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      const import2 = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (import2 === null) continue;
      const f = (it: Import): [u32, u8, Bytes, Import] | null => {
        const parent = it.stmt().parent();
        const block = parent.kind === NodeKind.File ? 0xffffffff : nodeSpan(parent).start;
        const importMap = this.importMap(it);
        const result = it.spec();
        const eq2 = resolved.find(result);
        if (eq2 === null) return null;
        return [block, importMap, cowDeref_U8s(resolved.rows.values.room[eq2]), it];
      };
      const f2 = f(import2);
      if (f2 === null) continue;
      keyed.push(f2);
    }
    sortSliceUnstableByKey<[u32, u8, Bytes, Import], [u32, u8, Bytes, u32]>(
      keyed.all(),
      it => [it[0], it[1], it[2], it[3].span().start],
      u32AndU8AndU8sAndU32CmpOrd2,
    );
    for (const group of chunkByList(keyed.all(), (a, b) => a[0] === b[0] && a[1] === b[1] && isSame(a[2], b[2]))) {
      if (group.length >= 2) {
        const module = group[0][2];
        const imports = pinned(new Vec<Import>(64));
        imports.reserve(group.length);
        for (const item of group) imports.push(item[3]);
        this.checkDuplicates(imports.all(), module, cx);
      }
    }
  }

  checkGroup(group: Lasting<Import[]>, cx: Pinned<Cx<NoDuplicates>>): void {
    // [values, plus named types with `preferInline`; named types; namespaces; default-imported types]
    const imports: [Pinned<Vec<Import>>, Pinned<Vec<Import>>, Pinned<Vec<Import>>, Pinned<Vec<Import>>] = [
      pinned(new Vec<Import>(64)),
      pinned(new Vec<Import>(64)),
      pinned(new Vec<Import>(64)),
      pinned(new Vec<Import>(64)),
    ];
    const importEntriesMaps: Lasting<Pinned<Vec<Import>>[]> = [imports[0], imports[1], imports[2], imports[3]];
    // A side-effect import and an `import type` can't be merged with each other, but either can merge into a value
    // import.
    const key0SideEffectImports = pinned(new Vec<Import>(64));
    const key0TypeOnlyImports = pinned(new Vec<Import>(64));
    let key0HasRuntimeSpecifiers: boolean = false;
    for (const import_ of group) {
      const ident = import_.default();
      const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
      const namespace = import_.namespace();
      const importImportNames: Lasting<ImportImportName[]> =
        namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
      const iterator: Pinned<AstIter<ImportSpec>> = import_.named().iter();
      const vec = pinned(new Vec<ImportEntry>());
      for (const item of all) vec.push(new ImportEntry(import_, item));
      for (const importImportName of importImportNames) vec.push(new ImportEntry(import_, importImportName));
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        vec.push(new ImportEntry(import_, { kind: ImportImportNameKind.Name, value: next }));
      }
      let left: Lasting<ImportEntry[]> = vec.all();
      let first: usize | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const entry = left2[0];
        const importName = entry.importName;
        const isType = entry.isType();
        first =
          importName.kind === ImportImportNameKind.NamespaceObject
            ? 2
            : importName.kind === ImportImportNameKind.Name && isType
              ? bitOf(!this.preferInline)
              : importName.kind === ImportImportNameKind.Default && isType
                ? 3
                : 0;
        break;
      }
      let isInKey: boolean;
      if (first === null) {
        const key = bitOf(import_.isTypeOnly() && !this.preferInline);
        if (key < 4) {
          const imports = importEntriesMaps[key];
          imports.push(import_);
        }
        if (key === 0 && !import_.isTypeOnly()) {
          key0SideEffectImports.push(import_);
          continue;
        }
        isInKey = key === 0;
      } else {
        const isPushed: Lasting<boolean[]> = [false, false, false, false];
        for (const key of [first] as const) {
          if (key < 4 && !isPushed[key]) {
            isPushed[key] = true;
            if (key < 4) {
              const imports = importEntriesMaps[key];
              imports.push(import_);
            }
          }
        }
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const key = left2[0];
          const importName = key.importName;
          const isType = key.isType();
          const importNameKey =
            importName.kind === ImportImportNameKind.NamespaceObject
              ? 2
              : importName.kind === ImportImportNameKind.Name && isType
                ? bitOf(!this.preferInline)
                : importName.kind === ImportImportNameKind.Default && isType
                  ? 3
                  : 0;
          if (importNameKey < 4 && !isPushed[importNameKey]) {
            isPushed[importNameKey] = true;
            if (importNameKey < 4) {
              const imports = importEntriesMaps[importNameKey];
              imports.push(import_);
            }
          }
        }
        isInKey = isPushed[0];
      }
      if (isInKey && import_.isTypeOnly()) key0TypeOnlyImports.push(import_);
      else if (isInKey) key0HasRuntimeSpecifiers = true;
    }
    const key = importEntriesMaps[0];
    const others = importEntriesMaps[1];
    const importEntriesMapsOthers = importEntriesMaps[2];
    const others2 = importEntriesMaps[3];
    if (key0HasRuntimeSpecifiers) {
      this.checkDuplicates(key.all(), null, cx);
    } else {
      this.checkDuplicates(key0SideEffectImports.all(), null, cx);
      this.checkDuplicates(key0TypeOnlyImports.all(), null, cx);
    }
    const all: Lasting<Pinned<Vec<Import>>[]> = [others, importEntriesMapsOthers, others2];
    for (const imports of [others, importEntriesMapsOthers, others2] as const) this.checkDuplicates(imports.all(), null, cx);
  }

  /** `module`: the plugin's name for the module in the message. `null` for oxlint. */
  checkDuplicates(imports: Lasting<Import[]>, module: Bytes | null, cx: Pinned<Cx<NoDuplicates>>): void {
    if (imports.length < 2) return;
    const first = imports[0];
    const firstSpecSpan = first.specSpan();
    if (firstSpecSpan === null) return;
    const isOxlint = module === null;
    const fix = (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => mergeImportsFix(fixer, this.preferInline, isOxlint, imports);
    // The plugin reports every import. oxlint reports the first, with a label on each of the others.
    if (module !== null) {
      cx.report(firstSpecSpan, IMPORTED_MULTIPLE_TIMES).data<Pinned<Buf>>("module", Buf.of(module)).fix(fix).drop();
      for (let i = 1; i < imports.length; i++) {
        const other = imports[i].specSpan();
        if (other === null) continue;
        cx.report(other, IMPORTED_MULTIPLE_TIMES).data<Pinned<Buf>>("module", Buf.of(module)).drop();
      }
      return;
    }
    let moduleName = slice(cx.base.file, firstSpecSpan);
    const all = "'\"";
    for (let i = 0; i < 2; i++) {
      const quote = all.charCodeAt(i);
      let count = 0;
      for (const item of moduleName) {
        if (item !== quote) break;
        count++;
      }
      moduleName = count <= moduleName.length ? cut(moduleName, count) : NOTHING;
      const x = moduleName.length;
      let count2 = 0;
      for (let i2 = moduleName.length - 1; i2 >= 0; i2--) {
        if (moduleName[i2] !== quote) break;
        count2++;
      }
      const end = x - count2;
      moduleName = end <= moduleName.length ? cut(moduleName, 0, end) : NOTHING;
    }
    const message = moduleName.length > 16 ? MODULES : MODULE;
    const report = pinned(cx.report(firstSpecSpan, message).data<Bytes>("module_name", moduleName));
    const report2 = pinned(report.firstLabel_2("It is first imported here"));
    const report3 = pinned(report2.helpString("Merge these imports into a single import statement"));
    let sum = report3;
    for (let i = 1; i < imports.length; i++) {
      const other = imports[i].specSpan();
      if (other === null) continue;
      const f = (report: Pinned<Report>, other: Span): Pinned<Report> => {
        return pinned(report.label(other, ""));
      };
      sum = f(sum, other);
    }
    sum.fix(fix).drop();
  }
}

const IMPORTED_MULTIPLE_TIMES: Message = Message.new("", "'{{module}}' imported multiple times.");

const MODULE: Message = Message.new("", "Module '{{module_name}}' is imported more than once in this file");

const MODULES: Message = Message.new("", "Modules should not be imported multiple times in the same file");

function attributesOf(import_: Import): Vec<[Bytes, Bytes]> {
  const attributes = import_.attributes();
  const all: Lasting<ImportAttributes[]> = attributes !== null ? [attributes] : [];
  const attributes2 = pinned(new Vec<[Bytes, Bytes]>(64));
  for (const part of all) {
    for (const it of part.entries().each(Prop)) {
      const key = it.key();
      const name2 = key !== null ? key.getName() : null;
      const bytes = name2 !== null ? name2.bytes() : NOTHING;
      const expr = it.value();
      const name = expr !== null ? expr.asString() : null;
      attributes2.push([bytes, name !== null ? name.bytes() : NOTHING]);
    }
  }
  sortSliceUnstable_U8sAndU8s(attributes2.all());
  return attributes2.moved();
}

/** Finds the next two `\n` after an offset. Caches the last answer, since the next query is often about the same line. */
class NextNewlines implements Value {
  constructor(
    readonly from: u32,
    /** `null` before the first query. An inner `null` means there's no such `\n`. */
    readonly found: [u32 | null, u32 | null] | null,
  ) {}

  withFrom(value: u32): NextNewlines {
    "use inline";
    return new NextNewlines(value, this.found);
  }

  withFound(value: [u32 | null, u32 | null] | null): NextNewlines {
    "use inline";
    return new NextNewlines(this.from, value);
  }

  static default(): NextNewlines {
    return new NextNewlines(0, null);
  }
}

function nextNewlinesAfter(self: Ref<NextNewlines>, file: File, from: u32): [u32 | null, u32 | null] {
  const found = self.value.found;
  if (found !== null) {
    const first = found[0];
    if (self.value.from <= from && (first === null || from <= first)) return found;
  }
  const f = (from2: u32): u32 | null => {
    if (from2 > file.hir.text.length) return null;
    const index = indexOfCharUsize(cut(file.hir.text, from2), 10);
    if (index === null) return null;
    return (from2 + (index >>> 0)) >>> 0;
  };
  const first = f(from);
  let x: u32 | null;
  if (first !== null) {
    const f2 = (from2: u32): u32 | null => {
      if (from2 > file.hir.text.length) return null;
      const index = indexOfCharUsize(cut(file.hir.text, from2), 10);
      if (index === null) return null;
      return (from2 + (index >>> 0)) >>> 0;
    };
    x = f2((first + 1) >>> 0);
  } else {
    x = null;
  }
  self.value = self.value.withFrom(from);
  self.value = self.value.withFound([first, x]);
  return [first, x];
}

/** Returns the offset of the first `brace` in `within`. oxlint searches the text, so a brace inside a string counts. */
function findBrace(file: File, within: Span, brace: string, isOxlint: boolean): u32 | null {
  if (isOxlint) return findNextTokenWithin(file, within, bytesNear(brace));
  const iterator = pinned(tokensIn(file, within));
  let found: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isPunctuator(brace)) {
      found = next;
      break;
    }
  }
  return found !== null ? found.raw.start : null;
}

function bracePosition(decl: Import, brace: string, isOxlint: boolean): u32 | null {
  return findBrace(decl.stmt().file, decl.span(), brace, isOxlint);
}

/** `newlines`: one cache for queries about the comments before the imports, one for the ends of the imports. */
function hasProblematicComments(decl: Import, given: Ref<[NextNewlines, NextNewlines]>, isOxlint: boolean): boolean {
  const file = decl.stmt().file;
  const span = decl.span();
  // The plugin checks the comments directly next to the import. oxlint checks the closest ones, whatever is in
  // between.
  let before: Pinned<Tokens>;
  let after2: Pinned<Tokens>;
  if (isOxlint) {
    before = pinned(commentsIn(file, Span.before(0, span)));
    after2 = pinned(commentsIn(file, Span.new(span.end, astSpan(file).end)));
  } else {
    before = pinned(commentsBefore(file, span));
    after2 = pinned(commentsAfter(file, span));
  }
  // A comment before the import with at most one `\n` in between. The plugin counts lines instead.
  const nextBack = before.nextBack();
  const commentBefore = nextBack !== null && (!isOxlint || !startsWithText(nextBack.text(), "#!")) ? nextBack : null;
  if (commentBefore !== null) {
    if (isOxlint) {
      const ref = new Ref<NextNewlines>(given.value[0]);
      const result = nextNewlinesAfter(ref, file, commentBefore.raw.end);
      given.value = [ref.value, given.value[1]];
      const x = result[1];
      if (x === null || x >= span.start) return true;
    } else {
      if ((lineOf(file, commentBefore.raw.end) + 1) >>> 0 >= lineOf(file, span.start)) return true;
    }
  }
  // A comment after the import with no `\n` in between.
  const it = after2.next();
  if (it !== null) {
    if (isOxlint) {
      const ref = new Ref<NextNewlines>(given.value[1]);
      const result = nextNewlinesAfter(ref, file, span.end);
      given.value = [given.value[0], ref.value];
      const x = result[0];
      if (x === null || x >= it.raw.start) return true;
    } else {
      if (lineOf(file, it.raw.start) === lineOf(file, span.end)) return true;
    }
  }
  const position = bracePosition(decl, "{", isOxlint);
  const declBracePosition = bracePosition(decl, "}", isOxlint);
  const braces: [u32, u32] | null = position !== null && declBracePosition !== null ? [position, declBracePosition] : null;
  const iterator = pinned(commentsIn(file, span));
  let found: boolean = false;
  for (let it: TokensToken | null = iterator.next(); it !== null; it = iterator.next()) {
    if (braces === null || it.raw.end <= braces[0] || it.raw.start >= braces[1]) {
      found = true;
      break;
    }
  }
  return found;
}

class MergeSpecifier implements Value {
  constructor(
    readonly decl: Import,
    /** The text between the braces. */
    readonly identifiers: Bytes,
  ) {}
}

/** upstream's `getFix` */
function mergeImportsFix(fixer: File, preferInline: boolean, isOxlint: boolean, decls: Lasting<Import[]>): Pinned<Vec<Pinned<Fix>>> | null {
  "use cold";
  if (decls.length === 0) return null;
  const first = decls[0];
  const rest = subarray(decls, 1);
  let newlines: [NextNewlines, NextNewlines] = [NextNewlines.default(), NextNewlines.default()];
  // oxlint only merges imports with the same written specifier and without attributes.
  if (
    (isOxlint && decls.some(x => !x.spec().eq2(first.spec()) || x.attributes() !== null || x.phase() !== null)) ||
    first.namespace() !== null
  )
    return null;
  const ref = new Ref<[NextNewlines, NextNewlines]>(newlines);
  const result = hasProblematicComments(first, ref, isOxlint);
  newlines = ref.value;
  if (result) return null;
  let left = decls;
  let defaultName2: Name | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const ident = left2[0].default();
    if (ident === null) continue;
    defaultName2 = ident.name;
    break;
  }
  let holds: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const ident = left2[0].default();
    if (ident === null) continue;
    if (!(defaultName2 !== null && defaultName2.eq2(ident.name))) {
      holds = true;
      break;
    }
  }
  if (holds) return null;
  const specifiers = pinned(new Vec<MergeSpecifier>());
  const unnecessary = pinned(new Vec<Import>(64));
  for (const decl of rest) {
    if (decl.namespace() !== null) continue;
    const ref = new Ref<[NextNewlines, NextNewlines]>(newlines);
    const problematicComments = hasProblematicComments(decl, ref, isOxlint);
    newlines = ref.value;
    if (problematicComments) continue;
    const open = bracePosition(decl, "{", isOxlint);
    const close = bracePosition(decl, "}", isOxlint);
    if (open !== null && close !== null) specifiers.push(new MergeSpecifier(decl, slice(fixer, Span.new((open + 1) >>> 0, close))));
    else if (!(open !== null && close !== null) && decl.named().isEmpty(ImportSpec)) unnecessary.push(decl);
  }
  const shouldAddDefault = defaultName2 !== null && first.default() === null ? defaultName2 : null;
  const shouldAddSpecifiers = specifiers.length !== 0;
  if (shouldAddDefault === null && !shouldAddSpecifiers && unnecessary.length === 0) return null;
  const firstSpan = first.span();
  const openBrace = bracePosition(first, "{", isOxlint);
  let braces: [u32, u32] | null;
  if (openBrace !== null) {
    const f = (open: u32): [u32, u32] | null => {
      const x = findBrace(fixer, Span.new((open + 1) >>> 0, firstSpan.end), "}", isOxlint);
      if (x === null) return null;
      return [open, x];
    };
    braces = f(openBrace);
  } else {
    braces = null;
  }
  const hasOpenBrace = openBrace !== null;
  const importKeywordEnd = Span.empty((firstSpan.start + ("import".length >>> 0)) >>> 0);
  const firstIsEmpty = first.named().isEmpty(ImportSpec);
  const firstBraceContent = braces !== null ? slice(fixer, Span.new((braces[0] + 1) >>> 0, braces[1])) : NOTHING;
  // oxlint checks the text, so a comment after the `,` hides it.
  let firstHasTrailingComma: boolean;
  if (isOxlint) {
    firstHasTrailingComma = !firstIsEmpty && endsWithText(trimJsWhitespaceEnd(firstBraceContent), ",");
  } else if (!isOxlint && braces !== null) {
    const close = braces[1];
    firstHasTrailingComma = tokenBefore(fixer, Span.empty(close))?.isPunctuator(",") === true;
  } else {
    firstHasTrailingComma = false;
  }
  const existing = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  if (!firstIsEmpty) {
    const iterator = split(firstBraceContent, letters(","));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const value = trimJsWhitespace(next);
      existing.insert(value);
    }
  }
  // oxlint also does this when merging types with values.
  const shouldInlineTypeImports = preferInline || (isOxlint && (!first.isTypeOnly() || specifiers.all().some(x => !x.decl.isTypeOnly())));
  const needsComma = !firstHasTrailingComma && !firstIsEmpty;
  const specifiersText = pinned(buildSpecifiersText(specifiers.all(), existing, needsComma, shouldInlineTypeImports, isOxlint));
  const fixes = pinned(roomy<Pinned<Fix>>(decls.length + 1));
  if (shouldAddSpecifiers && shouldInlineTypeImports && first.isTypeOnly()) {
    const typeStart = findNextTokenWithin(fixer, firstSpan, letters("type"));
    if (typeStart !== null) {
      const typeEnd = (typeStart + 4) >>> 0;
      // The plugin also removes the character after it, whatever it is.
      let after: u32;
      done3: {
        if (typeEnd <= fixer.hir.text.length) {
          const tail = cut(fixer.hir.text, typeEnd);
          if (!isOxlint) {
            after = Math.max(jsWhitespaceLen(tail), 1) >>> 0;
            break done3;
          }
        }
        const tail = typeEnd <= fixer.hir.text.length ? cut(fixer.hir.text, typeEnd) : null;
        after = bitOf(tail !== null && startsWithText(tail, " "));
      }
      fixes.push(pinned(fixerRemove(fixer, Span.new(typeStart, (typeEnd + after) >>> 0))));
    }
    // The plugin works on tokens, so `a as b` is left as is and an imported `from` matches twice.
    if (isOxlint) {
      for (const importSpec of first.named().each(ImportSpec)) fixes.push(pinned(fixerInsertBefore2(fixer, importSpec, "type ")));
    } else {
      const iterator = pinned(tokensIn(fixer, firstSpan));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const bytes = next.value();
        if (!existing.has(bytes)) continue;
        fixes.push(pinned(fixerInsertBefore(fixer, next, "type ")));
      }
    }
  }
  const defaultName = shouldAddDefault !== null ? shouldAddDefault.bytes() : null;
  if (defaultName !== null && !hasOpenBrace && shouldAddSpecifiers) {
    const buffer = pinned(concat(letters(" {"), specifiersText.bytes(), letters("}")));
    fixes.push(
      fixerInsertBefore<Span, Pinned<Buf>>(
        fixer,
        importKeywordEnd,
        concat(letters(" "), defaultName, letters(","), buffer.bytes(), letters(" from")),
      ),
    );
  } else if (defaultName !== null && !hasOpenBrace) {
    fixes.push(fixerInsertBefore<Span, Pinned<Buf>>(fixer, importKeywordEnd, concat(letters(" "), defaultName, letters(" from"))));
  } else if (defaultName !== null && hasOpenBrace && braces !== null) {
    const [open, close] = braces;
    fixes.push(fixerInsertBefore<Span, Pinned<Buf>>(fixer, importKeywordEnd, concat(letters(" "), defaultName, letters(","))));
    if (shouldAddSpecifiers) fixes.push(mergeIntoBraces(fixer, Span.new((open + 1) >>> 0, close), specifiersText.bytes(), isOxlint));
  } else if (defaultName === null && !hasOpenBrace && shouldAddSpecifiers) {
    const firstDefault = first.default();
    if (firstDefault === null) {
      const buffer = pinned(concat(letters(" {"), specifiersText.bytes(), letters("}")));
      fixes.push(fixerInsertBefore<Span, Pinned<Buf>>(fixer, importKeywordEnd, concat(buffer.bytes(), letters(" from"))));
    } else {
      const buffer = pinned(concat(letters(" {"), specifiersText.bytes(), letters("}")));
      fixes.push(fixerInsertAfter<Ident, Pinned<Buf>>(fixer, firstDefault, concat(letters(","), buffer.bytes())));
    }
  } else if (defaultName === null && hasOpenBrace && braces !== null) {
    const [open, close] = braces;
    fixes.push(mergeIntoBraces(fixer, Span.new((open + 1) >>> 0, close), specifiersText.bytes(), isOxlint));
  }
  const all = specifiers.all();
  const imports = unnecessary.all();
  for (const item of all) {
    const span = item.decl.span();
    const at = span.end;
    const hasNewline = at < fixer.hir.text.length && fixer.hir.text[at] === 10;
    fixes.push(pinned(fixerRemove(fixer, Span.new(span.start, (span.end + bitOf(hasNewline)) >>> 0))));
  }
  for (const decl of imports) {
    const span = decl.span();
    const at = span.end;
    const hasNewline = at < fixer.hir.text.length && fixer.hir.text[at] === 10;
    fixes.push(pinned(fixerRemove(fixer, Span.new(span.start, (span.end + bitOf(hasNewline)) >>> 0))));
  }
  return fixes;
}

function buildSpecifiersText(
  specifiers: Lasting<MergeSpecifier[]>,
  existing: Pinned<HashSet<Bytes, typeof OfBytes4>>,
  needsComma: boolean,
  inlineTypeImports: boolean,
  isOxlint: boolean,
): Buf {
  const result = pinned(new Buf());
  for (const specifier of specifiers) {
    const start = result.length;
    const isEmpty = specifier.decl.named().isEmpty(ImportSpec);
    const iterator = split(specifier.identifiers, letters(","));
    for (let cur = iterator.iteratorNext(); cur !== null; cur = iterator.iteratorNext()) {
      const trimmed = trimJsWhitespace(cur);
      // The plugin treats an empty entry as a name too, the first time.
      if ((isOxlint && trimmed.length === 0) || !existing.insert(trimmed)) continue;
      // The first one follows the specifiers that are already there.
      if (result.length > start || (needsComma && !isEmpty && cur.length !== 0)) result.push(ch(","));
      const isType = inlineTypeImports && specifier.decl.isTypeOnly() && trimmed.length !== 0;
      if (isType) result.addShort(0x2065707974n, 5);
      // The plugin copies it with its surrounding whitespace.
      if (!isOxlint) {
        result.add(cur);
      } else if (endsWithLineComment(trimmed)) {
        result.add(trimmed);
        result.push(10);
      } else if (!isType && containsChar(cur, 10)) {
        result.add(stripLeadingInlineWhitespace(trimJsWhitespaceEnd(cur)));
      } else {
        result.add(trimmed);
      }
    }
    needsComma ||= !isEmpty;
  }
  return result.moved();
}

function endsWithLineComment(source: Bytes): boolean {
  const parts = rsplitOnceChar(source, 10);
  return contains(parts !== null ? parts[1] : source, letters("//"));
}

/** Strips leading whitespace, but not past the first line break. */
function stripLeadingInlineWhitespace(source: Bytes): Bytes {
  const parts = splitOnceChar(source, 10);
  const line = parts !== null ? parts[0] : source;
  const from = line.length - trimJsWhitespaceStart(line).length;
  return from <= source.length ? cut(source, from) : source;
}

/** `inside`: the span between the braces. */
function mergeIntoBraces(fixer: File, inside: Span, specifiersText: Bytes, isOxlint: boolean): Fix {
  const content = slice(fixer, inside);
  const close = inside.end;
  const from = trimJsWhitespaceEnd(content).length;
  const trailing = from <= content.length ? cut(content, from) : NOTHING;
  // The plugin inserts it right before the `}`.
  if (!isOxlint || (trailing.length === 0 && content.length !== 0))
    return fixerInsertBefore<Span, Bytes>(fixer, Span.empty(close), specifiersText);
  if (trailing.length === content.length) return fixerReplace<Span, Bytes>(fixer, inside, specifiersText);
  return fixerReplace<Span, Pinned<Buf>>(
    fixer,
    Span.new((close - (trailing.length >>> 0)) >>> 0, (close + 1) >>> 0),
    concat(specifiersText, trailing, letters("}")),
  );
}
