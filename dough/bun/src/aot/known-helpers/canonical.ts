"use on demand";
"use among threads";
import { Buf, bytesOf32, listed, orderOfBytes, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, startsWith } from "../../../rust/bytes.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, bitsOf, subarray } from "dough";
import type { FindInput } from "./find.ts";
import { hasFixedBinding } from "./quiet.ts";
import { WITHOUT_CR_TABLE, WRITE_TO_HASHER_TABLE, WRITE_TO_HASHER_TABLE_4 } from "../../common/tables.ts";
import { ATOM_NONE, KNOWN_undefined, type SemaAtom } from "../../sema/atom.ts";
import { type Decl, DeclKind, type SymbolId, symbolIdIsNone } from "../../sema/bind/index.ts";
import { BindingTag, CodeUnitKind } from "../../sema/bind/runtime.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  atomFrom,
  caseIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  fileInTemplateTexts,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  varDeclIdFrom,
  varDeclIdIsSome,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../sema/node.ts";

const EXPRESSION_TABLE: Inline<Bytes, 6> = new Uint8Array([0, 0, 1, 2, 3, 4]);

const EXPRESSION_TABLE_2: Bytes = listed([21]);

const EXPRESSION_TABLE_3: Bytes = listed([22]);

const EXPRESSION_TABLE_4: Bytes = listed([23]);

const STATEMENT_TABLE: Bytes = listed([6]);

const STATEMENT_TABLE_2: Bytes = listed([7]);

const STATEMENT_TABLE_3: Bytes = listed([8]);

const STATEMENT_TABLE_4: Bytes = listed([10]);

const STATEMENT_TABLE_5: Bytes = listed([11]);

const STATEMENT_TABLE_6: Bytes = listed([14]);

const STATEMENT_TABLE_7: Bytes = listed([15]);

function equalsOuterName(outerName: OuterName, outerName2: OuterName): boolean {
  switch (outerName.kind) {
    case OuterNameKind.Symbol:
      return outerName2.kind === OuterNameKind.Symbol && outerName.value === outerName2.value;
    case OuterNameKind.Free:
      return outerName2.kind === OuterNameKind.Free && outerName.value === outerName2.value;
  }
}

export const enum OuterNameKind {
  Symbol,
  Free,
}
export type OuterName =
  { readonly kind: OuterNameKind.Symbol; readonly value: SymbolId } | { readonly kind: OuterNameKind.Free; readonly value: SemaAtom };

export class CanonicalFunction implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly outerNames: Pinned<Vec<OuterName>>,
    readonly innerFunctions: Pinned<Vec<FnId>>,
    readonly globals: Pinned<Vec<ExprId>>,
  ) {}
}

export class CanonicalInput implements Value {
  constructor(
    readonly file: Pinned<FindInput>,
    readonly maxBytes: usize,
    readonly isOuterName: (a: SemaAtom) => boolean,
    /** The only functions of interest, in ascending order. */
    readonly known: Lasting<Bytes[]> | null,
  ) {}
}

export const enum CanonicalBodyKind {
  Missing,
  Expression,
  Statements,
}
export type CanonicalBody =
  | { readonly kind: CanonicalBodyKind.Missing }
  | { readonly kind: CanonicalBodyKind.Expression; readonly value: ExprId }
  | { readonly kind: CanonicalBodyKind.Statements; readonly value: IdList<StmtId> };

function declaresInItsBlock(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      const all: Pinned<Vec<VarDeclId>> = new Vec<u32>();
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(varDeclIdFrom(i));
      let left = all.all();
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (hir.varDecls[item].kind !== VarKind.Var) {
          found = true;
          break;
        }
      }
      return found;
    }
    case StmtKindTag.Fn:
    case StmtKindTag.Class:
      return true;
    case StmtKindTag.Labeled:
      return declaresInItsBlock(hir, kind.body);
    default:
      return false;
  }
}

export function canonicalStatement(hir: Pinned<FileInInArena>, statement: StmtId): StmtId {
  for (;;) {
    const kind = hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Block) break;
    const statements = kind.value;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    let inner = subarray(all, from, to);
    const left = inner;
    if (left.length > 0) inner = subarray(left, 1);
    const only = left.length > 0 ? left[0] : null;
    const left2 = inner;
    if (left2.length > 0) inner = subarray(left2, 1);
    if (!(only !== null && left2.length === 0)) break;
    if (declaresInItsBlock(hir, only)) break;
    statement = only;
  }
  return statement;
}

export function canonicalBody(hir: Pinned<FileInInArena>, function_: FnId): CanonicalBody {
  const record = hir.fns[function_];
  const body = record.body;
  let statements: IdList<StmtId>;
  switch (body.kind) {
    case FnBodyKind.None:
      return { kind: CanonicalBodyKind.Missing };
    case FnBodyKind.Expr: {
      const body2 = body.value;
      return { kind: CanonicalBodyKind.Expression, value: body2 };
    }
    case FnBodyKind.Block:
      statements = body.value;
      break;
  }
  const range = statements.range();
  const all = hir.ids;
  const [from, to] = range;
  let inner = subarray(all, from, to);
  const kind = record.kind;
  const left = inner;
  if (left.length > 0) inner = subarray(left, 1);
  const only = left.length > 0 ? left[0] : null;
  const left2 = inner;
  if (left2.length > 0) inner = subarray(left2, 1);
  if (!(kind === FnKind.Arrow && only !== null && left2.length === 0)) return { kind: CanonicalBodyKind.Statements, value: statements };
  const id = canonicalStatement(hir, only);
  const kind2 = hir.stmts[id].kind;
  if (kind2.kind === StmtKindTag.Return) {
    const exprId = kind2.value;
    if (exprIdIsSome(exprId)) return { kind: CanonicalBodyKind.Expression, value: exprId };
  }
  return { kind: CanonicalBodyKind.Statements, value: statements };
}

const enum Tag {
  None,
  Local,
  Outer,
  Global,
  Undefined,
  Arguments,
  CommonJs,
  End,
  Expression,
  Statement,
  Pattern,
  Function,
  Property,
  Declaration,
  Case,
}

const USUAL_BYTES: usize = 0x100;

class Writer implements Value {
  constructor(
    readonly input: CanonicalInput,
    readonly locals: Inline<Pinned<Vec<SymbolId>>>,
    readonly labels: Inline<Pinned<Vec<SemaAtom>>>,
    readonly found: CanonicalFunction,
    readonly root: FnId,
    public isUnsupported: boolean,
    /** Those of `CanonicalInput.known` that begin with the first `compared` bytes. */
    public known: Lasting<Bytes[]> | null,
    public compared: usize,
  ) {}

  isStopped(this: Pinned<Writer>): boolean {
    "use inline";
    const more = this.found.bytes.length > this.input.maxBytes || !this.mayBecomeKnown();
    this.isUnsupported ||= more;
    return this.isUnsupported;
  }

  mayBecomeKnown(this: Pinned<Writer>): boolean {
    const known = this.known;
    if (known === null) return true;
    const written = this.found.bytes.room.subarray(this.compared, this.found.bytes.length);
    if (written.length === 0) return known.length !== 0;
    const from = this.compared;
    const start = partitionPoint(known, 0, known.length, it => orderOfBytes(it.subarray(from), written) < 0);
    const count = partitionPoint(known, start, known.length, it => startsWith(it.subarray(from), written));
    this.known = subarray(known, start, start + count);
    this.compared = this.found.bytes.length;
    return count !== 0;
  }

  tag(this: Pinned<Writer>, tag: Tag): void {
    this.found.bytes.push(tag);
  }

  byte(this: Pinned<Writer>, byte: u8): void {
    this.found.bytes.push(byte);
  }

  number(this: Pinned<Writer>, number: u32): void {
    "use inline";
    for (const byte of bytesOf32(number)) this.found.bytes.push(byte);
  }

  text(this: Pinned<Writer>, text: SemaAtom): void {
    if (text === ATOM_NONE) {
      this.number(0xffffffff);
      return;
    }
    const bytes = this.input.file.atoms.bytes(text);
    this.number(bytes.length >>> 0);
    this.found.bytes.add(bytes);
  }

  declare(this: Pinned<Writer>, decl: Decl): void {
    const symbol = this.input.file.bound.declaredSymbol(decl);
    if (symbolIdIsNone(symbol)) {
      this.isUnsupported = true;
      return;
    }
    this.symbol(symbol);
  }

  symbol(this: Pinned<Writer>, symbol: SymbolId): void {
    const bound = this.input.file.bound;
    const codeUnit = bound.codeUnit(bound.symbolScope(symbol));
    const isDeclaredInside = codeUnit.kind === CodeUnitKind.Function && this.found.innerFunctions.all().includes(codeUnit.value);
    if (isDeclaredInside || symbol === bound.declaredSymbol({ kind: DeclKind.Fn, value: this.root })) {
      const all = this.locals.all();
      const known = positionFrom(0, all.length, i => all[i] === symbol);
      let index: usize;
      if (known !== null) {
        index = known;
      } else {
        this.locals.push(symbol);
        index = this.locals.length - 1;
      }
      this.tag(Tag.Local);
      this.number(index >>> 0);
      return;
    }
    this.outer({ kind: OuterNameKind.Symbol, value: symbol });
  }

  outer(this: Pinned<Writer>, name: OuterName): void {
    const all = this.found.outerNames.all();
    const known = positionFrom(0, all.length, i => equalsOuterName(all[i], name));
    let index: usize;
    if (known !== null) {
      index = known;
    } else {
      this.found.outerNames.push(name);
      index = this.found.outerNames.length - 1;
    }
    this.tag(Tag.Outer);
    this.number(index >>> 0);
  }

  identifier(this: Pinned<Writer>, expression: ExprId, name: SemaAtom): void {
    const bound = this.input.file.bound;
    if (!hasFixedBinding(bound, expression)) {
      this.isUnsupported = true;
      return;
    }
    const binding = bound.binding(expression);
    switch (binding.kind) {
      case BindingTag.Symbol: {
        const symbol = binding.value;
        this.symbol(symbol);
        return;
      }
      case BindingTag.Arguments:
        this.tag(Tag.Arguments);
        return;
      case BindingTag.CommonJs: {
        const variable = binding.value;
        this.tag(Tag.CommonJs);
        this.byte(variable);
        return;
      }
      case BindingTag.Free:
        if (this.input.isOuterName(name)) {
          this.outer({ kind: OuterNameKind.Free, value: name });
          return;
        }
        if (name === KNOWN_undefined) {
          this.tag(Tag.Undefined);
          return;
        }
        this.found.globals.push(expression);
        this.tag(Tag.Global);
        this.text(name);
        return;
    }
  }

  label(this: Pinned<Writer>, label: SemaAtom): void {
    if (label === ATOM_NONE) {
      this.number(0xffffffff);
      return;
    }
    const all = this.labels.all();
    const depth = lastPositionFrom(0, all.length, i => all[i] === label);
    if (depth !== null) {
      this.number(depth >>> 0);
      return;
    }
    this.isUnsupported = true;
  }

  function(this: Pinned<Writer>, function_: FnId): void {
    if (this.isStopped()) return;
    const hir = this.input.file.hir;
    const record = hir.fns[function_];
    const recordKind = record.kind;
    let kind: u8;
    switch (recordKind) {
      case FnKind.Decl:
      case FnKind.Expr:
        kind = 0;
        break;
      case FnKind.Arrow:
        kind = 1;
        break;
      case FnKind.Method:
        kind = 2;
        break;
      case FnKind.Getter:
        kind = 3;
        break;
      case FnKind.Setter:
        kind = 4;
        break;
      default:
        this.isUnsupported = true;
        return;
    }
    this.found.innerFunctions.push(function_);
    this.tag(Tag.Function);
    this.byte(kind);
    this.byte(bitOf((record.flags & FLAGS_ASYNC) !== 0));
    this.byte(bitOf((record.flags & FLAGS_GENERATOR) !== 0));
    const hasOwnName = record.name !== ATOM_NONE && kind === 0;
    if (function_ !== this.root) {
      this.byte(bitOf(hasOwnName));
      if (hasOwnName) this.declare({ kind: DeclKind.Fn, value: function_ });
    }
    this.number(record.params.len >>> 0);
    const from = record.params.start;
    const end = (record.params.start + record.params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const parameter = paramIdFrom(i);
      const parameter2 = hir.params[parameter];
      this.byte(bitOf((parameter2.flags & FLAGS_REST) !== 0));
      this.pattern(parameter2.pat, true);
      this.expression(parameter2.default_);
    }
    const openLabels = pinned(this.labels.taken());
    const body = canonicalBody(hir, function_);
    switch (body.kind) {
      case CanonicalBodyKind.Missing:
        this.isUnsupported = true;
        break;
      case CanonicalBodyKind.Expression: {
        const body2 = body.value;
        this.byte(0);
        this.expression(body2);
        break;
      }
      case CanonicalBodyKind.Statements: {
        const statements = body.value;
        this.byte(1);
        this.statements(statements);
        break;
      }
    }
    this.labels.become(openLabels);
  }

  statements(this: Pinned<Writer>, statements: IdList<StmtId>): void {
    this.number(statements.len >>> 0);
    const range = statements.range();
    const all = this.input.file.hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      this.statement(statement);
    }
  }

  pattern(this: Pinned<Writer>, pattern: PatId, isParameter: boolean): void {
    if (this.isStopped()) return;
    const hir = this.input.file.hir;
    this.tag(Tag.Pattern);
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        this.byte(0);
        return;
      case PatKindTag.Ident:
        this.byte(1);
        this.declare(isParameter ? { kind: DeclKind.Param, value: pattern } : { kind: DeclKind.Var, value: pattern });
        return;
      case PatKindTag.Object: {
        const properties = kind.value;
        this.byte(2);
        this.number(properties.len >>> 0);
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          const property2 = hir.patProps[property];
          this.byte(bitOf(property2.isRest));
          this.propertyKey(property2.key);
          this.pattern(property2.value, isParameter);
          this.expression(property2.default_);
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        this.byte(3);
        this.number(elements.len >>> 0);
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const element = patElemIdFrom(i);
          const element2 = hir.patElems[element];
          this.byte(bitOf(element2.isRest));
          this.pattern(element2.pat, isParameter);
          this.expression(element2.default_);
        }
        return;
      }
    }
  }

  propertyKey(this: Pinned<Writer>, key: PropKey): void {
    switch (key.kind) {
      case PropKeyKind.None:
        this.byte(0);
        return;
      case PropKeyKind.Name: {
        const name = key.value;
        this.texts(1, [name]);
        return;
      }
      case PropKeyKind.Private:
        this.isUnsupported = true;
        return;
      case PropKeyKind.Computed: {
        const expression = key.value;
        this.node(WRITE_TO_HASHER_TABLE, [expression], []);
        return;
      }
    }
  }

  declaration(this: Pinned<Writer>, declaration: VarDeclId): void {
    const declaration2 = this.input.file.hir.varDecls[declaration];
    this.tag(Tag.Declaration);
    this.byte(declaration2.kind);
    this.pattern(declaration2.pat, false);
    this.expression(declaration2.init);
  }

  texts(this: Pinned<Writer>, code: u8, texts: Lasting<SemaAtom[]>): void {
    "use inline";
    this.byte(code);
    for (const text of texts) this.text(text);
  }

  node(this: Pinned<Writer>, head: Bytes, expressions: Lasting<ExprId[]>, statements: Lasting<StmtId[]>): void {
    "use inline";
    for (const byte of head) this.found.bytes.push(byte);
    for (const expression of expressions) this.expression(expression);
    for (const statement of statements) this.statement(statement);
  }

  statement(this: Pinned<Writer>, statement: StmtId): void {
    if (stmtIdIsNone(statement)) {
      this.tag(Tag.None);
      return;
    }
    if (this.isStopped()) return;
    const hir = this.input.file.hir;
    this.tag(Tag.Statement);
    const id = canonicalStatement(hir, statement);
    const kind = hir.stmts[id].kind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
        this.byte(0);
        return;
      case StmtKindTag.Block: {
        const statements = kind.value;
        if (statements.isEmpty()) {
          this.byte(0);
          return;
        }
        const statements2 = kind.value;
        this.byte(12);
        this.statements(statements2);
        return;
      }
      case StmtKindTag.Debugger:
        this.byte(1);
        return;
      case StmtKindTag.Expr: {
        const expression = kind.value;
        this.node(WRITE_TO_HASHER_TABLE, [expression], []);
        return;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        this.byte(3);
        this.number(declarations.len >>> 0);
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          this.declaration(declaration);
        }
        return;
      }
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        this.byte(4);
        this.function(function_);
        return;
      }
      case StmtKindTag.Return:
        this.node(WRITE_TO_HASHER_TABLE_4, [kind.value], []);
        return;
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        this.node(STATEMENT_TABLE, [test], [yes, no]);
        return;
      }
      case StmtKindTag.For: {
        const { init, test, update, body } = kind;
        this.node(STATEMENT_TABLE_2, [test, update], [init, body]);
        return;
      }
      case StmtKindTag.ForIn: {
        const { left, expr, body } = kind;
        this.node(STATEMENT_TABLE_3, [expr], [left, body]);
        return;
      }
      case StmtKindTag.ForOf: {
        const { left, expr, body } = kind;
        this.node(twoBytes(9, bitOf(kind.isAwait)), [expr], [left, body]);
        return;
      }
      case StmtKindTag.While: {
        const { test, body } = kind;
        this.node(STATEMENT_TABLE_4, [test], [body]);
        return;
      }
      case StmtKindTag.DoWhile: {
        const body = kind.body;
        this.node(STATEMENT_TABLE_5, [kind.test], [body]);
        return;
      }
      case StmtKindTag.Switch: {
        const { expr, cases } = kind;
        this.node(WITHOUT_CR_TABLE, [expr], []);
        this.number(cases.len >>> 0);
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        for (let i = from; i < end; i++) {
          const case_ = caseIdFrom(i);
          const case2 = hir.cases[case_];
          this.tag(Tag.Case);
          this.expression(case2.test);
          this.statements(case2.body);
        }
        return;
      }
      case StmtKindTag.Try: {
        const { block, param, handler, finalizer } = kind;
        this.node(STATEMENT_TABLE_6, [], [block, handler, finalizer]);
        if (varDeclIdIsSome(param)) {
          this.declaration(param);
          return;
        }
        this.tag(Tag.None);
        return;
      }
      case StmtKindTag.Throw:
        this.node(STATEMENT_TABLE_7, [kind.value], []);
        return;
      case StmtKindTag.Break: {
        const label = kind.value;
        this.byte(16);
        this.label(label);
        return;
      }
      case StmtKindTag.Continue: {
        const label = kind.value;
        this.byte(17);
        this.label(label);
        return;
      }
      case StmtKindTag.Labeled: {
        const { label, body } = kind;
        this.byte(18);
        this.labels.push(label);
        this.statement(body);
        if (this.labels.length > 0) this.labels.pop();
        return;
      }
      case StmtKindTag.Directive:
        this.texts(19, [kind.raw]);
        return;
      default:
        this.isUnsupported = true;
        return;
    }
  }

  expressions(this: Pinned<Writer>, expressions: IdList<ExprId>): void {
    this.number(expressions.len >>> 0);
    const range = expressions.range();
    const all = this.input.file.hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const expression = exprIdFrom(all[i]);
      this.expression(expression);
    }
  }

  unary(this: Pinned<Writer>, operator: UnOp, operand: ExprId): void {
    const hir = this.input.file.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, operand)].kind;
    const number = kind.kind === ExprKindTag.Number ? hir.numbers[kind.value] : null;
    if (operator === UnOp.Not && number !== null) {
      this.byte(number === 0 ? 4 : 5);
      return;
    }
    if (operator === UnOp.Void && number !== null) {
      this.byte(1);
      this.tag(Tag.Undefined);
      return;
    }
    this.node(twoBytes(18, operator), [operand], []);
  }

  comparesTypeName(this: Pinned<Writer>, left: ExprId, right: ExprId): boolean {
    const hir = this.input.file.hir;
    const kindOf2 = (expression: ExprId): ExprKind => hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind;
    const kind = kindOf2(left);
    const exprKind = kindOf2(right);
    if (kind.kind === ExprKindTag.Unary && exprKind.kind === ExprKindTag.String && kind.op === UnOp.Typeof) return true;
    if (kind.kind === ExprKindTag.String && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Typeof) return true;
    return false;
  }

  withCall(this: Pinned<Writer>, code: u8, call: CallId): void {
    "use inline";
    const call2 = this.input.file.hir.calls[call];
    this.node(twoBytes(code, call2.chain), [call2.callee], []);
    this.expressions(call2.args);
  }

  expression(this: Pinned<Writer>, expression: ExprId): void {
    if (exprIdIsNone(expression)) {
      this.tag(Tag.None);
      return;
    }
    if (this.isStopped()) return;
    const hir = this.input.file.hir;
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    this.tag(Tag.Expression);
    const kind = hir.exprs[expression2].kind;
    switch (kind.kind) {
      case ExprKindTag.Missing:
        this.byte(0);
        break;
      case ExprKindTag.Ident: {
        const name = kind.value;
        this.byte(1);
        this.identifier(expression2, name);
        break;
      }
      case ExprKindTag.This:
        this.byte(2);
        break;
      case ExprKindTag.Null:
        this.byte(3);
        break;
      case ExprKindTag.True:
        this.byte(4);
        break;
      case ExprKindTag.False:
        this.byte(5);
        break;
      case ExprKindTag.Number: {
        const index = kind.value;
        this.byte(6);
        const bits = bitsOf(hir.numbers[index]);
        this.found.bytes.add64(bits);
        break;
      }
      case ExprKindTag.String: {
        const text = kind.value;
        this.texts(7, [text]);
        break;
      }
      case ExprKindTag.BigInt: {
        const digits = kind.value;
        this.texts(8, [digits]);
        break;
      }
      case ExprKindTag.Regex:
        this.texts(9, [kind.pattern, kind.flags]);
        break;
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        this.byte(10);
        const texts = fileInTemplateTexts(hir, exprs);
        this.number(texts.len >>> 0);
        const range = texts.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const text = atomFrom(all[i]);
          this.text(text);
        }
        this.expressions(exprs);
        break;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        this.byte(11);
        this.expressions(elements);
        break;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        this.byte(12);
        this.number(properties.len >>> 0);
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const property2 = hir.props[property];
          this.tag(Tag.Property);
          this.byte(EXPRESSION_TABLE[property2.kind]);
          this.propertyKey(property2.key);
          this.expression(property2.value);
        }
        break;
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        this.byte(13);
        this.function(function_);
        break;
      }
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        this.node(twoBytes(14, kind.chain), [obj], []);
        this.text(name);
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        this.node(twoBytes(15, kind.chain), [obj, index], []);
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        this.withCall(16, call);
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        this.withCall(17, call);
        break;
      }
      case ExprKindTag.Unary:
        this.unary(kind.op, kind.operand);
        break;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        const op2 =
          op === BinOp.EqEq && this.comparesTypeName(left, right)
            ? BinOp.EqEqEq
            : op === BinOp.NotEq && this.comparesTypeName(left, right)
              ? BinOp.NotEqEq
              : op;
        this.node(twoBytes(19, op2), [left, right], []);
        break;
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const { target, value } = kind;
        this.node(twoBytes(20, op ?? 255), [target, value], []);
        break;
      }
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        this.node(EXPRESSION_TABLE_2, [test, branches2.yes, branches2.no], []);
        break;
      }
      case ExprKindTag.Spread: {
        const operand = kind.value;
        this.node(EXPRESSION_TABLE_3, [operand], []);
        break;
      }
      case ExprKindTag.Await: {
        const operand = kind.value;
        this.node(EXPRESSION_TABLE_4, [operand], []);
        break;
      }
      case ExprKindTag.Yield: {
        const value = kind.value;
        this.node(twoBytes(24, bitOf(kind.star)), [value], []);
        break;
      }
      case ExprKindTag.NewTarget:
        this.byte(25);
        break;
      default:
        this.isUnsupported = true;
    }
    this.tag(Tag.End);
  }
}

export function canonicalFunction(input: CanonicalInput, function_: FnId): CanonicalFunction | null {
  const writer = pinned(
    new Writer(
      input,
      /* locals */ new Vec<u32>(64),
      /* labels */ new Vec<u32>(),
      /* found */ new CanonicalFunction(
        new Buf(USUAL_BYTES),
        new Vec<OuterName>(),
        /* innerFunctions */ new Vec<u32>(),
        /* globals */ new Vec<u32>(),
      ),
      /* root */ function_,
      /* isUnsupported */ false,
      input.known,
      /* compared */ 0,
    ),
  );
  writer.function(function_);
  return !writer.isUnsupported ? writer.found : null;
}
