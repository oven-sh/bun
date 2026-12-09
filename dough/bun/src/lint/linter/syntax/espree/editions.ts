"use on demand";
"use among threads";
import { Buf, concat } from "../../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, endsWithText, isText } from "../../../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../../../rust/core.ts";
import { positionFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize } from "../../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../../common/records.ts";
import { Class, ExportSpec, Func, ImportSpec, KeyKindTag, Member, Param, type Prop } from "../../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag } from "../../../ast/expr.ts";
import { body, slice } from "../../../ast/index.ts";
import type { Ident } from "../../../ast/name.ts";
import { nodeAncestors, nodeParent } from "../../../ast/node.ts";
import { Pat, PatElem as AstPatPatElem, PatKindTag, PatProp as AstPatPatProp, PatTag } from "../../../ast/pat.ts";
import { patInTree } from "../../../ast/reach.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../../ast/stmt.ts";
import { type Node, NodeKind } from "../../../ast/walk.ts";
import { ValidatorIgnoreAsHandler } from "../../../behind.ts";
import { LANGUAGE_OPTIONS_LATEST_ECMA_VERSION, SourceType } from "../../../language.ts";
import { parseListConfig } from "../../comment.ts";
import { Label } from "../../directives.ts";
import { configComments } from "../../per-file.ts";
import {
  CANDIDATES_KINDS,
  type Candidates,
  checksAfterToken,
  checksBeforeToken,
  checksFail,
  checksFail_VecU8,
  checksIsStrict,
  checksReserved,
  checksTokenAt,
  checksUnexpected,
  checksWhenReadTo,
  isModuleSyntax,
} from "../espree.ts";
import type { Checks } from "./early.ts";
import { Mode, Options, ThrownValidatorSyntaxError, validatePattern } from "../../../regex/validator.ts";
import { type File, groupedExpr } from "../../../runner.ts";
import { skipTrivia } from "../../../tokens/index.ts";
import { BinOp, Chain, ExprTag, FnKind, MemberKind, PropKind, VarKind } from "../../../../sema/hir.ts";
import { JsonKind, jsonEq, jsonGet } from "../../../../sema/json.ts";

const NEWER_OPERATORS_TABLE: Lasting<ExprTag[]> = [ExprTag.Dot, ExprTag.Index, ExprTag.Call];
const WRITE_HASHBANG_TABLE: Lasting<Bytes[]> = [letters("\xe2\x80\xa8"), letters("\xe2\x80\xa9")];

/** `reservedWords[3]`, with a space on both sides of each word. */
const RESERVED_IN_ES3: Bytes = bytesOf(
  " abstract boolean byte char class double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile ",
);

/** `keywords[5]`, with a space on both sides of each word. */
const ES5_KEYWORDS: Bytes = bytesOf(
  " break case catch continue debugger default do else finally for function if return switch throw try var while with null true false instanceof typeof void delete new in this ",
);

/** The environments listed in `file`'s `/* eslint-env * /` comments. */
function environmentsInComments(file: File): Vec<Bytes> {
  if (!contains(file.hir.text, letters("eslint-env"))) return new Vec<Bytes>();
  const all = configComments(file);
  const vec = pinned(new Vec<Bytes>());
  for (const part of all) {
    if (part.label !== Label.Env) continue;
    for (const item of parseListConfig(slice(file, part.value)).all()) vec.push(item);
  }
  return vec.moved();
}

/** The error espree throws for invalid `parserOptions`, before it reads the file. */
export function invalidParserOptions(file: File): Pinned<Buf> | null {
  const eslint8 = file.language.eslint8;
  if (eslint8 === null) return null;
  try {
    eslint8.withEdition(environmentsInComments(file).all());
    return null;
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    return e.error;
  }
}

/**
 * True if acorn first parses `pat` as an expression. That's the case in an arrow function's parameters, and after a
 * `let` that it reads as an identifier.
 */
function isReadAsExpression(pat: Pat): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
  let found: boolean | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    let x: boolean | null;
    switch (it.kind) {
      case NodeKind.Param: {
        const param = it.value;
        x = param.func()?.isArrow() === true;
        break;
      }
      case NodeKind.VarDecl: {
        const declaration = it.value;
        let varKind = declaration.varKind() === VarKind.Let;
        if (varKind) {
          const parent = declaration.parent();
          varKind = parent.kind === NodeKind.Stmt && parent.value.kind().kind === StmtKindTag.Var;
        }
        x = varKind;
        break;
      }
      case NodeKind.Func:
      case NodeKind.Stmt:
        x = false;
        break;
      default:
        x = null;
    }
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found === true;
}

/** The expression statement that starts with `it`, if any. */
function statementStartingWith(it: Expr): Stmt | null {
  const start = it.span().start;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: it }));
  let found: Stmt | null | undefined = undefined;
  for (let node = iterator.next(); node !== null; node = iterator.next()) {
    const stmt =
      node.kind === NodeKind.Expr && node.value.outerSpan().start === start
        ? undefined
        : node.kind === NodeKind.Stmt && node.value.kind().kind === StmtKindTag.Expr && node.value.span().start === start
          ? node.value
          : null;
    if (stmt !== undefined) {
      found = stmt;
      break;
    }
  }
  return found !== undefined ? found : null;
}

/** acorn's message for the first thing in the string literal `source` that needs an edition later than `edition`. */
function newerInString(source: Bytes, edition: u32): string | null {
  let rest = source;
  for (;;) {
    const x = positionFrom(0, rest.length, i => {
      const it = rest[i];
      return it === 92 || it === 226;
    });
    if (x === null) return null;
    if (x > rest.length) return null;
    const x2 = cut(rest, x);
    if (x2.length >= 3 && x2[0] === ch("\\") && x2[1] === ch("u") && x2[2] === ch("{") && edition < 6) return "Unexpected token";
    let bytes: Bytes;
    if (
      (x2.length >= 4 && x2[0] === ch("\\") && x2[1] === 226 && x2[2] === 128 && (x2[3] === 168 || x2[3] === 169)) ||
      (x2.length >= 2 && x2[0] === ch("\\"))
    ) {
      const after =
        x2.length >= 4 && x2[0] === ch("\\") && x2[1] === 226 && x2[2] === 128 && (x2[3] === 168 || x2[3] === 169)
          ? cut(x2, 4)
          : x2.length >= 2 && x2[0] === ch("\\")
            ? cut(x2, 2)
            : unreachable();
      // A line separator after a backslash is a line continuation.
      bytes = after;
    } else {
      if (x2.length >= 3 && x2[0] === 226 && x2[1] === 128 && (x2[2] === 168 || x2[2] === 169) && edition < 10)
        return "Unterminated string constant";
      if (x2.length >= 1) {
        const after = cut(x2, 1);
        bytes = after;
      } else {
        return null;
      }
    }
    rest = bytes;
  }
}

/** Reports acorn's errors for syntax newer than the configured edition. */
export function checksEditions(self: Pinned<Checks>): void {
  const file = self.file;
  const language = self.file.language;
  const eslint8 = language.eslint8;
  let edition: u32 | ThrownVecU8;
  if (eslint8 !== null) {
    edition = caught((): u32 => eslint8.withEdition(environmentsInComments(file).all()), ThrownVecU8);
  } else {
    if (eslint8 === null && language.isOxlint) return;
    if (language.ecmaVersion === 3 || language.ecmaVersion === 5) {
      const languageEdition = language.ecmaVersion;
      edition = languageEdition;
    } else {
      const year = language.ecmaVersion;
      edition = Math.max(year - 2009, 0);
    }
  }
  // Invalid options are reported by `invalidParserOptions`, without looking at the file.
  if (!!(edition instanceof ThrownVecU8)) return;
  if (edition >= LANGUAGE_OPTIONS_LATEST_ECMA_VERSION - 2009) return;
  checksNewerDeclarations(self, edition);
  checksNewerStatements(self, edition);
  checksNewerFunctions(self, edition);
  checksNewerClasses(self, edition);
  checksNewerProperties(self, edition);
  checksNewerPatterns(self, edition);
  checksNewerOperators(self, edition);
  checksNewerExpressions(self, edition);
  checksNewerImports(self, edition);
  checksNewerLiterals(self, edition);
  checksNewerModuleSyntax(self, edition);
  if (edition === 3) {
    checksEs3ReservedWords(self);
    // oxlint has no editions.
    return;
  }
}

/** Before ES2015 the tokenizer reads `...` as three tokens. */
function checksDots(self: Pinned<Checks>, at: u32, edition: u32): void {
  "use inline";
  if (edition < 6) {
    checksFail(self, at, "Unexpected token .");
    return;
  }
  checksUnexpected(self, at);
}

function checksIsOutsideFunctions(self: Pinned<Checks>, node: Node): boolean {
  let at: Node | null = node;
  const next = (): Node | null => {
    const other = at;
    if (other === null) return null;
    let next2: Node | null;
    if (other.kind === NodeKind.File) {
      next2 = null;
    } else if (other.kind === NodeKind.Expr) {
      const it = other.value;
      const top2 = self.tops.top(it);
      const [top, above] = top2;
      const node: Node = top.eq2(it) ? above : { kind: NodeKind.Expr, value: top2[0] };
      next2 = node;
    } else {
      next2 = nodeParent(other);
    }
    at = next2;
    return next2;
  };
  let found: boolean = false;
  for (let it = next(); it !== null; it = next()) {
    if (it.kind === NodeKind.Func) {
      found = true;
      break;
    }
  }
  return !found;
}

/** True if the token before `close`, the closing token of a list, is a comma. */
function checksHasCommaBefore(self: Pinned<Checks>, close: u32): boolean {
  "use inline";
  return isText(checksTokenAt(self, checksBeforeToken(self, close)), ",");
}

/** `let`, `const`, `using`, `class`, `import`, `export` */
function checksNewerDeclarations(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  for (const item of file.stmtsOf(StmtTag.Var)) {
    const it = Stmt.fromRaw(file, item);
    const kind2 = it.kind();
    if (kind2.kind !== StmtKindTag.Var) continue;
    const varDecl = kind2.value.first(VarDecl);
    const kind = varDecl !== null ? varDecl.varKind() : null;
    const start = it.spanWithoutExport().start;
    if (kind !== null && kind === VarKind.Using) {
      // acorn reads these as identifiers and fails at the next token.
      checksUnexpected(self, checksAfterToken(self, start));
    } else if (kind !== null && kind === VarKind.AwaitUsing) {
      checksUnexpected(self, checksAfterToken(self, checksAfterToken(self, start)));
    } else if (kind !== null && kind === VarKind.Const && edition === 5) {
      checksReserved(self, start);
    } else if (kind !== null && kind === VarKind.Const && edition === 3) {
      checksUnexpected(self, checksAfterToken(self, start));
    } else if (kind !== null && kind === VarKind.Let && edition < 6) {
      checksLetAsIdentifier(self, it, start, edition);
    }
  }
  if (edition >= 6) return;
  const first = body(file).find(Stmt, stmt => isModuleSyntax(stmt));
  if (first !== null) checksReserved(self, first.span().start);
  const end = file.hir.classes.length;
  for (let i = 0; i < end; i++) {
    const class_ = Class.fromRaw(file, i >>> 0);
    if (!class_.isInTree()) continue;
    checksReserved(self, class_.keywordSpan().start);
  }
}

/** `it` is a `let` declaration whose `let` is at `start`. */
function checksLetAsIdentifier(self: Pinned<Checks>, it: Stmt, start: u32, edition: u32): void {
  if (edition >= 5 && checksIsStrict(self, { kind: NodeKind.Stmt, value: it })) {
    checksReserved(self, start);
    return;
  }
  const next = checksAfterToken(self, start);
  const between = start <= next && next <= self.file.hir.text.length ? cut(self.file.hir.text, start, next) : null;
  const isOnNextLine = between !== null && indexOfAny(between, letters("\n\r")) !== null;
  const parent = it.parent();
  const isInHead = parent.kind === NodeKind.Stmt && parent.value.isLoop();
  // `let[a] = b` is an assignment, and after a line break `let` is a complete expression statement.
  if (!isText(checksTokenAt(self, next), "[") && (isInHead || !isOnNextLine)) checksUnexpected(self, next);
}

/** `for`-`of`, `for await`, `catch` without a parameter */
function checksNewerStatements(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  if (edition >= 13) return;
  for (const item of file.stmtsOf(StmtTag.ForOf)) {
    const it = Stmt.fromRaw(file, item);
    const kind = it.kind();
    if (kind.kind !== StmtKindTag.ForOf) continue;
    const { left, isAwait } = kind;
    if (isAwait && (edition < 9 || checksIsOutsideFunctions(self, { kind: NodeKind.Stmt, value: it })))
      checksUnexpected(self, checksAfterToken(self, it.span().start));
    if (edition < 6) {
      const kind = left.kind();
      const at = kind.kind === StmtKindTag.Expr ? kind.value.outerSpan().end : left.span().end;
      checksUnexpected(self, at);
    }
  }
  if (edition >= 10) return;
  for (const item of file.stmtsOf(StmtTag.Try)) {
    const it = Stmt.fromRaw(file, item);
    const kind = it.kind();
    if (kind.kind === StmtKindTag.Try && kind.param === null && kind.handler !== null) checksUnexpected(self, kind.handler.span().start);
  }
  if (edition >= 6) return;
  for (const item of file.stmtsOf(StmtTag.ForIn)) {
    const it = Stmt.fromRaw(file, item);
    const kind = it.kind();
    if (kind.kind === StmtKindTag.ForIn) {
      const kind2 = kind.left.kind();
      if (kind2.kind === StmtKindTag.Expr) {
        const target = kind2.value;
        checksPatternAsTarget(self, target, target.outerSpan().end);
      }
    }
  }
}

/**
 * Before ES2015 an array or object literal can't be assigned to. `noticed` is the offset of the token that makes
 * `target` a target.
 */
function checksPatternAsTarget(self: Pinned<Checks>, target: Expr, noticed: u32): void {
  const kind = target.kind();
  if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object) {
    checksWhenReadTo(self, noticed, checks => {
      checksFail(checks, target.span().start, "Assigning to rvalue");
    });
  }
}

/** `async`, `function*`, `=>`, and newer parameter syntax */
function checksNewerFunctions(self: Pinned<Checks>, edition: u32): void {
  if (edition >= 9) return;
  const end = self.file.hir.fns.length;
  for (let i = 0; i < end; i++) {
    const it = Func.fromRaw(self.file, i >>> 0);
    if (!it.isInTree()) continue;
    const kind = it.kind();
    if (kind === FnKind.Decl || kind === FnKind.Expr) {
      const start = it.estreeSpan().start;
      const keyword = it.isAsync() ? checksAfterToken(self, start) : start;
      if (it.isAsync() && edition < 8) checksUnexpected(self, keyword);
      if (it.isGenerator() && (edition < 6 || it.isAsync())) checksUnexpected(self, checksAfterToken(self, keyword));
    } else if (kind === FnKind.Arrow) {
      checksArrow(self, it, edition);
    }
    checksNewerParameters(self, it, edition);
  }
}

function checksArrow(self: Pinned<Checks>, it: Func, edition: u32): void {
  const arrow = it.arrowSpan();
  if (arrow === null) return;
  const since = it.isAsync() ? 8 : 6;
  if (edition >= since) return;
  const start = it.estreeSpan().start;
  const params = it.params();
  const close = it.closeParen();
  const first = params.first(Param);
  if (first !== null && close === null && it.isAsync()) {
    // `async` is an identifier, and another identifier can't follow it.
    checksUnexpected(self, first.span().start);
    return;
  }
  if (it.isAsync() && edition >= 6) {
    // `async(a)` is parsed as a call.
    checksUnexpected(self, arrow.start);
    return;
  }
  if (first === null && close !== null && !it.isAsync()) {
    checksUnexpected(self, close);
    return;
  }
  if (first !== null) {
    if (
      !it.isAsync() &&
      params.getLen(Param) === 1 &&
      first.default() === null &&
      !first.isRest() &&
      first.pat().kind().kind === PatKindTag.Ident
    ) {
      // `a = > b`
      checksUnexpected(self, (arrow.start + 1) >>> 0);
      return;
    }
  }
  checksWhenReadTo(self, arrow.start, checks => {
    checksFail(checks, start, "Assigning to rvalue");
  });
}

function checksNewerParameters(self: Pinned<Checks>, it: Func, edition: u32): void {
  const params = it.params();
  if (edition < 8 && !params.isEmpty(Param)) {
    const close = it.closeParen();
    if (close !== null && checksHasCommaBefore(self, close)) checksUnexpected(self, close);
  }
  if (edition >= 7) return;
  for (const param of params.each(Param)) {
    if (param.isRest() && edition < 6) {
      checksDots(self, param.spanWithoutModifiers().start, edition);
    } else {
      if (param.isRest() && param.pat().kind().kind !== PatKindTag.Ident) checksUnexpected(self, param.pat().span().start);
    }
    // An arrow function's default is parsed as an assignment.
    if (edition < 6 && !it.isArrow()) {
      const default_ = param.default();
      if (default_ !== null) checksUnexpected(self, checksBeforeToken(self, default_.outerSpan().start));
    }
  }
}

/** `async a() {}`, `*a() {}`. `key` is the start of the name. */
function checksMethod(self: Pinned<Checks>, func: Func | null, key: u32, edition: u32): void {
  if (func === null) return;
  const isNewer = (func.isAsync() && edition < 8) || (func.isGenerator() && (edition < 6 || (func.isAsync() && edition < 9)));
  if (isNewer) checksUnexpected(self, func.isGenerator() ? checksBeforeToken(self, key) : key);
}

/** Fields, private names, static blocks */
function checksNewerClasses(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  if (!(edition >= 6 && edition < 13)) return;
  const end = file.hir.classes.length;
  for (let i = 0; i < end; i++) {
    const class_ = Class.fromRaw(file, i >>> 0);
    if (!class_.isInTree()) continue;
    for (const member of class_.members().each(Member)) {
      if (member.kind() === MemberKind.StaticBlock) checksUnexpected(self, checksAfterToken(self, member.span().start));
      const key = member.key();
      if (key === null) continue;
      const span = key.span(file);
      if (key.isPrivate()) checksFail(self, span.start, "Unexpected character '#'");
      // acorn expects a method's parameters after the key.
      if (member.kind() === MemberKind.Property) checksUnexpected(self, span.end);
      checksMethod(self, member.func(), span.start, edition);
    }
  }
}

function checksNewerProperties(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  if (edition < 9) {
    file.everyProp(prop => {
      checksProperty(self, prop, edition);
    });
  }
}

/** A property of an object literal. */
function checksProperty(self: Pinned<Checks>, prop: Prop, edition: u32): void {
  if (prop.isJsxAttribute() || prop.isImportAttribute()) return;
  if (prop.kind() === PropKind.Spread) {
    checksDots(self, prop.span().start, edition);
    return;
  }
  const key = prop.key();
  if (key === null) return;
  const kind = prop.kind();
  const span = key.span(self.file);
  const func = prop.func();
  checksMethod(self, func !== null && kind === PropKind.Method ? func : null, span.start, edition);
  if (edition >= 6) return;
  const isAccessor = kind === PropKind.Getter || kind === PropKind.Setter;
  if (key.isComputed() || (isAccessor && edition === 3)) {
    checksUnexpected(self, span.start);
    return;
  }
  if (kind === PropKind.Shorthand || kind === PropKind.Method) checksUnexpected(self, span.end);
}

/** Destructuring patterns in `var`, parameters and `catch` */
function checksNewerPatterns(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  if (edition >= 9) return;
  const all = file.hir.patProps;
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const it = AstPatPatProp.fromRaw(file, i >>> 0);
    if (patInTree(file, it.value().id) === null) continue;
    const key = it.key();
    if (key === null) {
      checksDots(self, raw.pos, edition);
      continue;
    }
    if (edition < 6 && key.isComputed()) checksUnexpected(self, key.span(file).start);
    else if (edition < 6 && it.isShorthand()) checksUnexpected(self, key.span(file).end);
  }
  if (edition >= 6) return;
  const patElems = file.hir.patElems;
  for (let i = 0; i < patElems.length; i++) {
    const raw = patElems[i];
    const pat = AstPatPatElem.fromRaw(file, i >>> 0).pat();
    if (raw.isRest && pat !== null && patInTree(file, pat.id) !== null) checksDots(self, raw.start, edition);
  }
  for (const tag of [PatTag.Object, PatTag.Array] as const) {
    for (const id of file.patsOf(tag)) {
      const pat = Pat.fromRaw(file, id);
      if (!isReadAsExpression(pat)) checksUnexpected(self, pat.span().start);
    }
  }
}

/** `**`, `??`, `?.`, `&&=`, and destructuring assignment */
function checksNewerOperators(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  const text = self.file.hir.text;
  if (edition >= 12) return;
  const file2 = self.file;
  const candidates2 = self.candidates;
  const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Assign) ? candidates2 : null;
  const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Assign) : [];
  const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Assign) : [];
  const end = all.length + found.length;
  for (let i = 0; i < end; i++) {
    let it: Expr;
    if (i < all.length) {
      const id = all[i];
      it = groupedExpr(file2, id);
    } else {
      it = Expr.fromRaw(file2, found[i - all.length][1]);
    }
    const kind = it.kind();
    const operator = it.operatorSpan();
    if (!(kind.kind === ExprKindTag.Assign && operator !== null)) continue;
    const op: BinOp | null = kind.op !== 255 ? (kind.op as BinOp) : null;
    const target = kind.target;
    // How many bytes of the operator acorn reads as the first token.
    const read: u32 | null =
      op !== null && op === BinOp.Pow
        ? edition < 7
          ? 1
          : null
        : op !== null && op === BinOp.Nullish && edition < 11
          ? 1
          : op !== null && (op === BinOp.Nullish || op === BinOp.And || op === BinOp.Or)
            ? 2
            : null;
    if (read !== null) checksUnexpected(self, (operator.start + read) >>> 0);
    if (op === null && edition < 6) checksPatternAsTarget(self, target, operator.start);
  }
  if (edition >= 11) return;
  if (contains(text, letters("**")) || contains(text, letters("??"))) {
    const file = self.file;
    const candidates = self.candidates;
    const candidates2 = candidates !== null && CANDIDATES_KINDS.includes(ExprTag.Binary) ? candidates : null;
    const all: Lasting<u32[]> = candidates2 === null ? file.exprsOf(ExprTag.Binary) : [];
    const found: Lasting<[u8, u32][]> = candidates2 !== null ? candidates2.withKind(ExprTag.Binary) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: Expr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = Expr.fromRaw(file, found[i - all.length][1]);
      }
      const op = it.binaryOp();
      const isNewer = op !== null && op === BinOp.Pow ? edition < 7 : op === BinOp.Nullish;
      if (isNewer) {
        const operator = it.operatorSpan();
        if (operator !== null) checksUnexpected(self, (operator.start + 1) >>> 0);
      }
    }
  }
  if (!contains(text, letters("?."))) return;
  for (const tag of NEWER_OPERATORS_TABLE) {
    for (const item of file.exprsOf(tag)) {
      const it = groupedExpr(file, item);
      if (it.chain() === Chain.Start) {
        const before = it.object() ?? it.callee();
        if (before !== null) {
          // `a ? .b`
          const question = skipTrivia(text, before.outerSpan().end);
          checksFail(self, (question + 1) >>> 0, "Unexpected token .");
        }
      }
    }
  }
}

/** Templates, `...`, `new.target`, private names, `await` outside of functions, a comma after the last argument */
function checksNewerExpressions(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  const text = self.file.hir.text;
  if (edition >= 13) return;
  if (containsChar(text, ch("#"))) {
    const file = self.file;
    const candidates2 = self.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Dot) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Dot) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Dot) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: Expr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file, id);
      } else {
        it = Expr.fromRaw(file, found[i - all.length][1]);
      }
      if (it.isPrivateMember()) {
        const name = it.memberNameStart();
        if (name !== null) checksFail(self, name, "Unexpected character '#'");
      }
    }
    const file2 = self.file;
    const candidates3 = self.candidates;
    const candidates4 = candidates3 !== null && CANDIDATES_KINDS.includes(ExprTag.PrivateIdentifier) ? candidates3 : null;
    const all2: Lasting<u32[]> = candidates4 === null ? file2.exprsOf(ExprTag.PrivateIdentifier) : [];
    const found2: Lasting<[u8, u32][]> = candidates4 !== null ? candidates4.withKind(ExprTag.PrivateIdentifier) : [];
    const end2 = all2.length + found2.length;
    for (let i = 0; i < end2; i++) {
      let it: Expr;
      if (i < all2.length) {
        const id = all2[i];
        it = groupedExpr(file2, id);
      } else {
        it = Expr.fromRaw(file2, found2[i - all2.length][1]);
      }
      checksFail(self, it.span().start, "Unexpected character '#'");
    }
  }
  if (file.language.sourceType === SourceType.Module) {
    const file2 = self.file;
    const candidates2 = self.candidates;
    const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Await) ? candidates2 : null;
    const all: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.Await) : [];
    const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Await) : [];
    const end = all.length + found.length;
    for (let i = 0; i < end; i++) {
      let it: Expr;
      if (i < all.length) {
        const id = all[i];
        it = groupedExpr(file2, id);
      } else {
        it = Expr.fromRaw(file2, found[i - all.length][1]);
      }
      if (checksIsOutsideFunctions(self, { kind: NodeKind.Expr, value: it })) {
        const message = "Cannot use keyword 'await' outside an async function";
        checksFail(self, it.span().start, message);
      }
    }
  }
  if (edition >= 8) return;
  const all: Lasting<ExprTag[]> = [ExprTag.Call, ExprTag.New];
  for (const tag of all) {
    for (const item of file.exprsOf(tag)) {
      const it = groupedExpr(file, item);
      const kind = it.kind();
      if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) continue;
      const call = kind.value;
      if (!call.args().isEmpty(Expr)) {
        const close = call.closeParen();
        if (close !== null && checksHasCommaBefore(self, close)) checksUnexpected(self, close);
      }
    }
  }
  if (edition >= 6) return;
  for (const item of file.exprsOf(ExprTag.Template)) {
    const it = groupedExpr(file, item);
    checksFail(self, it.span().start, "Unexpected character '`'");
  }
  const file2 = self.file;
  const candidates2: Candidates | null = self.candidates;
  const candidates: Candidates | null = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.TaggedTemplate) ? candidates2 : null;
  const all2: Lasting<u32[]> = candidates === null ? file2.exprsOf(ExprTag.TaggedTemplate) : [];
  const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.TaggedTemplate) : [];
  const end = all2.length + found.length;
  for (let i = 0; i < end; i++) {
    let it: Expr;
    if (i < all2.length) {
      const id = all2[i];
      it = groupedExpr(file2, id);
    } else {
      it = Expr.fromRaw(file2, found[i - all2.length][1]);
    }
    const kind: ExprKind = it.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      const template: Expr | null = call.template();
      if (template !== null) checksFail(self, template.span().start, "Unexpected character '`'");
    }
  }
  for (const item of file.exprsOf(ExprTag.Spread)) {
    const it = groupedExpr(file, item);
    checksDots(self, it.span().start, edition);
  }
  const file3 = self.file;
  const candidates3 = self.candidates;
  const candidates4 = candidates3 !== null && CANDIDATES_KINDS.includes(ExprTag.NewTarget) ? candidates3 : null;
  const all3: Lasting<u32[]> = candidates4 === null ? file3.exprsOf(ExprTag.NewTarget) : [];
  const found2: Lasting<[u8, u32][]> = candidates4 !== null ? candidates4.withKind(ExprTag.NewTarget) : [];
  const end2 = all3.length + found2.length;
  for (let i = 0; i < end2; i++) {
    let it: Expr;
    if (i < all3.length) {
      const id = all3[i];
      it = groupedExpr(file3, id);
    } else {
      it = Expr.fromRaw(file3, found2[i - all3.length][1]);
    }
    checksUnexpected(self, checksAfterToken(self, it.span().start));
  }
}

/** `import()`, `import.meta` */
function checksNewerImports(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  const text = self.file.hir.text;
  const isModule = file.language.sourceType === SourceType.Module;
  const all: Lasting<ExprTag[]> = [ExprTag.ImportCall, ExprTag.ImportMeta];
  for (const tag of all) {
    for (const item of file.exprsOf(tag)) {
      const it = groupedExpr(file, item);
      const start = it.span().start;
      const statement = statementStartingWith(it);
      if (edition < 6) {
        checksReserved(self, start);
      } else if (edition < 16) {
        if (edition >= 11) {
          checksSecondArgumentOfImport(self, it, text);
        } else if (statement === null) {
          checksUnexpected(self, start);
        } else {
          if (statement !== null && statement.parent().kind !== NodeKind.File) {
            // acorn parses it as an import declaration.
            checksFail(self, start, "'import' and 'export' may only appear at the top level");
          } else if (statement !== null && isModule) {
            checksUnexpected(self, checksAfterToken(self, start));
          } else {
            checksFail(self, start, "'import' and 'export' may appear only with 'sourceType: module'");
          }
        }
      }
    }
  }
}

/** ES2025 added `import(a, b)`. */
function checksSecondArgumentOfImport(self: Pinned<Checks>, it: Expr, text: Bytes): void {
  const kind = it.kind();
  if (kind.kind !== ExprKindTag.ImportCall) return;
  const left = pinned(kind.args.iter());
  let first: Expr | null = null;
  for (let next = left.next(Expr); next !== null; next = left.next(Expr)) {
    if (next.isMissing()) continue;
    first = next;
    break;
  }
  if (first === null) return;
  const comma = skipTrivia(text, first.outerSpan().end);
  if (!(comma < text.length && text[comma] === ch(","))) return;
  let expr: Expr | null = null;
  for (let next = left.next(Expr); next !== null; next = left.next(Expr)) {
    if (next.isMissing()) continue;
    expr = next;
    break;
  }
  if (expr !== null) {
    checksUnexpected(self, comma);
    return;
  }
  checksFail(self, comma, "Trailing comma is not allowed in import()");
}

function checksNewerLiterals(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  const text = self.file.hir.text;
  checksNewerRegularExpressions(self, edition);
  if (edition >= 12) return;
  const all: Lasting<ExprTag[]> = [ExprTag.Number, ExprTag.BigInt];
  for (const tag of all) {
    for (const item of file.exprsOf(tag)) {
      const it = groupedExpr(file, item);
      const source: Bytes = slice(file, it.span());
      const hasNewerPrefix =
        edition < 6 &&
        source.length >= 2 &&
        source[0] === ch("0") &&
        (source[1] === ch("b") || source[1] === ch("B") || source[1] === ch("o") || source[1] === ch("O"));
      // Where the tokenizer thinks the number ends.
      const separator = indexOfCharUsize(source, ch("_"));
      const end: usize | null = hasNewerPrefix
        ? 1
        : separator === null && edition < 11 && endsWithText(source, "n")
          ? source.length - 1
          : separator;
      if (end !== null) {
        const message = "Identifier directly after number";
        checksFail(self, (it.span().start + (end >>> 0)) >>> 0, message);
      }
    }
  }
  const looksForSeparators = edition < 10 && WRITE_HASHBANG_TABLE.some(x => contains(text, x));
  const looksForBraces = edition < 6 && contains(text, letters("\\u{"));
  if (!looksForSeparators && !looksForBraces) return;
  for (const item of file.exprsOf(ExprTag.String)) {
    const it = groupedExpr(file, item);
    const source = slice(file, it.span());
    if (!(source.length > 0 && (source[0] === 34 || source[0] === 39))) continue;
    const message = newerInString(source, edition);
    if (message !== null) checksFail(self, it.span().start, message);
  }
}

/** `validateRegExpFlags`, `validateRegExpPattern` */
function checksNewerRegularExpressions(self: Pinned<Checks>, edition: u32): void {
  const year = edition < 6 ? 5 : (edition + 2009) >>> 0;
  const file = self.file;
  const candidates2 = self.candidates;
  const candidates = candidates2 !== null && CANDIDATES_KINDS.includes(ExprTag.Regex) ? candidates2 : null;
  const all: Lasting<u32[]> = candidates === null ? file.exprsOf(ExprTag.Regex) : [];
  const found: Lasting<[u8, u32][]> = candidates !== null ? candidates.withKind(ExprTag.Regex) : [];
  const end = all.length + found.length;
  for (let i = 0; i < end; i++) {
    let it: Expr;
    if (i < all.length) {
      const id = all[i];
      it = groupedExpr(file, id);
    } else {
      it = Expr.fromRaw(file, found[i - all.length][1]);
    }
    const kind = it.kind();
    if (kind.kind !== ExprKindTag.Regex) continue;
    const literal = kind.value;
    const pattern = literal.pattern();
    const flags = literal.flags();
    const at = (it.span().start + 1) >>> 0;
    let holds: boolean = false;
    for (const flag of flags) {
      let x: u32;
      switch (flag) {
        case ch("u"):
        case ch("y"):
          x = 6;
          break;
        case ch("s"):
          x = 9;
          break;
        case ch("d"):
          x = 13;
          break;
        case ch("v"):
          x = 15;
          break;
        default:
          x = 0;
      }
      if (x > edition) {
        holds = true;
        break;
      }
    }
    if (holds) {
      checksFail(self, at, "Invalid regular expression flag");
    } else {
      const result = failureOf(
        () => validatePattern(pattern, Mode.fromFlags(flags), Options.getEcmaVersion(year), new ValidatorIgnoreAsHandler()),
        ThrownValidatorSyntaxError,
      );
      if (result instanceof ThrownValidatorSyntaxError) {
        const error = result.error;
        const message = pinned(concat(letters("Invalid regular expression: /"), pattern, letters("/: "), bytesNear(error.getReason())));
        checksFail_VecU8(self, at, message);
      }
    }
  }
}

/** `export * as a`, string names, `with { type: "json" }` */
function checksNewerModuleSyntax(self: Pinned<Checks>, edition: u32): void {
  const file = self.file;
  if (file.language.sourceType !== SourceType.Module) return;
  for (const it of body(file).each(Stmt)) {
    const kind = it.kind();
    let names: Pinned<Vec<Ident>>;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const all = pinned(new Vec<Ident>());
        for (const importSpec of import_.named().each(ImportSpec)) all.push(importSpec.imported());
        names = all;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const all = pinned(new Vec<Ident>());
        for (const it of export_.items().each(ExportSpec)) {
          const idents: Lasting<Ident[]> = [it.local(), it.exported()];
          for (const ident of idents) all.push(ident);
        }
        names = all;
        break;
      }
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        if (alias !== null && edition < 11) checksUnexpected(self, checksBeforeToken(self, alias.start));
        const all: Lasting<Ident[]> = alias !== null ? [alias] : [];
        names = vecOf(all);
        break;
      }
      default:
        continue;
    }
    for (const name of names.all()) {
      if (!(edition < 13 && name.isString())) continue;
      checksUnexpected(self, name.start);
    }
    // ES2025 added import attributes.
    const attributes = it.importAttributes();
    if (attributes !== null && edition < 16) checksUnexpected(self, attributes.keywordSpan().start);
  }
}

/** `checkUnreserved` for the word at `at`. */
function checksCheckEs3Word(self: Pinned<Checks>, at: u32): void {
  const word = checksTokenAt(self, at);
  const spaced = pinned(concat(letters(" "), word, letters(" ")));
  if (contains(ES5_KEYWORDS, spaced.bytes())) {
    checksFail_VecU8(self, at, concat(letters("Unexpected keyword '"), word, letters("'")));
    return;
  }
  if (contains(RESERVED_IN_ES3, spaced.bytes())) checksReserved(self, at);
}

/** ES3 reserves more words, even as property names, and doesn't allow a trailing comma in an object literal. */
function checksEs3ReservedWords(self: Pinned<Checks>): void {
  const file = self.file;
  for (const item of file.exprsOf(ExprTag.Object)) {
    const it = groupedExpr(file, item);
    const close = Math.max(it.span().end - 1, 0);
    if (checksHasCommaBefore(self, close)) checksUnexpected(self, close);
  }
  const json = jsonGet(file.language.parserOptions, letters("allowReserved"));
  if (json !== null && jsonEq(json, { kind: JsonKind.Bool, value: true })) return;
  for (const item of file.exprsOf(ExprTag.Ident)) {
    const it = groupedExpr(file, item);
    checksCheckEs3Word(self, it.span().start);
  }
  for (const item of file.exprsOf(ExprTag.Dot)) {
    const it = groupedExpr(file, item);
    const name = it.memberNameStart();
    if (name !== null) checksCheckEs3Word(self, name);
  }
  for (const id of file.patsOf(PatTag.Ident)) checksCheckEs3Word(self, Pat.fromRaw(file, id).span().start);
  const end = file.hir.fns.length;
  for (let i = 0; i < end; i++) {
    const fromRaw = Func.fromRaw(file, i >>> 0);
    if (!fromRaw.isInTree()) continue;
    const name = fromRaw.getName();
    if (name === null) continue;
    checksCheckEs3Word(self, name.start);
  }
  for (const item of file.stmtsOf(StmtTag.Labeled)) {
    const it = Stmt.fromRaw(file, item);
    checksCheckEs3Word(self, it.span().start);
  }
  file.everyProp(prop => {
    const key = prop.key();
    if (key !== null) {
      if (key.kind.kind === KeyKindTag.Ident && !prop.isJsxAttribute()) {
        checksCheckEs3Word(self, key.span(file).start);
        return;
      }
    }
  });
}
