"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesOf, cut, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, either } from "../../../rust/lists.ts";
import { partitionPoint, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type SemaAtom, __proto__, use_asm, use_strict } from "../atom.ts";
import { scopeIdFrom } from "../bind/index.ts";
import {
  type ClassId,
  EMPTY_SPAN,
  type Enum,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportEquals,
  type KnownEvaluation,
  type MemberId,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  type Module,
  type ModuleId,
  type ModuleName,
  ModuleNameKind,
  NameKind,
  type PatPropId,
  type Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  equalsPropKey,
  exprIdIsNone,
  fileInIsTypeOnlyExport,
  fileInIsTypeOnlyExport_Growable,
  fileInIsTypeOnlyImport,
  fileInIsTypeOnlyImport_Growable,
  fileInParamModifiers,
  fnIdSome,
  hasBody,
  isNestedNamespace_Growable,
  memberIdFrom,
  modifierIdFrom,
  paramIdFrom,
  stmtIdFrom,
} from "../hir.ts";
import {
  EXPR_FLAGS_PARENTHESIZED,
  EXPR_FLAGS_TEMPLATE_LITERAL,
  fileInExprFlags_Growable,
  fileInSkipTypeAssertions,
  fileInSkipTypeAssertions_Growable,
} from "./expr-flags.ts";
import type { FileInGrowable, FileInInArena } from "../node.ts";

export function fileInHasTypescriptSemantics(self: Pinned<FileInInArena>): boolean {
  return !self.isJs;
}

function fileInRuntimeKey(self: Pinned<FileInInArena>, key: PropKey, namePos: u32): PropKey {
  const list = self.bigintNames;
  if ((list !== null ? list.all() : []).length === 0) return key;
  const names = self.bigintNames;
  const all: Lasting<[u32, u32][]> = names !== null ? names.all() : [];
  const at = searchBy(all, x => {
    return orderOf(x[0], namePos);
  });
  if (!(at instanceof ThrownUsize)) return { kind: PropKeyKind.Name, value: (names !== null ? names.all() : [])[at][1] };
  return key;
}

export function fileInRuntimePropertyKey(self: Pinned<FileInInArena>, p: PropId): PropKey {
  "use inline";
  return fileInRuntimeKey(self, self.props[p].key, self.props[p].pos);
}

export function fileInRuntimeMemberKey(self: Pinned<FileInInArena>, m: MemberId): PropKey {
  "use inline";
  return fileInRuntimeKey(self, self.members[m].key, self.members[m].namePos);
}

export function fileInRuntimeBindingKey(self: Pinned<FileInInArena>, p: PatPropId): PropKey {
  "use inline";
  return fileInRuntimeKey(self, self.patProps[p].key, self.patProps[p].keyPos);
}

export function fileInRuntimeMemberKind(self: Pinned<FileInInArena>, m: MemberId): MemberKind {
  "use inline";
  const kind = self.members[m].kind;
  if (kind === MemberKind.Constructor && (self.members[m].flags & FLAGS_STATIC) !== 0) return MemberKind.Method;
  return kind;
}

export function fileInRuntimeFunctionKind(self: Pinned<FileInInArena>, f: FnId): FnKind {
  "use inline";
  const kind = self.fns[f].kind;
  if (kind === FnKind.Constructor && (self.fns[f].flags & FLAGS_STATIC) !== 0) return FnKind.Method;
  return kind;
}

export function fileInHasUseStrictDirective(self: FileInGrowable, body: FnBody): boolean {
  if (body.kind === FnBodyKind.None || body.kind === FnBodyKind.Expr) return false;
  const statements = body.value;
  const [from, to]: [usize, usize] = statements.range();
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const stmt = scopeIdFrom(self.ids.room[i]);
    const stmtKind = stmt < self.stmts.length ? self.stmts.room[stmt].kind : null;
    const stmtId: [StmtId, SemaAtom] | null = stmtKind !== null && stmtKind.kind === StmtKindTag.Directive ? [stmt, stmtKind.raw] : null;
    if (stmtId === null) continue;
    if (stmtId[1] === use_strict) {
      found = true;
      break;
    }
  }
  return found;
}

export function fileInHasUseStrictDirective_InArena(self: Pinned<FileInInArena>, body: FnBody): boolean {
  if (body.kind === FnBodyKind.None || body.kind === FnBodyKind.Expr) return false;
  const statements = body.value;
  const range = statements.range();
  const all = self.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const stmt = scopeIdFrom(all[i]);
    const stmtKind = stmt < self.stmts.length ? self.stmts[stmt].kind : null;
    const stmtId: [StmtId, SemaAtom] | null = stmtKind !== null && stmtKind.kind === StmtKindTag.Directive ? [stmt, stmtKind.raw] : null;
    if (stmtId === null) continue;
    if (stmtId[1] === use_strict) {
      found = true;
      break;
    }
  }
  return found;
}

export function fileInIsStrictNamespace(self: Pinned<FileInInArena>, declaration: ModuleId): boolean {
  const list = self.modules;
  const all: Lasting<Module[]> = list !== null ? list.all() : [];
  if (declaration >= all.length) return false;
  const range = all[declaration].body.range();
  const ids = self.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const stmt = scopeIdFrom(ids[i]);
    const stmtKind = stmt < self.stmts.length ? self.stmts[stmt].kind : null;
    const stmtId: [StmtId, SemaAtom] | null = stmtKind !== null && stmtKind.kind === StmtKindTag.Directive ? [stmt, stmtKind.raw] : null;
    if (stmtId === null) continue;
    if (stmtId[1] === use_strict) {
      found = true;
      break;
    }
  }
  return found;
}

export function fileInIsErasedStatement_Growable(self: FileInGrowable, stmt: StmtId): boolean {
  if (stmt >= self.stmts.length) return false;
  const statement = self.stmts.room[stmt];
  const kind = statement.kind;
  switch (kind.kind) {
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.ExportAsNamespace:
      return true;
    case StmtKindTag.Import: {
      const import_ = kind.value;
      return fileInIsTypeOnlyImport_Growable(self, import_);
    }
    case StmtKindTag.ImportEquals: {
      const alias = kind.value;
      const erased = FLAGS_TYPE_ONLY | FLAGS_AMBIENT;
      return alias < self.importEquals.length && (self.importEquals.room[alias].flags & erased) !== 0;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      return fileInIsTypeOnlyExport_Growable(self, export_);
    }
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      if (!!declarations.isEmpty()) return false;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      return allFrom(from, end, i => (self.varDecls.room[scopeIdFrom(i)].flags & FLAGS_AMBIENT) !== 0);
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      if (function_ >= self.fns.length) return false;
      const func = self.fns.room[function_];
      return (func.flags & FLAGS_AMBIENT) !== 0 || !hasBody(func);
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      return class_ < self.classes.length && (self.classes.room[class_].flags & FLAGS_AMBIENT) !== 0;
    }
    case StmtKindTag.Enum: {
      const enumeration = kind.value;
      return enumeration < self.enums.length && (self.enums.room[enumeration].flags & FLAGS_AMBIENT) !== 0;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      return module < self.modules.length && self.modules.room[module].isErased;
    }
    default:
      return false;
  }
}

export function fileInIsErasedStatement(self: Pinned<FileInInArena>, stmt: StmtId): boolean {
  if (stmt >= self.stmts.length) return false;
  const statement = self.stmts[stmt];
  const kind = statement.kind;
  switch (kind.kind) {
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.ExportAsNamespace:
      return true;
    case StmtKindTag.Import: {
      const import_ = kind.value;
      return fileInIsTypeOnlyImport(self, import_);
    }
    case StmtKindTag.ImportEquals: {
      const alias = kind.value;
      const erased = FLAGS_TYPE_ONLY | FLAGS_AMBIENT;
      const list = self.importEquals;
      const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
      return alias < all.length && (all[alias].flags & erased) !== 0;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      return fileInIsTypeOnlyExport(self, export_);
    }
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      if (!!declarations.isEmpty()) return false;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      return allFrom(from, end, i => (self.varDecls[scopeIdFrom(i)].flags & FLAGS_AMBIENT) !== 0);
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      if (function_ >= self.fns.length) return false;
      const func = self.fns[function_];
      return (func.flags & FLAGS_AMBIENT) !== 0 || !hasBody(func);
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      return class_ < self.classes.length && (self.classes[class_].flags & FLAGS_AMBIENT) !== 0;
    }
    case StmtKindTag.Enum: {
      const enumeration = kind.value;
      const list = self.enums;
      const all: Lasting<Enum[]> = list !== null ? list.all() : [];
      return enumeration < all.length && (all[enumeration].flags & FLAGS_AMBIENT) !== 0;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      const list = self.modules;
      const all: Lasting<Module[]> = list !== null ? list.all() : [];
      return module < all.length && all[module].isErased;
    }
    default:
      return false;
  }
}

export function fileInErasesNamespace(self: FileInGrowable, flags: Flags, body: IdList<StmtId>): boolean {
  let isPrologue: boolean = true as boolean;
  if ((flags & (FLAGS_AMBIENT | FLAGS_REPARSED)) !== 0) return true;
  const [from, to]: [usize, usize] = body.range();
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const statement = scopeIdFrom(self.ids.room[i]);
    const isDroppedDirective = isPrologue && fileInIsDroppedDirective(self, statement);
    const more = isDroppedDirective || fileInIsErasedStatement_Growable(self, statement);
    isPrologue &&= more;
    if (!(isDroppedDirective || !fileInIsKeptInNamespace(self, statement))) {
      found = false;
      break;
    }
  }
  return found;
}

function fileInIsDroppedDirective(self: FileInGrowable, statement: StmtId): boolean {
  const stmt = statement < self.stmts.length ? self.stmts.room[statement] : null;
  if (!(stmt !== null && (stmt.kind.kind === StmtKindTag.Expr || stmt.kind.kind === StmtKindTag.Directive))) return false;
  const written =
    stmt.kind.kind === StmtKindTag.Expr ? stmt.kind.value : stmt.kind.kind === StmtKindTag.Directive ? stmt.kind.expr : unreachable();
  const start = stmt.start;
  const text = fileInSkipTypeAssertions_Growable(self, written);
  const notDirective = EXPR_FLAGS_PARENTHESIZED | EXPR_FLAGS_TEMPLATE_LITERAL;
  const expr = text < self.exprs.length ? self.exprs.room[text] : null;
  if (expr !== null && expr.kind.kind === ExprKindTag.String) {
    const value = expr.kind.value;
    const { pos, end } = expr;
    if (pos === start && (fileInExprFlags_Growable(self, text) & notDirective) === 0) {
      // With an escape it has the value of a directive, but is another text.
      const isAsLongAsWritten = (end - pos) >>> 0 === 12;
      return value === use_asm || (value === use_strict && !isAsLongAsWritten);
    }
  }
  return false;
}

function fileInIsKeptInNamespace(self: FileInGrowable, statement: StmtId): boolean {
  if (statement >= self.stmts.length) return true;
  const kind = self.stmts.room[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Empty:
      return false;
    case StmtKindTag.ImportEquals: {
      const alias = kind.value;
      return (
        !fileInIsErasedStatement_Growable(self, statement) &&
        (alias >= self.importEquals.length || (self.importEquals.room[alias].flags & FLAGS_EXPORT) !== 0)
      );
    }
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      return anyFrom(from, end, i => {
        const flags = self.varDecls.room[scopeIdFrom(i)].flags;
        return (flags & FLAGS_AMBIENT) === 0 || (flags & FLAGS_EXPORT) !== 0;
      });
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      if (function_ >= self.fns.length) return true;
      const func = self.fns.room[function_];
      const flags = func.flags;
      return ((flags & FLAGS_AMBIENT) === 0 || (flags & FLAGS_EXPORT) !== 0) && (hasBody(func) || (func.flags & FLAGS_AMBIENT) !== 0);
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      if (class_ >= self.classes.length) return true;
      const flags = self.classes.room[class_].flags;
      return (flags & FLAGS_AMBIENT) === 0 || (flags & FLAGS_EXPORT) !== 0;
    }
    case StmtKindTag.Enum: {
      const enumeration = kind.value;
      if (enumeration >= self.enums.length) return true;
      const flags = self.enums.room[enumeration].flags;
      return (flags & FLAGS_AMBIENT) === 0 || (flags & FLAGS_EXPORT) !== 0;
    }
    case StmtKindTag.Module: {
      const inner = kind.value;
      return inner >= self.modules.length || !self.modules.room[inner].isErased || isNestedNamespace_Growable(self, statement);
    }
    default:
      return !fileInIsErasedStatement_Growable(self, statement);
  }
}

export function fileInOnlyDeclares(self: Pinned<FileInInArena>): boolean {
  const range = self.body.range();
  const all = self.ids;
  const [from, to] = range;
  let statements = subarray(all, from, to);
  if (!(fileInHasTypescriptSemantics(self) && statements.length !== 0)) return false;
  let found: boolean = true;
  for (;;) {
    const left = statements;
    if (left.length === 0) break;
    statements = subarray(left, 1);
    if (!fileInIsErasedStatement(self, left[0])) {
      found = false;
      break;
    }
  }
  return found;
}

export function fileInDeclaresBesideCode(self: Pinned<FileInInArena>): boolean {
  if (!fileInHasTypescriptSemantics(self)) return false;
  const range = self.body.range();
  const all = self.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => fileInIsErasedStatement(self, scopeIdFrom(all[i])));
}

/**
 * `IsExternalModule`, asked for a `declare module "m"` or a `declare global` at the top of the file. A script for its
 * project declares the modules that it names, though a build runs the file as a module.
 */
export function fileInIsModuleFor(self: Pinned<FileInInArena>, name: ModuleName): boolean {
  return self.hasModuleSyntax && !fileInDeclaresAsScript(self, name);
}

export function fileInDeclaresAsScript(self: Pinned<FileInInArena>, name: ModuleName): boolean {
  return self.isScriptForProject && name.kind === ModuleNameKind.String;
}

export function fileInSetStrictBySyntax(self: FileInGrowable): void {
  self.isStrict = true;
  self.isStrictBySyntax = true;
  const all = self.fns.all();
  for (let i = 0; i < all.length; i++) {
    all[i] = all[i].withIsStrict(true);
    all[i] = all[i].withIsStrictBySyntax(true);
  }
}

/** `Function` makes sloppy functions in strict code too. */
export function fileInMakesSloppyFunctions(self: Pinned<FileInInArena>): boolean {
  "use inline";
  const list = self.knownEvaluations;
  const all: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
  return all.some(x => x.isInGlobalScope);
}

export function fileInSetStrict(self: Pinned<FileInInArena>): void {
  self.isStrict = true;
  const list = self.knownEvaluations;
  const evaluations: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
  const all = self.fns;
  for (let i = 0; i < all.length; i++) {
    const start = all[i].start;
    const count = partitionPoint(evaluations, 0, evaluations.length, it => it.start <= start);
    const evaluation = count > 0 ? evaluations[count - 1] : null;
    all[i] = all[i].withIsStrict(either(all[i].isStrict, !(evaluation !== null && evaluation.isInGlobalScope && start < evaluation.end)));
  }
}

export function fileInResetStrict(self: Pinned<FileInInArena>): void {
  "use inline";
  self.isStrict = self.isStrictBySyntax;
  const all = self.fns;
  for (let i = 0; i < all.length; i++) all[i] = all[i].withIsStrict(all[i].isStrictBySyntax);
}

export function isProtoSetter(property: Prop): boolean {
  "use inline";
  const nameKind = property.nameKind;
  const isLiteralName = nameKind === NameKind.Identifier || nameKind === NameKind.StringLiteral;
  return isLiteralName && property.kind === PropKind.Init && equalsPropKey(property.key, { kind: PropKeyKind.Name, value: __proto__ });
}

export function hasRuntimeMember(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  const node = hir.members[member];
  const isDeclarationOnly = (node.flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0;
  switch (node.kind) {
    case MemberKind.Property: {
      const isPublicField = (node.flags & FLAGS_ACCESSOR) === 0 && node.key.kind !== PropKeyKind.Private;
      return !isDeclarationOnly || (isPublicField && hasDecorator(hir, node.modifiers));
    }
    case MemberKind.StaticBlock:
      return !isDeclarationOnly;
    case MemberKind.Method:
    case MemberKind.Getter:
    case MemberKind.Setter:
    case MemberKind.Constructor:
      return !isDeclarationOnly && node.func < hir.fns.length && hasBody(hir.fns[node.func]);
    default:
      return false;
  }
}

export function findRuntimeConstructor(hir: Pinned<FileInInArena>, class_: ClassId): MemberId | null {
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: u32 | null = null;
  for (let i = from; i < end; i++) {
    const member = memberIdFrom(i);
    if (hasRuntimeMember(hir, member) && fileInRuntimeMemberKind(hir, member) === MemberKind.Constructor) {
      found = member;
      break;
    }
  }
  return found;
}

export function findSuperCallStatement(hir: Pinned<FileInInArena>, constructor_: FnId): [StmtId, ExprId] | null {
  const body = hir.fns[constructor_].body;
  if (body.kind !== FnBodyKind.Block) return null;
  const statements = body.value;
  const range = statements.range();
  const all = hir.ids;
  const [from, to] = range;
  let found: [u32, u32] | null = null;
  for (let i = from; i < to; i++) {
    const f = (statement: StmtId): [StmtId, ExprId] | null => {
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Expr) {
        const expression = kind.value;
        const kind2 = hir.exprs[expression].kind;
        if (kind2.kind === ExprKindTag.Call) {
          const call = kind2.value;
          if (hir.exprs[hir.calls[call].callee].kind.kind === ExprKindTag.Super) return [statement, expression];
        }
      }
      return null;
    };
    const stmtId = f(stmtIdFrom(all[i]));
    if (stmtId !== null) {
      found = stmtId;
      break;
    }
  }
  return found;
}

const TRANSPILED_MARK: Bytes = bytesOf("// @bun");

export function findTranspiledMark(text: Bytes): [usize, usize] | null {
  const starts = startsWithText(text, "#!");
  let start: usize;
  if (starts) {
    const f = (start: usize): usize | null => {
      const length = indexOfCharUsize(cut(text, start), 10);
      if (length === null) return null;
      return start + length + 1;
    };
    const f2 = f(0);
    if (f2 === null) return null;
    start = f2;
  } else {
    start = 0;
  }
  if (startsWith(cut(text, start), TRANSPILED_MARK)) {
    const f = (start: usize): usize | null => {
      const length = indexOfCharUsize(cut(text, start), 10);
      if (length === null) return null;
      return start + length + 1;
    };
    return [start, f(start) ?? text.length];
  }
  return null;
}

export function isMarkedAsCommonjs(mark: Bytes): boolean {
  let rest = cut(mark, TRANSPILED_MARK.length);
  for (;;) {
    const at = indexOfCharUsize(rest, ch("@"));
    if (at === null) break;
    const word = cut(rest, at + 1);
    if (startsWithText(word, "bun-cjs")) return true;
    const passed = startsWithText(word, "bytecode") ? 9 : 1;
    rest = passed <= word.length ? cut(word, passed) : NOTHING;
  }
  return false;
}

export function isMovedToFileStart(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  const canMove =
    kind.kind === StmtKindTag.Class
      ? canMoveClass(hir, kind.value)
      : kind.kind === StmtKindTag.ExportDefault
        ? canMoveExpression(hir, kind.value)
        : false;
  return canMove && findTranspiledMark(cowDeref_U8s(hir.text)) === null;
}

function canMoveClass(hir: Pinned<FileInInArena>, class_: ClassId): boolean {
  const node = pinned(hir.classes[class_].copy());
  if (!(exprIdIsNone(node.extends_) && !hasDecorator(hir, node.modifiers))) return false;
  const from = node.members.start;
  const end = (node.members.start + node.members.len) >>> 0;
  return allFrom(from, end, i => canMoveMember(hir, memberIdFrom(i)));
}

function canMoveMember(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  const node = hir.members[member];
  if (hasDecorator(hir, node.modifiers)) return false;
  if (!hasRuntimeMember(hir, member)) return true;
  const fnId = fnIdSome(node.func);
  const parameters = fnId !== null ? hir.fns[fnId].params : EMPTY_SPAN;
  const all = cowDeref_U8s(hir.text);
  const at = node.namePos;
  const hasBracketedName = at < all.length && all[at] === ch("[");
  if (node.kind === MemberKind.StaticBlock || hasBracketedName) return false;
  const from = parameters.start;
  const end = (parameters.start + parameters.len) >>> 0;
  if (anyFrom(from, end, i => hasDecorator(hir, fileInParamModifiers(hir, paramIdFrom(i))))) return false;
  const isStaticField = (node.kind as MemberKind) === MemberKind.Property && (node.flags & FLAGS_STATIC) !== 0;
  return !isStaticField || exprIdIsNone(node.init) || canMoveExpression(hir, node.init);
}

function canMoveExpression(hir: Pinned<FileInInArena>, expression: ExprId): boolean {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind;
  switch (kind.kind) {
    case ExprKindTag.Class: {
      const class_ = kind.value;
      return canMoveClass(hir, class_);
    }
    case ExprKindTag.Template:
      return kind.exprs.isEmpty();
    case ExprKindTag.Fn:
    case ExprKindTag.Number:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.BigInt:
    case ExprKindTag.String:
    case ExprKindTag.ImportMeta:
      return true;
    default:
      return false;
  }
}

function hasDecorator(hir: Pinned<FileInInArena>, modifiers: Span<ModifierId>): boolean {
  const from = modifiers.start;
  const end = (modifiers.start + modifiers.len) >>> 0;
  return anyFrom(from, end, i => {
    const modifier = modifierIdFrom(i);
    return hir.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
  });
}
