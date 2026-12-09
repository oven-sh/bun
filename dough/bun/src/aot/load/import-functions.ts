"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, isAsciiAlphanumeric, isAsciiDigit, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { finishFile } from "./react-compiler/module-items.ts";
import { keyword } from "../../ast/lexer-tables.ts";
import { indexOf, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { isStrictModeReservedWord } from "../../bun-core/string/index.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type Interner, KNOWN_eval, type SemaAtom } from "../../sema/atom.ts";
import {
  BinOp,
  type Call,
  Chain,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type Enum,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FnBodyKind,
  FnKind,
  Func,
  FunctionWrittenByLoader,
  type ImportEquals,
  Keyword,
  type Module,
  ModuleNameKind,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  PatKindTag,
  ReplacedEvaluation,
  ResolutionMode,
  type Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  TextWrittenByLoader,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  fileInAddFn,
  fileInAddParams,
  fileInExpr,
  fileInFromFile,
  fileInList,
  fileInPat,
  fileInStmt,
  fileInTy,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";
import { TreeChange } from "../../sema/resolve/code-host.ts";

const enum ArgumentKind {
  Parameter,
  Specifier,
}
type Argument = { readonly kind: ArgumentKind.Parameter } | { readonly kind: ArgumentKind.Specifier; readonly value: SemaAtom };

class EvaluatedImport implements Value {
  constructor(
    public expression: ExprId,
    readonly function_: FunctionParts | null,
    readonly text: SemaAtom,
    readonly argument: Argument,
  ) {}
}

class FunctionParts implements Value {
  constructor(
    readonly parameter: SemaAtom | null,
    readonly body: SemaAtom,
  ) {}
}

function trimEndOfWrittenText(text: Bytes): Bytes {
  for (;;) {
    const trimmed = trimAsciiEnd(text);
    let bytes: Bytes;
    if (
      trimmed.length >= 2 &&
      trimmed[trimmed.length - 2] === ch("\\") &&
      (trimmed[trimmed.length - 1] === ch("n") ||
        trimmed[trimmed.length - 1] === ch("r") ||
        trimmed[trimmed.length - 1] === ch("t") ||
        trimmed[trimmed.length - 1] === ch("v") ||
        trimmed[trimmed.length - 1] === ch("f"))
    ) {
      const rest = trimmed.subarray(0, trimmed.length - 2);
      bytes = rest;
    } else {
      done2: {
        if (trimmed.length >= 1 && trimmed[trimmed.length - 1] === ch("\\")) {
          const rest = trimmed.subarray(0, trimmed.length - 1);
          if (trimmed.length < text.length) {
            bytes = rest;
            break done2;
          }
        }
        if (trimmed.length >= 2 && trimmed[trimmed.length - 2] === ch("*") && trimmed[trimmed.length - 1] === ch("/")) {
          const rest = trimmed.subarray(0, trimmed.length - 2);
          const start = lastIndexOf(rest, letters("/*"));
          if (start !== null) bytes = rest.subarray(0, start);
          else return trimmed;
        } else {
          return trimmed;
        }
      }
    }
    text = bytes;
  }
}

function mayHoldImportInString(text: Bytes): boolean {
  let rest = text;
  let before: usize = 0;
  for (;;) {
    const at = indexOf(rest, letters("import"));
    if (at === null) break;
    const start = before + at;
    before = start + 6;
    rest = text.subarray(before);
    const all = trimAsciiStart(rest);
    if (!(all.length > 0 && (all[0] === 40 || all[0] === 92 || all[0] === 47))) continue;
    const start2 = trimEndOfWrittenText(text.subarray(0, start));
    const start3 = stripSuffix(start2, "return");
    const start4 = start3 !== null ? trimEndOfWrittenText(start3) : start2;
    if (start4.length > 0 && (start4[start4.length - 1] === 34 || start4[start4.length - 1] === 39 || start4[start4.length - 1] === 96))
      return true;
  }
  return false;
}

function skipSpaces(text: Bytes): [Bytes, boolean] | null {
  let endsLine: boolean = false;
  for (;;) {
    let bytes: Bytes;
    if (
      (text.length >= 1 && (text[0] === 10 || text[0] === 13)) ||
      (text.length >= 3 && text[0] === 226 && text[1] === 128 && (text[2] === 168 || text[2] === 169))
    ) {
      const rest =
        text.length >= 1 && (text[0] === 10 || text[0] === 13)
          ? text.subarray(1)
          : text.length >= 3 && text[0] === 226 && text[1] === 128 && (text[2] === 168 || text[2] === 169)
            ? text.subarray(3)
            : unreachable();
      endsLine = true;
      bytes = rest;
    } else if (
      (text.length >= 1 && (text[0] === ch(" ") || text[0] === 9 || text[0] === 11 || text[0] === 12)) ||
      (text.length >= 2 && text[0] === 194 && text[1] === 160) ||
      (text.length >= 3 && text[0] === 239 && text[1] === 187 && text[2] === 191)
    ) {
      const rest =
        text.length >= 1 && (text[0] === ch(" ") || text[0] === 9 || text[0] === 11 || text[0] === 12)
          ? text.subarray(1)
          : text.length >= 2 && text[0] === 194 && text[1] === 160
            ? text.subarray(2)
            : text.length >= 3 && text[0] === 239 && text[1] === 187 && text[2] === 191
              ? text.subarray(3)
              : unreachable();
      bytes = rest;
    } else if (text.length >= 2 && text[0] === ch("/") && text[1] === ch("*")) {
      const comment = text.subarray(2);
      const end = indexOf(comment, letters("*/"));
      if (end === null) return null;
      const isBreak = (it: u8): boolean => {
        if (it === 10 || it === 13 || it === 226) return true;
        return false;
      };
      const more = anyFrom(0, end, i => isBreak(comment[i]));
      endsLine ||= more;
      bytes = comment.subarray(end + 2);
    } else {
      return [text, endsLine];
    }
    text = bytes;
  }
}

function isIdentifier(name: Bytes): boolean {
  const isPart = (given: u8): boolean => isAsciiAlphanumeric(given) || given === 95 || given === 36;
  return (
    name.length > 0 &&
    !isAsciiDigit(name[0]) &&
    name.every(x => isPart(x)) &&
    keyword(name) === null &&
    !isStrictModeReservedWord(name) &&
    !(isText(name, "await") || isText(name, "arguments") || isText(name, "eval"))
  );
}

function readImport(text: Bytes): Bytes | null {
  const skip = (text: Bytes): Bytes | null => {
    const spaces = skipSpaces(text);
    return spaces !== null ? spaces[0] : null;
  };
  const textSkip = skip(text);
  if (textSkip === null) return null;
  const prefix = stripPrefix(textSkip, "import");
  if (prefix === null) return null;
  const prefixSkip = skip(prefix);
  if (prefixSkip === null) return null;
  const prefixSkipStripPrefix = stripPrefix(prefixSkip, "(");
  if (prefixSkipStripPrefix === null) return null;
  const argument = skip(prefixSkipStripPrefix);
  if (argument === null) return null;
  if (argument.length === 0) return null;
  const quote = argument[0];
  let length: usize;
  if (quote === ch('"') || quote === ch("'")) {
    const isEnd = (given: u8): boolean => given === quote || given === 92 || given === 10 || given === 13;
    const position = positionFrom(1, argument.length, i => isEnd(argument[i]));
    if (position === null) return null;
    const end = 1 + position;
    if (argument[end] !== quote) return null;
    length = end + 1;
  } else {
    const isPart = (given: u8): boolean => isAsciiAlphanumeric(given) || given === 95 || given === 36;
    const position = positionFrom(0, argument.length, i => !isPart(argument[i]));
    if (position === null) return null;
    length = position;
  }
  const skip2 = skip(argument.subarray(length));
  if (skip2 === null) return null;
  const stripPrefix2 = stripPrefix(skip2, ")");
  if (stripPrefix2 === null) return null;
  const skip3 = skip(stripPrefix2);
  if (skip3 === null) return null;
  let rest = skip3;
  for (;;) {
    const behind = stripPrefix(rest, ";");
    if (behind === null) break;
    const behindSkip = skip(behind);
    if (behindSkip === null) return null;
    rest = behindSkip;
  }
  return rest.length === 0 ? argument.subarray(0, length) : null;
}

function readPlainString(text: Bytes): Bytes | null {
  "use inline";
  if (text.length >= 2 && (text[0] === ch('"') || text[0] === ch("'"))) return text.subarray(1, text.length - 1);
  return null;
}

function readFunctionBody(atoms: Pinned<Interner>, parameter: SemaAtom | null, body: SemaAtom): Argument | null {
  const spaces = skipSpaces(atoms.bytes(body));
  if (spaces === null) return null;
  const rest = stripPrefix(spaces[0], "return");
  if (rest === null) return null;
  const restSkipSpaces = skipSpaces(rest);
  if (restSkipSpaces === null) return null;
  const [text, endsLine] = restSkipSpaces;
  if (endsLine || text.length === rest.length) return null;
  const argument = readImport(text);
  if (argument === null) return null;
  if (parameter !== null && isSame(atoms.bytes(parameter), argument)) return { kind: ArgumentKind.Parameter };
  const plainString = readPlainString(argument);
  if (plainString === null) return null;
  return { kind: ArgumentKind.Specifier, value: atoms.intern(plainString) };
}

function findEvaluatedImport(hir: Pinned<FileInInArena>, atoms: Pinned<Interner>, expression: ExprId): Pinned<EvaluatedImport> | null {
  const kind = hir.exprs[expression].kind;
  let call: Call;
  let isNew: boolean;
  if (kind.kind === ExprKindTag.New) {
    const call2 = kind.value;
    call = hir.calls[call2];
    isNew = true;
  } else if (kind.kind === ExprKindTag.Call) {
    const call2 = kind.value;
    call = hir.calls[call2];
    isNew = false;
  } else {
    return null;
  }
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, call.callee)].kind;
  let callee: SemaAtom;
  if (kind2.kind === ExprKindTag.Ident) {
    callee = kind2.value;
  } else {
    if (kind2.kind !== ExprKindTag.Binary || kind2.op !== BinOp.Comma) return null;
    const { left, right } = kind2;
    if (hir.exprs[left].kind.kind !== ExprKindTag.Number) return null;
    const kind = hir.exprs[right].kind;
    if (kind.kind !== ExprKindTag.Ident || kind.value !== KNOWN_eval) return null;
    callee = KNOWN_eval;
  }
  if (call.chain !== Chain.No || call.args.len > 2) return null;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  let left = subarray(all, from, to);
  let first: u32 | null | undefined = undefined;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const argument = left2[0];
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
    const atom = kind.kind === ExprKindTag.String ? kind.value : null;
    first = atom;
    break;
  }
  if (first === undefined) return null;
  if (first === null) return null;
  const bytes = atoms.bytes(callee);
  if (isText(bytes, "Function")) {
    let body2: u32 | null | undefined = undefined;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const argument = left2[0];
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
      if (kind.kind === ExprKindTag.String) {
        const text = kind.value;
        body2 = text;
      } else {
        body2 = null;
      }
      break;
    }
    let parameter: u32 | null;
    let body: u32;
    if (body2 !== undefined) {
      if (body2 === null) return null;
      parameter = first;
      body = body2;
    } else {
      parameter = null;
      body = first;
    }
    if (parameter !== null && !isIdentifier(atoms.bytes(parameter))) return null;
    const function_ = new FunctionParts(parameter, body);
    const argument = readFunctionBody(atoms, parameter, body);
    if (argument === null) return null;
    return new EvaluatedImport(expression, function_, /* text */ body, argument);
  }
  if (isText(bytes, "eval") && !isNew) {
    let body: u32 | null | undefined = undefined;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const argument = left2[0];
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
      if (kind.kind === ExprKindTag.String) {
        const text = kind.value;
        body = text;
      } else {
        body = null;
      }
      break;
    }
    if (body === undefined) {
      const text = readImport(atoms.bytes(first));
      if (text === null) return null;
      const specifier = readPlainString(text);
      if (specifier === null) return null;
      return new EvaluatedImport(expression, /* function_ */ null, /* text */ first, {
        kind: ArgumentKind.Specifier,
        value: atoms.intern(specifier),
      });
    }
  }
  return null;
}

export function declares(hir: Pinned<FileInInArena>, name: SemaAtom): boolean {
  const found = hir.pats.some(item => {
    const kind = item.kind;
    return kind.kind === PatKindTag.Ident && kind.value === name;
  });
  let holds: boolean = found || hir.fns.some(x => x.name === name) || hir.classes.some(x => x.name === name);
  if (!holds) {
    const list = hir.enums;
    const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
    holds = enums.some(x => x.name === name);
  }
  let holds2: boolean =
    holds || hir.imports.some(x => x.default_ === name || x.namespace === name) || hir.importSpecs.some(x => x.local === name);
  if (!holds2) {
    const list = hir.importEquals;
    const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
    holds2 = importEqualss.some(x => x.name === name);
  }
  let holds3 = holds2;
  if (!holds3) {
    const list = hir.modules;
    const modules: Lasting<Module[]> = list !== null ? list.all() : [];
    const found = modules.some(item => {
      const name2 = item.name;
      return name2.kind === ModuleNameKind.Ident && name2.value === name;
    });
    holds3 = found;
  }
  let holds4 = holds3;
  if (!holds4) {
    holds4 = hir.stmts.some(x => {
      return x.kind.kind === StmtKindTag.With;
    });
  }
  return holds4;
}

class Writer implements Value {
  constructor(
    readonly file: FileInGrowable,
    readonly atoms: Pinned<Interner>,
    public pos: u32,
    public end: u32,
    readonly written: Inline<Pinned<Buf>>,
  ) {}

  expression(this: Pinned<Writer>, kind: ExprKind): ExprId {
    return fileInExpr(this.file, kind, this.pos, this.end);
  }

  any(this: Pinned<Writer>): TypeNodeId {
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.Keyword, value: Keyword.Any };
    return fileInTy(this.file, kind, this.pos, this.end);
  }

  import(this: Pinned<Writer>, parameter: SemaAtom | null, argument: Argument): ExprKind {
    let argument2: ExprId;
    if (argument.kind === ArgumentKind.Parameter && parameter !== null) {
      argument2 = this.expression({ kind: ExprKindTag.Ident, value: parameter });
    } else {
      if (argument.kind === ArgumentKind.Parameter && parameter === null) unreachable();
      if (argument.kind !== ArgumentKind.Specifier) unreachable();
      const specifier = argument.value;
      this.file.specifierUses.push(new SpecifierUse(specifier, this.pos, SpecifierKind.ImportCall, ResolutionMode.None));
      argument2 = this.expression({ kind: ExprKindTag.String, value: specifier });
    }
    const args = fileInList<ExprId>(this.file, [argument2]);
    return { kind: ExprKindTag.ImportCall, args };
  }

  parameter(this: Pinned<Writer>, name: SemaAtom): Span<ParamId> {
    const ty = this.file.isJs ? TYPE_NODE_ID_NONE : this.any();
    const pat = fileInPat(this.file, { kind: PatKindTag.Ident, value: name }, this.pos, this.end);
    return fileInAddParams(this.file, [
      new Param(pat, ty, /* default_ */ EXPR_ID_NONE, /* flags */ 0, this.pos, /* loc */ TextRange.default()),
    ]);
  }

  function(this: Pinned<Writer>, parts: FunctionParts, argument: Argument): ExprKind {
    const name = parts.parameter;
    const params = name !== null ? this.parameter(name) : EMPTY_SPAN;
    const import_ = this.import(parts.parameter, argument);
    const import2 = this.expression(import_);
    const statement = fileInStmt(this.file, { kind: StmtKindTag.Return, value: import2 }, this.pos);
    const body = fileInList<StmtId>(this.file, [statement]);
    const function_ = fileInAddFn(
      this.file,
      new Func(
        FnKind.Expr,
        /* flags */ 0,
        /* name */ this.atoms.intern(letters("anonymous")),
        this.pos,
        /* typeParams */ EMPTY_SPAN,
        params,
        /* thisParam */ PARAM_ID_NONE,
        /* ret */ TYPE_NODE_ID_NONE,
        { kind: FnBodyKind.Block, value: body },
        /* anchor */ this.pos,
        /* start */ this.pos,
        /* textStart */ this.pos,
        this.file.isStrict,
        this.file.isStrictBySyntax,
      ),
    );
    this.written.addText("function anonymous(");
    const partsName = parts.parameter;
    if (partsName !== null) this.written.add(this.atoms.bytes(partsName));
    this.written.addShort(0xa7b20290an, 5);
    this.written.add(this.atoms.bytes(parts.body));
    this.written.addShort(0x7d0an, 2);
    this.file.functionsWrittenByLoader.push(new FunctionWrittenByLoader(function_));
    return { kind: ExprKindTag.Fn, value: function_ };
  }

  write(this: Pinned<Writer>, found: Pinned<EvaluatedImport>): void {
    const written = this.file.exprs.room[found.expression];
    this.pos = written.pos;
    this.end = written.end;
    const parts = found.function_;
    const kind = parts !== null ? this.function(parts, found.argument) : this.import(null, found.argument);
    let expression: ExprId;
    if (this.file.isJs) {
      const id = found.expression;
      this.file.exprs.room[id] = this.file.exprs.room[id].withKind(kind);
      expression = found.expression;
    } else {
      const expr = this.expression(kind);
      const ty = this.any();
      const id = found.expression;
      this.file.exprs.room[id] = this.file.exprs.room[id].withKind({ kind: ExprKindTag.As, expr, ty });
      expression = expr;
    }
    const foundFunction = found.function_;
    const parameter = foundFunction !== null ? foundFunction.parameter : null;
    const all: Lasting<u32[]> = parameter !== null ? [parameter] : [];
    const all2: Lasting<u32[]> = [found.text];
    const arguments_2 = pinned(new Vec<u32>());
    arguments_2.add(all);
    arguments_2.add(all2);
    fileInList(this.file, arguments_2.all());
    this.file.replacedEvaluations.push(new ReplacedEvaluation(expression));
  }
}

export function writeImportFunctions(atoms: Pinned<Interner>, hir: Pinned<FileInInArena>): TreeChange {
  const list = hir.textsWrittenByLoader;
  if ((list !== null ? list.all() : []).length !== 0 || !mayHoldImportInString(cowDeref_U8s(hir.text))) return TreeChange.Unchanged;
  const end = hir.exprs.length;
  const found = pinned(new Vec<Pinned<EvaluatedImport>>());
  for (let expression = 0; expression < end; expression++) {
    const evaluatedImport = findEvaluatedImport(hir, atoms, expression);
    if (evaluatedImport === null) continue;
    found.push(evaluatedImport);
  }
  const declaresFunction = declares(hir, atoms.intern(letters("Function")));
  const declaresEval = declares(hir, atoms.intern(letters("eval")));
  found.retain(it => {
    if (it.function_ !== null) return !declaresFunction;
    return !declaresEval;
  });
  if (found.length === 0) return TreeChange.Unchanged;
  const writer = pinned(new Writer(fileInFromFile(hir), atoms, /* pos */ 0, /* end */ 0, /* written */ new Buf()));
  for (const it of found.all()) writer.write(it);
  const { file, written } = writer;
  const endOfFile = cowDeref_U8s(file.text).length >>> 0;
  file.textsWrittenByLoader.push(new TextWrittenByLoader(endOfFile, endOfFile, atoms.intern(written.bytes())));
  hir.become(finishFile(file, atoms));
  return TreeChange.Changed;
}
