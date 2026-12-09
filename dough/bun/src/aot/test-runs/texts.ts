"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix, stripSuffixBytes, trimAsciiEnd } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { Pulled, Vec, mappedList, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { ImportTargets, ResolveInput, type ResolvedBuiltins, SourceDialect, resolveFile } from "../builtins/resolve.ts";
import { testRunner } from "../builtins/table/by-name.ts";
import { hostPlatform } from "../load/index.ts";
import { findModuleNamed } from "../load/runtime-modules.ts";
import { FileOfTestRun, importUsedNames } from "../load/test-runner-names.ts";
import { FoundInTexts, LeftOpenByText, leftOpenByTextCmp } from "./index.ts";
import { contains, containsChar, indexOf, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { BuiltinId, type RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, classData, findName, global, lookupEntry } from "../../codegen/aot-builtin-table.ts";
import { QUOTE_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { type Interner, type SemaAtom, atomIsSome } from "../../sema/atom.ts";
import { BindOptions, type BoundInInArena, DeclKind, ParentKind, symbolIdIsNone } from "../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingTag, RuntimeBindOptions, equalsBinding } from "../../sema/bind/runtime.ts";
import { fromArgument } from "../../sema/driver/host.ts";
import { type FileAnalysis, FileInputs, analyzeFile } from "../../sema/file-analysis.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../sema/fold.ts";
import { FoldInputs } from "../../sema/fold/define-trie.ts";
import { FoldOptions } from "../../sema/fold/inputs.ts";
import {
  BinOp,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_EXPORT,
  FileKind,
  PatKindTag,
  ThrownExprId,
  atomFrom,
  exprIdFrom,
  fileInTemplateTexts,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../../sema/hir/expr-flags.ts";
import {
  type ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  importSiteKindCmp,
} from "../../sema/import-sites.ts";
import { TextsOfFile } from "../../sema/import-sites/changed-files.ts";
import { JsxModeKind } from "../../sema/import-sites/jsx.ts";
import { DeclaredModuleType } from "../../sema/module-format.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { CompileParseOptions, parseForCompile } from "../../sema/parser/summarize/compile.ts";
import { parentDirectory } from "../../sema/resolve.ts";
import { type FinishedFile, TransformRequest, TreeChange } from "../../sema/resolve/code-host.ts";
import { JsxSettings, TranspileSettings } from "../../sema/resolve/code/config.ts";
import { Session } from "../../sema/session.ts";
import { sharedSortUnstable10, sharedSortUnstableByKey, sharedSortUnstable_VecU8AndVecU8 } from "../../sema/util.ts";

const VALUE_THAT_NOBODY_KNOWS: Bytes = bytesOf("valueThatNobodyKnows");

const LOOK_AT_CODE_IN_TEXTS_TABLE: Lasting<Bytes[]> = [VALUE_THAT_NOBODY_KNOWS, NOTHING, letters("0")];

const MAY_WRITE_ON_BUILTINS_TABLE: Lasting<Bytes[]> = [letters("++"), letters("--"), letters("__define")];

const MAY_WRITE_ON_BUILTINS_DELETE_ETC: Lasting<Bytes[]> = [letters("delete"), letters("Object"), letters("Reflect")];

const NAMES_MODULE_TABLE: Lasting<Bytes[]> = [letters("from"), letters("import("), letters("require(")];

const MAX_FOLDED_STRING_BYTES: usize = 0x100;

const PATH_OF_TEXT: Bytes = bytesOf("/text.ts");

const IMPORT_OF_NAMES_OF_TEST_RUNNER: Bytes = bytesOf('import { jest, spyOn, vi } from "bun:test";\n');

const MODULE_THAT_NOBODY_KNOWS: Bytes = bytesOf("?");

const WAYS_TO_TEST_RUNNER: Lasting<Bytes[]> = [
  letters("spyOn"),
  letters("mock"),
  letters("jest"),
  letters("vi"),
  letters("vitest"),
  letters("bun:test"),
  letters("Bun"),
  letters("globalThis"),
];

export function withoutExtension(path: Bytes): Bytes {
  const hasDot = (fromEnd: usize): boolean => path.length >= fromEnd && path[path.length - fromEnd] === ch(".");
  if (!hasDot(3) && !hasDot(4)) return path;
  let stem: Bytes | null = null;
  for (const item of EXTENSIONS) {
    const rest = stripSuffixBytes(path, item);
    if (rest !== null) {
      stem = rest;
      break;
    }
  }
  return stem ?? path;
}

const EXTENSIONS: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".js"),
  letters(".jsx"),
  letters(".mts"),
  letters(".mjs"),
  letters(".cts"),
  letters(".cjs"),
];

export function endsWithModuleInText(path: Bytes, written: Bytes): boolean {
  let tail = written;
  for (;;) {
    const rest = stripPrefix(tail, "../") ?? stripPrefix(tail, "./") ?? stripPrefix(tail, "/");
    if (rest === null) break;
    tail = rest;
  }
  const tail2 = withoutExtension(tail);
  const path2 = withoutExtension(path);
  const endsIn = (path: Bytes): boolean => {
    const folder = stripSuffixBytes(path, tail2);
    return folder !== null && (folder.length === 0 || endsWithText(folder, "/"));
  };
  return tail2.length !== 0 && (endsIn(path2) || isSomeAnd(stripSuffix(path2, "/index"), stripSuffix2 => endsIn(stripSuffix2)));
}

function namesModule(before: Bytes): boolean {
  "use inline";
  const before2 = trimEndOfCode(before);
  return NAMES_MODULE_TABLE.some(x => endsWith(before2, x));
}

function trimEndOfCode(code: Bytes): Bytes {
  let code2 = trimAsciiEnd(code);
  for (;;) {
    const inner = stripSuffix(code2, "*/");
    if (inner === null) break;
    const start = lastIndexOf(inner, letters("/*"));
    if (start === null) break;
    code2 = trimAsciiEnd(inner.subarray(0, start));
  }
  return code2;
}

class PlaceInCode implements Value {
  constructor(
    public string_: usize | null,
    public comment: u8 | null,
  ) {}

  static default(): Pinned<PlaceInCode> {
    return new PlaceInCode(null, null);
  }

  pass(this: Pinned<PlaceInCode>, text: Bytes, at: usize): void {
    while (at < text.length) {
      const byte = text[at];
      const { comment: x, string_: quote } = this;
      if (x !== null && x === ch("/") && byte === 10) {
        this.comment = null as u8 | null;
      } else if (x !== null && x === ch("*") && startsWithText(text.subarray(at), "*/")) {
        this.comment = null as u8 | null;
        at++;
      } else if (x === null) {
        if (x === null && quote !== null && byte === ch("\\")) {
          at++;
        } else if (x === null && quote !== null && (byte === text[quote] || byte === 10)) {
          this.string_ = null as usize | null;
        } else if (!(x === null && quote !== null)) {
          if (x === null && quote === null && (byte === 34 || byte === 39 || byte === 96)) {
            this.string_ = at;
          } else if (x === null && quote === null && (startsWithText(text.subarray(at), "//") || startsWithText(text.subarray(at), "/*"))) {
            this.comment = text[at + 1];
            at++;
          }
        }
      }
      at++;
    }
  }
}

function findEndOfString(parts: Lasting<Bytes[]>, quote: u8): [usize, usize] | null {
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    let at: usize = 0;
    while (at < part.length) {
      const byte = part[at];
      if (byte === ch("\\")) {
        at++;
      } else {
        if (byte === 10) return null;
        if (byte === quote) return [index, at];
      }
      at++;
    }
  }
  return null;
}

const enum StringsWithHoles {
  AreUnknown,
  HoldFiller,
}

function joinTexts(texts: Lasting<Bytes[]>, filler: Bytes, stringsWithHoles: StringsWithHoles): Buf {
  const text = pinned(new Buf());
  const place = PlaceInCode.default();
  let stringWithoutEnd: usize | null = null;
  let index: usize = 0;
  let start: usize = 0;
  while (index < texts.length) {
    const part = texts[index].subarray(start);
    const passed = text.length;
    text.add(part);
    index += 1;
    start = 0;
    if (index === texts.length) break;
    const module = (): Pinned<Buf> => {
      const buf = pinned(new Buf());
      for (const item of [letters('"'), MODULE_THAT_NOBODY_KNOWS, letters('"')] as const) buf.add(item);
      return buf;
    };
    if (stringsWithHoles === StringsWithHoles.AreUnknown) {
      place.pass(text.bytes(), passed);
      const open = place.string_;
      if (open !== null && place.string_ !== stringWithoutEnd) {
        const endOfString = findEndOfString(subarray(texts, index), text.room[open]);
        if (endOfString !== null) {
          const [partsPassed, end] = endOfString;
          text.truncate(open);
          place.string_ = null as usize | null;
          if (namesModule(text.bytes()) || endsWithText(trimEndOfCode(text.bytes()), "import")) {
            const buffer = module();
            text.add(buffer.bytes());
          } else {
            text.add(VALUE_THAT_NOBODY_KNOWS);
          }
          index += partsPassed;
          start = end + 1;
          continue;
        }
        stringWithoutEnd = place.string_;
      }
    }
    if (namesModule(part)) {
      const buffer = module();
      text.add(buffer.bytes());
    } else {
      text.add(filler);
    }
  }
  return text.moved();
}

function mayHoldCode(text: Bytes): boolean {
  "use inline";
  return mayHoldCodeTogether([text]);
}

function mayHoldCodeTogether(texts: Lasting<Bytes[]>): boolean {
  "use inline";
  const [one, other]: [boolean, boolean] = findMarksOfCode(texts);
  return one && other;
}

function findMarksOfCode(texts: Lasting<Bytes[]>): [boolean, boolean] {
  const some = (byte: u8): boolean => texts.some(x => containsChar(x, byte));
  const spells = (word: Bytes): boolean => texts.some(x => contains(x, word));
  return [some(ch(".")) || some(ch("[")) || spells(letters("bun:test")), some(ch("=")) || some(ch("(")) || spells(letters("delete "))];
}

function isPartOfName(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_") || byte === ch("$") || !isAsciiCode(byte);
}

function spellsName(text: Bytes, name: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const found = indexOf(text.subarray(from), name);
    if (found === null) break;
    const start = from + found;
    const end = from + found + name.length;
    const begins = start === 0 || !isPartOfName(text[start - 1]);
    const ends = end >= text.length || !isPartOfName(text[end]);
    if (begins && ends) return true;
    from = start + 1;
  }
  return false;
}

function mayReachTestRunner(texts: Lasting<Bytes[]>): boolean {
  "use inline";
  return texts.some(x => contains(x, letters("\\u")) || WAYS_TO_TEST_RUNNER.some(x2 => spellsName(x, x2)));
}

function mayWriteOnBuiltins(texts: Lasting<Bytes[]>): boolean {
  const namesGlobal = (text: Bytes): boolean => {
    const words = pinned(new Split<u8, Bytes>(text, given => !isPartOfName(given), false));
    let found: boolean = false;
    for (let next = words.next_2(); next !== null; next = words.next_2()) {
      const name = findName(next);
      if ((name !== null ? global(name) : null) !== null) {
        found = true;
        break;
      }
    }
    return found;
  };
  const writes = (text: Bytes): boolean =>
    containsChar(text, ch("=")) ||
    MAY_WRITE_ON_BUILTINS_TABLE.some(x => contains(text, x)) ||
    MAY_WRITE_ON_BUILTINS_DELETE_ETC.some(x => spellsName(text, x));
  return texts.some(x => namesGlobal(x)) && texts.some(x => writes(x));
}

function mayBeCodeThatCounts(texts: Lasting<Bytes[]>): boolean {
  return texts.some(x => mayHoldCode(x)) && (mayReachTestRunner(texts) || mayWriteOnBuiltins(texts));
}

function quote(text: Bytes): Buf {
  const quoted = pinned(Buf.of(QUOTE_TABLE));
  for (const byte of text) {
    switch (byte) {
      case ch('"'):
      case ch("\\"):
        quoted.pushAll(ch("\\"), byte);
        break;
      case 10:
        quoted.addShort(0x6e5cn, 2);
        break;
      case 13:
        quoted.addShort(0x725cn, 2);
        break;
      default:
        quoted.push(byte);
    }
  }
  quoted.push(ch('"'));
  return quoted.moved();
}

class CodeInTexts implements Value {
  constructor(
    readonly written: Pinned<FoundInCode>,
    readonly handedOn: Pinned<FoundInCode>,
  ) {}
}

class FoundInCode implements Value {
  constructor(
    readonly namesSpied: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly modulesReplaced: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly exportsSpied: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly replacedMembers: Inline<Pinned<Vec<BuiltinId>>>,
    readonly openedHolders: Inline<Pinned<Vec<BuiltinId>>>,
    readonly namesAdded: Inline<Pinned<Vec<[BuiltinId, Pinned<Buf>]>>>,
    public leftOpen: LeftOpenByText,
  ) {}

  moved(): FoundInCode {
    return new FoundInCode(
      this.namesSpied.moved(),
      this.modulesReplaced.moved(),
      this.exportsSpied.moved(),
      this.replacedMembers.moved(),
      this.openedHolders.moved(),
      this.namesAdded.moved(),
      this.leftOpen,
    );
  }

  static default(): Pinned<FoundInCode> {
    "use inline";
    return new FoundInCode(
      /* namesSpied */ new Vec<Pinned<Buf>>(),
      /* modulesReplaced */ new Vec<Pinned<Buf>>(),
      /* exportsSpied */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* replacedMembers */ new Vec<BuiltinId>(),
      /* openedHolders */ new Vec<BuiltinId>(),
      /* namesAdded */ new Vec<[BuiltinId, Pinned<Buf>]>(),
      LeftOpenByText.Nothing,
    );
  }

  leavesNothingOpen(this: Pinned<FoundInCode>): boolean {
    "use inline";
    return (
      this.leftOpen === LeftOpenByText.Nothing &&
      this.namesSpied.length === 0 &&
      this.modulesReplaced.length === 0 &&
      this.exportsSpied.length === 0 &&
      this.replacedMembers.length === 0 &&
      this.openedHolders.length === 0 &&
      this.namesAdded.length === 0
    );
  }

  append(this: Pinned<FoundInCode>, other: Pinned<FoundInCode>): void {
    this.namesSpied.add(other.namesSpied.all());
    other.namesSpied.length = 0;
    this.modulesReplaced.add(other.modulesReplaced.all());
    other.modulesReplaced.length = 0;
    this.exportsSpied.add(other.exportsSpied.all());
    other.exportsSpied.length = 0;
    this.replacedMembers.add(other.replacedMembers.all());
    other.replacedMembers.length = 0;
    this.openedHolders.add(other.openedHolders.all());
    other.openedHolders.length = 0;
    this.namesAdded.add(other.namesAdded.all());
    other.namesAdded.length = 0;
    const leftOpen = this.leftOpen;
    const leftOpenByText = other.leftOpen;
    this.leftOpen = leftOpenByTextCmp(leftOpenByText, leftOpen) < 0 ? leftOpen : leftOpenByText;
  }

  takeWhatCodeInTextDoes(this: Pinned<FoundInCode>, inner: Pinned<ReadAsCode>): void {
    this.namesSpied.add(inner.namesSpied.all());
    const all = inner.exportsSpied.all();
    for (const [module, name] of all) {
      if (isSame(module.bytes(), MODULE_THAT_NOBODY_KNOWS)) this.namesSpied.push(name);
      else this.exportsSpied.push([module, name]);
    }
    this.replacedMembers.add(inner.replacedMembers.all());
    this.openedHolders.add(inner.openedHolders.all());
    this.namesAdded.add(inner.namesAdded.all());
    const byItself = inner.mocksAnyModule
      ? LeftOpenByText.MocksOfAnyModule
      : !(inner.mocksAnyModule as boolean) && (inner.spiesUnderAnyName as boolean)
        ? LeftOpenByText.SpiesUnderAnyName
        : LeftOpenByText.Nothing;
    const other = this.leftOpen;
    this.leftOpen = leftOpenByTextCmp(byItself, other) < 0 ? other : byItself;
    for (const module of inner.modules.all()) {
      if (isSame(module.bytes(), MODULE_THAT_NOBODY_KNOWS)) this.leftOpen = LeftOpenByText.MocksOfAnyModule;
      else this.modulesReplaced.push(module);
    }
    this.append(inner.inTexts);
  }

  intern(this: Pinned<FoundInCode>, atoms: Pinned<Interner>): FoundInTexts {
    sharedSortUnstable_VecU8AndVecU8(this.exportsSpied.all());
    this.exportsSpied.dedup((x, y) => {
      const buffer = x[0];
      const buffer2 = y[0];
      const buffer3 = x[1];
      const buffer4 = y[1];
      return isSame(buffer.bytes(), buffer2.bytes()) && isSame(buffer3.bytes(), buffer4.bytes());
    });
    const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = [this.namesSpied, this.modulesReplaced];
    for (const texts of all) {
      sharedSortUnstable10(texts.all());
      texts.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    }
    const intern = (texts: Pinned<Vec<Pinned<Buf>>>): Pinned<Vec<SemaAtom>> => {
      const bufs = texts.all();
      const vec = pinned(new Vec<u32>());
      vec.reserve(bufs.length);
      for (const buf of bufs) vec.push(atoms.intern(buf.bytes()));
      return vec;
    };
    const namesSpied = intern(this.namesSpied);
    const modulesReplaced = intern(this.modulesReplaced);
    const bufs = this.exportsSpied.all();
    const exportsSpied = pinned(new Vec<[u32, u32]>());
    exportsSpied.reserve(bufs.length);
    for (const [module, name] of bufs) exportsSpied.push([atoms.intern(module.bytes()), atoms.intern(name.bytes())]);
    const { replacedMembers: x, openedHolders: x2 } = this;
    const builtinIds = this.namesAdded.all();
    const namesAdded = pinned(new Vec<[BuiltinId, u32]>());
    namesAdded.reserve(builtinIds.length);
    for (const [holder, name] of builtinIds) namesAdded.push([holder, atoms.intern(name.bytes())]);
    return new FoundInTexts(
      namesSpied,
      modulesReplaced,
      exportsSpied,
      /* replacedMembers */ x,
      /* openedHolders */ x2,
      namesAdded,
      this.leftOpen,
    );
  }
}

class ReadAsCode implements Value {
  constructor(
    readonly hasSyntaxError: boolean,
    readonly namesSpied: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly modules: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly exportsSpied: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    public spiesUnderAnyName: boolean,
    public mocksAnyModule: boolean,
    readonly replacedMembers: Inline<Pinned<Vec<BuiltinId>>>,
    readonly openedHolders: Inline<Pinned<Vec<BuiltinId>>>,
    readonly namesAdded: Inline<Pinned<Vec<[BuiltinId, Pinned<Buf>]>>>,
    readonly inTexts: Inline<Pinned<FoundInCode>>,
  ) {}
}

class Tree implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly atoms: Pinned<Interner>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly folder: Bytes | null,
  ) {}

  textOf(text: SemaAtom): Bytes {
    return this.atoms.bytes(text);
  }

  isDead(expression: ExprId): boolean {
    return this.analysis.decisions.isDeadExpr(expression);
  }

  findModuleLoadedBy(value: ExprId): SemaAtom | null {
    const value2 = fileInSkipTypeAssertions(this.hir, value);
    const kind = this.hir.exprs[value2].kind;
    const call = kind.kind === ExprKindTag.Await ? fileInSkipTypeAssertions(this.hir, kind.value) : value2;
    const importSiteOfCall = this.analysis.importSiteOfCall(call);
    if (importSiteOfCall === null) return null;
    const site = this.analysis.importSites[importSiteOfCall];
    const siteKind = site.kind;
    const loads =
      siteKind.kind === ImportSiteKindTag.Require ||
      siteKind.kind === ImportSiteKindTag.ImportMetaRequire ||
      siteKind.kind === ImportSiteKindTag.ImportCall;
    const specifier = site.specifier;
    if (specifier.kind === ImportSpecifierKind.Constant) {
      const module = specifier.value;
      if (loads) return module;
    }
    return null;
  }

  findModuleWhoseObjectIs(object: ExprId): SemaAtom | null {
    const { hir, bound } = this;
    const object2 = fileInSkipTypeAssertions(hir, object);
    const kind = hir.exprs[object2].kind;
    const binding = bound.binding(object2);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return this.findModuleLoadedBy(object2);
    const holder = binding.value;
    const decls = bound.symbol(holder).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportNamespace) {
      const import_ = item.value;
      return atomIsSome(hir.imports[import_].spec) ? hir.imports[import_].spec : null;
    }
    const bindingInitializer = bound.bindingInitializer(hir, holder);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const value = bindingInitializer.value;
      if (bound.isStableBinding(holder)) return this.findModuleLoadedBy(value);
    }
    return null;
  }
}

function whereTextGoesCmp(self: WhereTextGoes, other: WhereTextGoes): int {
  return orderOf(self, other);
}

const enum WhereTextGoes {
  IntoMessages,
  IntoFiles,
  Anywhere,
}

function findWhereTextGoes(tree: Tree, texts: Pinned<TextsOfFile>, text: ExprId, variablesLeft: usize): WhereTextGoes {
  const { hir, bound } = tree;
  let value: ExprId = text;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== value) {
      const kind = hir.exprs[parent].kind;
      if (!((kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) || kind.kind === ExprKindTag.Template)) break;
    }
    value = parent;
  }
  const parentOfExpr = bound.parentOfExpr(value);
  switch (parentOfExpr.kind) {
    case ParentKind.Expr: {
      const user = parentOfExpr.value;
      const kind = hir.exprs[user].kind;
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const call = kind.value;
          if (texts.writesSecondOperandIntoFile(hir.calls[call].callee)) {
            const range = hir.calls[call].args.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            const from2 = rangeFrom + 1;
            if (from2 < to && exprIdFrom(ids[from2]) === value) return WhereTextGoes.IntoFiles;
          }
          const call2 = kind.value;
          if (hir.calls[call2].callee !== value && takesMessages(tree, hir.calls[call2].callee)) return WhereTextGoes.IntoMessages;
          break;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (hir.calls[call].callee !== value && takesMessages(tree, hir.calls[call].callee)) return WhereTextGoes.IntoMessages;
          break;
        }
        case ExprKindTag.Dot: {
          const { obj, name } = kind;
          if (obj === value && isText(tree.textOf(name), "length")) return WhereTextGoes.IntoFiles;
          break;
        }
      }
      return WhereTextGoes.Anywhere;
    }
    case ParentKind.VarInit: {
      const declaration = parentOfExpr.value;
      if (variablesLeft > 0) {
        const declaration2 = hir.varDecls[declaration];
        if (hir.pats[declaration2.pat].kind.kind !== PatKindTag.Ident || (declaration2.flags & FLAGS_EXPORT) !== 0)
          return WhereTextGoes.Anywhere;
        const holder = bound.declaredSymbol({ kind: DeclKind.Var, value: declaration2.pat });
        const isHolder = (binding: Binding): boolean => equalsBinding(binding, { kind: BindingTag.Symbol, value: holder });
        const end = hir.exportSpecs.length;
        const all = pinned(new Vec<u32>());
        all.reserve(end);
        for (let item = 0; item < end; item++) all.push(item);
        const left = new Pulled<u32>(all.all());
        if (symbolIdIsNone(holder) || !bound.isStableBinding(holder) || bound.isVisibleToEval(holder)) return WhereTextGoes.Anywhere;
        let found: boolean = false;
        while (!!left.has()) {
          if (isHolder(bound.exportedBinding(left.take()))) {
            found = true;
            break;
          }
        }
        if (found) return WhereTextGoes.Anywhere;
        const end2 = hir.exprs.length;
        let best: WhereTextGoes | null = null;
        let top: WhereTextGoes | null = null;
        for (let text = 0; text < end2; text++) {
          if (!(hir.exprs[text].kind.kind === ExprKindTag.Ident && isHolder(bound.binding(text)))) continue;
          const whereTextGoes = findWhereTextGoes(tree, texts, text, variablesLeft - 1);
          if (top === null || whereTextGoesCmp(whereTextGoes, top) >= 0) {
            best = whereTextGoes;
            top = whereTextGoes;
          }
        }
        return best ?? WhereTextGoes.IntoFiles;
      }
      break;
    }
    case ParentKind.Stmt:
      return WhereTextGoes.IntoFiles;
  }
  return WhereTextGoes.Anywhere;
}

function makesError(constructor_: BuiltinId): boolean {
  const error = lookupEntry(BuiltinId.Error).class_;
  let class_ = lookupEntry(canonicalId(constructor_)).class_;
  for (;;) {
    const made = class_;
    if (made === null) break;
    if (class_ === error) return true;
    class_ = classData(made).parent;
  }
  return false;
}

function takesMessages(tree: Tree, callee: ExprId): boolean {
  const treeCallee = tree.builtins.builtinOfExpression(callee);
  if (treeCallee === null) return false;
  const holder = lookupEntry(canonicalId(treeCallee)).holder;
  return makesError(treeCallee) || (holder !== null && canonicalId(holder) === BuiltinId.Console);
}

class Look implements Value {
  constructor(
    readonly session: Pinned<Session>,
    readonly atoms: Pinned<Interner>,
    readonly names: Pinned<BuiltinNames>,
  ) {}

  lookAtText(text: Bytes): Pinned<ReadAsCode> | null {
    const atoms = this.atoms;
    const parseOptions = pinned(
      new CompileParseOptions(
        PATH_OF_TEXT,
        /* scriptKind */ null,
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ true,
        /* ignoresPureComments */ false,
      ),
    );
    const text2 = allocSliceCopy2(text);
    const hir = parseForCompile(parseOptions, text2, atoms);
    if (hir.hasErrors || hir.ranOutOfStack || hir.kind === FileKind.Json || hir.kind === FileKind.Declaration) return null;
    const hasSyntaxError = hir.hasParseDiagnostics;
    hir.text = { kind: CowKind.Borrowed, value: text2 } as Cow<Bytes, Pinned<Buf>>;
    const foldOptions = pinned(
      new FoldOptions(
        /* defines */ [],
        /* userDefined */ [],
        /* droppedCalls */ [],
        /* features */ [],
        /* featuresAreUnknown */ true,
        /* preservesUnusedImports */ false,
        /* minifiesSyntax */ false,
        /* isReadLeftOutWhereUnused */ null,
        /* maxStringBytes */ MAX_FOLDED_STRING_BYTES,
        /* maxPatternBytes */ 0,
      ),
    );
    const fold = pinned(FoldInputs.new(foldOptions));
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ false,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      RuntimeBindOptions.default(),
    );
    const file = inputsOfFileThatNobodyDescribes();
    const boundIn = analyzeFile(hir, bindOptions, fold, file, atoms);
    let bound = boundIn[0];
    let analysis = boundIn[1];
    if (bound.ranOutOfStack) return null;
    const request = pinned(
      new TransformRequest(
        PATH_OF_TEXT,
        hir,
        bound,
        analysis,
        new TranspileSettings(
          JsxSettings.default(),
          /* experimentalDecorators */ false,
          /* emitsDecoratorMetadata */ false,
          /* useDefineForClassFields */ null,
          /* bunRunAssignsClassFields */ false,
        ),
        /* importMetaMain */ null,
      ),
    );
    const fileOfRun = FileOfTestRun.default();
    if (importUsedNames(atoms, request, fileOfRun) === TreeChange.Changed) {
      const [lhs, lhs2]: [Pinned<BoundInInArena>, Pinned<FileAnalysis>] = analyzeFile(hir, bindOptions, fold, file, atoms);
      bound = lhs;
      analysis = lhs2;
    }
    if (bound.ranOutOfStack) return null;
    const moduleOf = (specifier: ImportSpecifier): RuntimeModule | null => {
      if (specifier.kind === ImportSpecifierKind.Constant) {
        const text = specifier.value;
        const atomsText = atoms.bytes(text);
        if (isText(atomsText, "@jest/globals") || isText(atomsText, "vitest")) return testRunner();
        return findModuleNamed(atomsText);
      }
      return null;
    };
    const all = analysis.importSites;
    const targets = mappedList<ImportSite, [ImportSiteKind, RuntimeModule | null]>(all, item => [item.kind, moduleOf(item.specifier)]);
    sharedSortUnstableByKey(targets.all(), target => target[0], importSiteKindCmp);
    const resolved = resolveFile(
      new ResolveInput(
        hir,
        bound,
        analysis.decisions,
        atoms,
        analysis.moduleFormat,
        ImportTargets.new(targets.all()),
        this.names,
        hostPlatform(),
        SourceDialect.Program,
        /* replaced */ [],
        /* runsTests */ true,
        /* holdsLanguage */ true,
        /* isTextAsked */ false,
      ),
    );
    const tree = new Tree(hir, bound, analysis, atoms, /* builtins */ resolved, /* folder */ null);
    const { handsSpyOn: x, handsMockOn: x2 } = resolved;
    const x3 = pinned(vecOf(resolved.replacedMembers.slice()));
    const x4 = pinned(vecOf(resolved.openedHolders.slice()));
    const namesAdded = resolved.namesAdded;
    const vec = pinned(new Vec<[BuiltinId, Pinned<Buf>]>());
    vec.reserve(namesAdded.length);
    for (const item of namesAdded) vec.push([item[0], Buf.of(tree.textOf(item[1]))]);
    const read = pinned(
      new ReadAsCode(
        hasSyntaxError,
        /* namesSpied */ new Vec<Pinned<Buf>>(),
        /* modules */ new Vec<Pinned<Buf>>(),
        /* exportsSpied */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
        /* spiesUnderAnyName */ x,
        /* mocksAnyModule */ x2,
        /* replacedMembers */ x3.moved(),
        /* openedHolders */ x4.moved(),
        /* namesAdded */ vec.moved(),
        /* inTexts */ FoundInCode.default().moved(),
      ),
    );
    for (const spy of resolved.spyCalls) {
      if (tree.isDead(spy.call)) continue;
      const name = spy.name;
      const module = tree.findModuleWhoseObjectIs(spy.object);
      if (name !== null && module !== null) {
        const module2 = pinned(Buf.of(tree.textOf(module)));
        read.exportsSpied.push([module2, Buf.of(tree.textOf(name))]);
      } else if (name !== null && module === null) {
        read.namesSpied.push(Buf.of(tree.textOf(name)));
      } else if (name === null && module !== null) {
        read.modules.push(Buf.of(tree.textOf(module)));
      } else {
        read.spiesUnderAnyName = true;
      }
    }
    for (const site of analysis.importSites) {
      const kind = site.kind;
      if (kind.kind !== ImportSiteKindTag.MockModule) continue;
      const call = kind.value;
      if (tree.isDead(call)) continue;
      for (const name of analysis.alternativesOf(site.specifier)) {
        if (name.kind === ImportSpecifierKind.Constant) {
          const module = name.value;
          read.modules.push(Buf.of(tree.textOf(module)));
        } else {
          read.mocksAnyModule = true;
        }
      }
    }
    const texts = TextReader.ofTree(tree, fold, file);
    const exprs = hir.exprs;
    const count = exprs.length;
    for (let i = 0; i < count; i++) {
      const node = exprs[i];
      if (!tree.isDead(i)) texts.lookAt(i, node.kind);
    }
    const textsX = texts.readWith(this);
    const { written, handedOn } = textsX;
    read.inTexts.append(written);
    read.inTexts.append(handedOn);
    return read;
  }

  lookAtCodeInTexts(texts: Lasting<Bytes[]>): Pinned<FoundInCode> {
    const self = this;
    const found = FoundInCode.default();
    if (!texts.some(x => mayHoldCode(x))) return found;
    const fillers: Lasting<Bytes[]> = texts.length === 1 ? [NOTHING] : LOOK_AT_CODE_IN_TEXTS_TABLE;
    const readWithSyntaxError = pinned(new Vec<Pinned<ReadAsCode>>());
    for (const filler of fillers) {
      const unknown_ = pinned(joinTexts(texts, filler, StringsWithHoles.AreUnknown));
      const filled = pinned(joinTexts(texts, filler, StringsWithHoles.HoldFiller));
      const filled2 = !isSame(filled.bytes(), unknown_.bytes()) ? filled : null;
      const all: Lasting<(Pinned<Buf> | null)[]> = [unknown_, filled2];
      for (const text of all) {
        if (text === null) continue;
        const body = pinned(concat(letters("async function body() {\n"), text.bytes(), letters("\n}")));
        const withNames = pinned(concat(IMPORT_OF_NAMES_OF_TEST_RUNNER, text.bytes()));
        const takesSpyFromNowhere = contains(text.bytes(), letters("spyOn")) && !contains(text.bytes(), letters("bun:test"));
        const ways = takesSpyFromNowhere ? withNames.bytes() : null;
        const bytess: Lasting<(Bytes | null)[]> = [ways, text.bytes(), body.bytes()];
        for (const way of bytess) {
          if (way === null) continue;
          const inner = self.lookAtText(way);
          if (inner === null) continue;
          if (inner.hasSyntaxError) {
            readWithSyntaxError.push(inner);
            continue;
          }
          found.takeWhatCodeInTextDoes(inner);
          return found;
        }
      }
    }
    if (texts.length > 1) {
      for (const inner of readWithSyntaxError.all()) {
        inner.spiesUnderAnyName = false;
        inner.mocksAnyModule = false;
        inner.openedHolders.length = 0;
        inner.inTexts.leftOpen = LeftOpenByText.Nothing;
        found.takeWhatCodeInTextDoes(inner);
      }
    }
    return found;
  }
}

export function inputsOfFileThatNobodyDescribes(): Pinned<FileInputs> {
  "use inline";
  return new FileInputs(
    DeclaredModuleType.Unknown,
    /* importMetaMain */ null,
    /* isLibrary */ false,
    /* hostValues */ [],
    { kind: JsxModeKind.Classic },
    /* ownName */ letters("text.ts"),
  );
}

export class TextReader implements Value {
  constructor(
    readonly tree: Tree,
    readonly textsOfFile: Inline<Pinned<TextsOfFile>>,
    readonly candidates: Inline<Pinned<Vec<[ExprId, Pinned<Vec<Pinned<Buf>>>]>>>,
  ) {}

  static ofTree(tree: Tree, fold: Pinned<FoldInputs>, file: Pinned<FileInputs>): Pinned<TextReader> {
    const decisions = tree.analysis.decisions;
    return new TextReader(
      tree,
      TextsOfFile.new(tree.hir, tree.bound, decisions, fold, file, tree.atoms),
      new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>(),
    );
  }

  static new(
    request: Pinned<FinishedFile>,
    builtins: Pinned<ResolvedBuiltins>,
    fold: Pinned<FoldInputs>,
    file: Pinned<FileInputs>,
  ): Pinned<TextReader> {
    const tree = new Tree(
      request.hir,
      request.bound,
      request.analysis,
      request.atoms,
      builtins,
      /* folder */ parentDirectory(request.path),
    );
    return TextReader.ofTree(tree, fold, file);
  }

  findTextOf(this: Pinned<TextReader>, part: ExprId): Pinned<Buf> | null {
    const tree = this.tree;
    const { hir, builtins } = tree;
    const part2 = fileInSkipTypeAssertions(hir, part);
    const kind = hir.exprs[part2].kind;
    let quoted: ExprId | null = null;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].args.len === 1) {
        const id = builtins.builtinOfExpression(hir.calls[call].callee);
        if (id !== null && canonicalId(id) === canonicalId(BuiltinId.JSONStringify)) {
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          quoted = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
        }
      }
    }
    const value = fileInSkipTypeAssertions(hir, quoted ?? part2);
    const path = this.textsOfFile.findPath(value);
    if (path === null) return null;
    const [text, startsAtOwnDirectory] = path;
    let text2: Pinned<Buf>;
    if (startsAtOwnDirectory) {
      const cwd = this.tree.folder;
      if (cwd === null) return null;
      text2 = fromArgument(cwd, this.tree.textOf(text));
    } else {
      text2 = Buf.of(this.tree.textOf(text));
    }
    return quoted !== null ? quote(text2.bytes()) : text2;
  }

  joinWhatIsKnown(this: Pinned<TextReader>, parts: Lasting<(Bytes | ThrownExprId)[]>): Vec<Pinned<Buf>> {
    const texts = pinned(new Vec<Pinned<Buf>>());
    const last = pinned(new Buf());
    let lastPinned = last;
    for (const part of parts) {
      const known: Pinned<Buf> | null = !(part instanceof ThrownExprId) ? Buf.of(part) : this.findTextOf(part.error);
      if (known !== null) {
        lastPinned.add(known.bytes());
      } else {
        const old = lastPinned;
        lastPinned = new Buf();
        texts.push(old);
      }
    }
    texts.push(lastPinned);
    return texts.moved();
  }

  joinWhatMayHoldCode(this: Pinned<TextReader>, parts: Lasting<(Bytes | ThrownExprId)[]>): Pinned<Vec<Pinned<Buf>>> | null {
    const written = pinned(new Vec<Bytes>());
    for (const part of parts) {
      const result = part instanceof ThrownExprId ? null : part;
      if (result === null) continue;
      written.push(result);
    }
    const marksOfCode = findMarksOfCode(written.all());
    if (!marksOfCode[0] && !marksOfCode[1]) return null;
    if (marksOfCode[0] && marksOfCode[1]) return this.joinWhatIsKnown(parts);
    const texts = pinned(this.joinWhatIsKnown(parts));
    const bufs = texts.all();
    const joined = pinned(new Vec<Bytes>());
    joined.reserve(bufs.length);
    for (const buf of bufs) joined.push(buf.bytes());
    return mayHoldCodeTogether(joined.all()) ? texts : null;
  }

  isLeftOfSum(this: Pinned<TextReader>, expression: ExprId): boolean {
    const parentOfExpr = this.tree.bound.parentOfExpr(expression);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = this.tree.hir.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add && kind.left === expression) return true;
      return false;
    }
    return false;
  }

  joinSum(this: Pinned<TextReader>, sum: ExprId): Pinned<Vec<Pinned<Buf>>> | null {
    const hir = this.tree.hir;
    const parts = pinned(new Vec<Bytes | ThrownExprId>());
    for (;;) {
      const kind = hir.exprs[sum].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
      const left = kind.left;
      parts.push(new ThrownExprId(kind.right));
      sum = left;
    }
    parts.push(new ThrownExprId(sum));
    reversePart(parts.room, 0, parts.length);
    const all = parts.all();
    for (let i = 0; i < all.length; i++) {
      const operand = all[i];
      if (operand instanceof ThrownExprId) {
        const operand2 = operand.error;
        const kind = hir.exprs[operand2].kind;
        if (kind.kind === ExprKindTag.String) {
          const text = kind.value;
          const next: Bytes | ThrownExprId = this.tree.textOf(text);
          all[i] = next;
        }
      }
    }
    const texts = this.joinWhatMayHoldCode(parts.all());
    return texts !== null && texts.length === 1 ? texts : null;
  }

  isPieceOfSumReadWhole(this: Pinned<TextReader>, piece: ExprId): boolean {
    const tree = this.tree;
    const { hir, bound } = tree;
    let sum: ExprId = piece;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(sum);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
      sum = parent;
    }
    return sum !== piece && this.joinSum(sum) !== null;
  }

  keep(this: Pinned<TextReader>, writtenAt: ExprId, texts: Pinned<Vec<Pinned<Buf>>>): void {
    const all = texts.all();
    const parts = pinned(new Vec<Bytes>());
    parts.reserve(all.length);
    for (const item of all) parts.push(item.bytes());
    if (mayBeCodeThatCounts(parts.all())) this.candidates.push([writtenAt, texts]);
  }

  keepWhole(this: Pinned<TextReader>, writtenAt: ExprId, text: Bytes): void {
    "use inline";
    if (mayBeCodeThatCounts([text])) this.candidates.push([writtenAt, vecOf([Buf.of(text)])]);
  }

  lookAt(this: Pinned<TextReader>, expression: ExprId, kind: ExprKind): void {
    const tree = this.tree;
    const { hir, analysis } = tree;
    switch (kind.kind) {
      case ExprKindTag.String: {
        const text = kind.value;
        const text2 = this.tree.textOf(text);
        if (mayBeCodeThatCounts([text2]) && !this.isPieceOfSumReadWhole(expression)) {
          this.candidates.push([expression, vecOf([Buf.of(text2)])]);
          return;
        }
        return;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add && !this.isLeftOfSum(expression)) {
          const texts = this.joinSum(expression);
          if (texts !== null) {
            this.keep(expression, texts);
            return;
          }
          return;
        }
        break;
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const range = fileInTemplateTexts(hir, exprs).range();
        const all = hir.ids;
        const [from, to] = range;
        const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
        let texts = vec.all();
        const parts = pinned(new Vec<Bytes | ThrownExprId>());
        const left = texts;
        if (left.length > 0) texts = subarray(left, 1);
        const bytes: Bytes | ThrownExprId | null = left.length > 0 ? this.tree.textOf(left[0]) : null;
        if (bytes !== null) parts.push(bytes);
        const exprsRange = exprs.range();
        const ids = hir.ids;
        const [exprsRangeFrom, exprsRangeTo] = exprsRange;
        const count = Math.min(exprsRangeTo - exprsRangeFrom, texts.length);
        for (let i = 0; i < count; i++) {
          const substitution = exprIdFrom(ids[exprsRangeFrom + i]);
          const text = texts[i];
          parts.pushAll(new ThrownExprId(substitution), this.tree.textOf(text));
        }
        const texts2 = this.joinWhatMayHoldCode(parts.all());
        if (texts2 !== null) {
          this.keep(expression, texts2);
          return;
        }
        return;
      }
      case ExprKindTag.Call: {
        const constant = analysis.decisions.constant(hir, expression);
        if (
          (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
          (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
        ) {
          const text = getValueOfConstant(getValueOfFoldedValue(constant));
          this.keepWhole(expression, this.tree.textOf(text));
          return;
        }
        return;
      }
    }
  }

  readWith(this: Pinned<TextReader>, look: Look): CodeInTexts {
    const written = FoundInCode.default();
    const handedOn = FoundInCode.default();
    const all = this.candidates.all();
    for (const [writtenAt, texts] of all) {
      const bufs = texts.all();
      const texts2 = pinned(new Vec<Bytes>());
      texts2.reserve(bufs.length);
      for (const buf of bufs) texts2.push(buf.bytes());
      const ofText = look.lookAtCodeInTexts(texts2.all());
      if (ofText.leavesNothingOpen()) continue;
      switch (findWhereTextGoes(this.tree, this.textsOfFile, writtenAt, 2)) {
        case WhereTextGoes.IntoMessages:
          break;
        case WhereTextGoes.IntoFiles:
          written.append(ofText);
          break;
        default:
          handedOn.append(ofText);
          break;
      }
    }
    return new CodeInTexts(written, handedOn);
  }

  /** `names` are those of the file's atoms. */
  finish(this: Pinned<TextReader>, names: Pinned<BuiltinNames>): [FoundInTexts, FoundInTexts] {
    if (this.candidates.length === 0) return [FoundInTexts.default(), FoundInTexts.default()];
    const atoms = this.tree.atoms;
    using session = pinned(Session.new());
    const look = new Look(session, atoms, names);
    const x = this.readWith(look);
    const { written, handedOn } = x;
    return [written.intern(atoms), handedOn.intern(atoms)];
  }
}
