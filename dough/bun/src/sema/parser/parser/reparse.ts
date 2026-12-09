"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiDigit, isAsciiLetter, kept } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { ATOM_NONE, type SemaAtom, empty } from "../../atom.ts";
import { scopeIdFrom } from "../../bind/index.ts";
import {
  type ClassName,
  type DeclaredName,
  type JsDoc,
  Name as JsdocName,
  type Property,
  type Signature,
  type SyntaxTag,
  TYPE_SHAPE_ARRAY,
  TYPE_SHAPE_ARRAY_REFERENCE,
  TYPE_SHAPE_CONST,
  TYPE_SHAPE_OPTIONAL,
  TYPE_SHAPE_VARIADIC,
  TagKindTag,
  type TagType,
  TagTypeKind,
  TypeExpr,
} from "../../check/jsdoc.ts";
import {
  Alias,
  type BinOp,
  type ClassId,
  Diagnostic,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_CLASS_ELEMENT,
  FLAGS_COMPUTED_NAME,
  FLAGS_CONST,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_LITERAL_NAME,
  FLAGS_MISSING_BODY,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STRING_NAME,
  FN_ID_NONE,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  type IdList,
  type JsDocTypeOwner,
  JsDocTypeOwnerKind,
  Keyword,
  Member,
  MemberKind,
  Modifier,
  ModifierKindTag,
  Module,
  ModuleNameKind,
  NAME_QUALIFIED,
  Name as SemaHirName,
  type NameId,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  PatKindTag,
  type Prop,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  TypeParam,
  type TypeParamId,
  type VarDeclId,
  equalsJsDocTypeOwner,
  exprIdIsNone,
  exprIdIsSome,
  fileInAddAlias,
  fileInAddFn,
  fileInAddMembers,
  fileInAddModifiers,
  fileInAddModule,
  fileInAddParam,
  fileInAddParams,
  fileInAddTypeParams,
  fileInError,
  fileInExpr,
  fileInList,
  fileInPat,
  fileInSplitThisParameter,
  fileInStmt,
  fileInTy,
  fnIdIsNone,
  fnIdIsSome,
  paramIdIsNone,
  parenthesesAround_Growable,
  typeNodeIdIsNone,
} from "../../hir.ts";
import type { Parser } from "./expr.ts";
import { atom, flag, hasFailed, isTooDeep, recovers, report } from "./index.ts";
import { type Attached, Reach, reparseJsdocImport, reparseJsdocType, reparseJsdocTypeArguments } from "./jsdoc.ts";

function getValueOfHost(host: Host): Member {
  switch (host.kind) {
    case HostKind.ClassMember:
      return host.value;
    default:
      unreachable();
  }
}

function withFirstOfHost(host: Host, value: Prop): Host {
  switch (host.kind) {
    case HostKind.Property:
      return { kind: HostKind.Property, first: value, second: host.second };
    default:
      unreachable();
  }
}

function withSecondOfHost(host: Host, value: u32): Host {
  switch (host.kind) {
    case HostKind.Property:
      return { kind: HostKind.Property, first: host.first, second: value };
    default:
      unreachable();
  }
}

/** The node a JSDoc comment is attached to, to the extent that hosted tags distinguish node kinds. */
export const enum HostKind {
  /** Hosted tags on it are ignored. */
  Other,
  VariableStatement,
  VariableDeclaration,
  /** `export default e`, `export = e` */
  ExportAssignment,
  ExpressionStatement,
  ReturnStatement,
  /** The expression inside the parentheses. */
  Parenthesized,
  Parameter,
  /** A function declaration, a function expression or an arrow function. */
  Function,
  Class,
  /** A class member that isn't on `s.members` yet. Its modifiers are still on `s.modifiers`, so `modifiers` is empty. */
  ClassMember,
  /** An object literal property that isn't on `s.props` yet, and the type from its `@type` tag. */
  Property,
}
export type Host =
  | { readonly kind: HostKind.Other }
  | { readonly kind: HostKind.VariableStatement; readonly value: Span<VarDeclId> }
  | { readonly kind: HostKind.VariableDeclaration; readonly value: VarDeclId }
  | { readonly kind: HostKind.ExportAssignment; readonly value: StmtId }
  | { readonly kind: HostKind.ExpressionStatement; readonly value: StmtId }
  | { readonly kind: HostKind.ReturnStatement; readonly value: StmtId }
  | { readonly kind: HostKind.Parenthesized; readonly value: ExprId }
  | { readonly kind: HostKind.Parameter; readonly value: ParamId }
  | { readonly kind: HostKind.Function; readonly value: FnId }
  | { readonly kind: HostKind.Class; readonly value: ClassId }
  | { readonly kind: HostKind.ClassMember; readonly value: Member }
  | { readonly kind: HostKind.Property; readonly first: Prop; readonly second: TypeNodeId };

/** The modifier flags in `flags`, which an overload signature shares with the implementation. */
function modifiersOf(flags: Flags): Flags {
  "use inline";
  return (flags & ~(FLAGS_GENERATOR | FLAGS_OPTIONAL | FLAGS_MISSING_BODY)) >>> 0;
}

/** Pushes the names of the `tags` that no parameter matches, each with the code of the error to report. */
function pushUnmatchedNames(
  tags: Lasting<Pinned<Property>[]>,
  isMatched: Lasting<boolean[]>,
  errors: Pinned<Vec<[Lasting<JsdocName[]>, u32]>>,
): void {
  const count = Math.min(tags.length, isMatched.length);
  for (let i = 0; i < count; i++) {
    const property = tags[i];
    const isMatched2 = isMatched[i];
    if (isMatched2) continue;
    if (property.name.length === 1 && !property.isNameFirst) errors.push([property.name.all(), 8024]);
    else if (!(property.name.length === 1 || property.name.length === 0)) errors.push([property.name.all(), 8032]);
  }
}

/** `entityNameToString` */
function entityNameToString(name: Lasting<JsdocName[]>): Buf {
  const parts = mappedList<JsdocName, Bytes>(name, item => cowDeref_U8s(item.text));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(part);
  }
  return buf.moved();
}

function nameAtom<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, name: JsdocName): SemaAtom {
  return atom(self, cowDeref_U8s(name.text));
}

/** Start and end of the outermost parentheses around `e`. */
function parenOf<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): [u32, u32] | null {
  // An expression is added after its operands, and its parentheses after it, so the list is ordered by id.
  const all = parenthesesAround_Growable(self.f, e);
  if (all.length === 0) return null;
  const outermost = all[all.length - 1];
  return [outermost[1], outermost[2]];
}

/** `IsPrivateIdentifier` for the name of a property access. */
function isPrivateName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, name: SemaAtom): boolean {
  "use inline";
  const all = self.lx.textOf(name);
  return all.length > 0 && all[0] === ch("#");
}

/** `p.parsingContexts&(1<<PCObjectLiteralMembers) != 0` */
function isInObjectLiteral<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return (self.lists & 0x1000) !== 0;
}

/** `IsStringOrNumericLiteralLike` */
function isLiteralLike<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): boolean {
  if (parenOf(self, e) !== null) return false;
  const kind = self.f.exprs.room[e].kind;
  const holds =
    kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Number
      ? true
      : kind.kind === ExprKindTag.Template
        ? kind.exprs.isEmpty()
        : false;
  return holds;
}

/** `IsEntityNameExpressionEx`, in JavaScript. */
function isEntityNameExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): boolean {
  for (;;) {
    if (parenOf(self, e) !== null) return false;
    const kind = self.f.exprs.room[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.This:
        return true;
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!isPrivateName(self, kind.name)) {
          e = obj;
          continue;
        }
        break;
      }
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (isLiteralLike(self, kind.index)) {
          e = obj;
          continue;
        }
        break;
      }
    }
    return false;
  }
}

/** `GetAssignmentDeclarationKind(e) != JSDeclarationKindNone` for a binary expression. */
function isAssignmentDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): boolean {
  const kind = self.f.exprs.room[e].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
  const target = kind.target;
  if (parenOf(self, e) !== null || parenOf(self, target) !== null) return false;
  const kind2 = self.f.exprs.room[target].kind;
  if (kind2.kind === ExprKindTag.Dot) {
    const { obj, name } = kind2;
    const kind = self.f.exprs.room[obj].kind;
    return (
      (kind.kind === ExprKindTag.This && parenOf(self, obj) === null) || (!isPrivateName(self, name) && isEntityNameExpression(self, obj))
    );
  }
  if (kind2.kind === ExprKindTag.Index) {
    const obj = kind2.obj;
    const kind = self.f.exprs.room[obj].kind;
    return (kind.kind === ExprKindTag.This && parenOf(self, obj) === null) || isEntityNameExpression(self, obj);
  }
  return false;
}

/** The expression of an expression statement, a `return` or an `export default`. */
function statementExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, stmt: StmtId): ExprId {
  const kind = self.f.stmts.room[stmt].kind;
  if (
    kind.kind === StmtKindTag.Expr ||
    kind.kind === StmtKindTag.Return ||
    kind.kind === StmtKindTag.ExportDefault ||
    kind.kind === StmtKindTag.ExportAssign
  ) {
    return kind.value;
  }
  return EXPR_ID_NONE;
}

function setStatementExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  stmt: StmtId,
  e: ExprId,
): void {
  switch (self.f.stmts.room[stmt].kind.kind) {
    case StmtKindTag.Expr:
      self.f.stmts.room[stmt] = self.f.stmts.room[stmt].withKind({ kind: StmtKindTag.Expr, value: e });
      return;
    case StmtKindTag.Return:
      self.f.stmts.room[stmt] = self.f.stmts.room[stmt].withKind({ kind: StmtKindTag.Return, value: e });
      return;
    case StmtKindTag.ExportDefault:
      self.f.stmts.room[stmt] = self.f.stmts.room[stmt].withKind({ kind: StmtKindTag.ExportDefault, value: e });
      return;
    case StmtKindTag.ExportAssign:
      self.f.stmts.room[stmt] = self.f.stmts.room[stmt].withKind({ kind: StmtKindTag.ExportAssign, value: e });
      return;
    default:
      return;
  }
}

/** Returns the function that `e` is after `skipSatisfiesExpressions`, or `NONE` if it isn't a function. */
function functionOfExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): FnId {
  while (exprIdIsSome(e) && parenOf(self, e) === null) {
    const kind = self.f.exprs.room[e].kind;
    if (kind.kind === ExprKindTag.Satisfies) {
      e = kind.expr;
    } else {
      if (kind.kind === ExprKindTag.Fn) return kind.value;
      break;
    }
  }
  return FN_ID_NONE;
}

/** `getFunctionLikeHost` */
function functionLikeHost<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, host: Host): FnId {
  matched: {
    let stmt: StmtId;
    arm: {
      switch (host.kind) {
        case HostKind.Function:
          return host.value;
        case HostKind.ClassMember: {
          const member = host.value;
          switch (member.kind) {
            case MemberKind.Property:
              return functionOfExpression(self, member.init);
            case MemberKind.Method:
            case MemberKind.Getter:
            case MemberKind.Setter:
            case MemberKind.Constructor:
              return member.func;
            default:
              return FN_ID_NONE;
          }
          break matched;
        }
        case HostKind.Property: {
          const prop = host.first;
          switch (prop.kind) {
            case PropKind.Init:
            case PropKind.Method:
            case PropKind.Getter:
            case PropKind.Setter:
              return functionOfExpression(self, prop.value);
            default:
              return FN_ID_NONE;
          }
          break matched;
        }
        case HostKind.VariableStatement: {
          const decls = host.value;
          if (!decls.isEmpty()) return functionOfExpression(self, self.f.varDecls.room[decls.at(0)].init);
          break;
        }
        case HostKind.ExportAssignment:
          stmt = host.value;
          break arm;
        case HostKind.ReturnStatement:
          stmt = host.value;
          break arm;
        case HostKind.ExpressionStatement: {
          const stmt = host.value;
          // `GetRightMostAssignedExpression`
          let e: ExprId = statementExpression(self, stmt);
          while (exprIdIsSome(e) && parenOf(self, e) === null) {
            const kind = self.f.exprs.room[e].kind;
            if (kind.kind !== ExprKindTag.Assign) break;
            e = kind.value;
          }
          return functionOfExpression(self, e);
        }
      }
      return FN_ID_NONE;
    }
    return functionOfExpression(self, statementExpression(self, stmt));
  }
}

/** `FullSignature != nil` */
function hasFullSignature<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, func: FnId): boolean {
  return self.jsdoc.fullSignatures.has(func);
}

/** `checkNonIdentifierName`. */
function checkNonIdentifierName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, name: JsdocName): void {
  if (isIdentifier(cowDeref_U8s(name.text))) return;
  // A missing name is reported at the character before it.
  const start = name.isMissing() ? Math.max(name.start - 1, 0) : name.start;
  const recovers2 = recovers(self);
  if (recovers2 && self.lx.compiles()) {
    fileInError(self.f, DiagnosticKind.JsDoc, start, name.end, 1003);
    return;
  }
  if (recovers2) {
    fileInError(self.f, DiagnosticKind.Parse, start, name.end, 1003);
    return;
  }
  report(self);
}

/** `addDeepCloneReparse` for the type of a type expression. */
function reparseType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, expr: TypeExpr): TypeNodeId {
  "use inline";
  // `checkSourceElementWorker` has no case for a `JSDocVariadicType` or a `JSDocOptionalType`.
  const wrappers = TYPE_SHAPE_VARIADIC | TYPE_SHAPE_OPTIONAL;
  if ((expr.shape & wrappers) !== 0) return reparseJsdocType(self, expr, Reach.Resolved);
  return reparseJsdocType(self, expr, Reach.Checked);
}

/** Like `reparseType`, for a type `checkSourceFile` never reaches. Only `getTypeFromTypeNode` is called for it. */
function reparseUncheckedType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expr: TypeExpr,
): TypeNodeId {
  return reparseJsdocType(self, expr, Reach.Resolved);
}

/** `reparseJSDocTypeLiteral` */
function reparseTagType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, ty: TagType): TypeNodeId {
  if (isTooDeep(self)) return TYPE_NODE_ID_NONE;
  let properties: Pinned<Records<SyntaxTag>>;
  let isArray: boolean;
  let pos: u32;
  switch (ty.kind) {
    case TagTypeKind.None:
      return TYPE_NODE_ID_NONE;
    case TagTypeKind.Expr: {
      const expr = ty.value;
      return reparseType(self, expr);
    }
    case TagTypeKind.Literal: {
      const { properties: properties2, isArray: isArray2, pos: pos2 } = ty;
      properties = properties2;
      isArray = isArray2;
      pos = pos2;
      break;
    }
  }
  const members = pinned(roomy<Member>(properties.length));
  const comments = pinned(new Vec<[usize, Bytes]>());
  for (const property of properties.all()) {
    const kind = property.kind;
    if (!(kind.kind === TagKindTag.Property || kind.kind === TagKindTag.Param)) continue;
    const property2 = kind.value;
    if (property2.name.length === 0) continue;
    const name = property2.name.room[property2.name.length - 1];
    let flags: Flags = FLAGS_REPARSED;
    // A name that isn't an identifier becomes a string-literal name.
    if (!isIdentifier(cowDeref_U8s(name.text))) flags = (flags | (FLAGS_STRING_NAME | FLAGS_LITERAL_NAME)) >>> 0;
    if (isOptional(property2)) flags = (flags | FLAGS_OPTIONAL) >>> 0;
    if (property2.comment.length !== 0) comments.push([members.length, property2.comment]);
    members.push(
      new Member(
        MemberKind.Property,
        { kind: PropKeyKind.Name, value: nameAtom(self, name) },
        flags,
        reparseTagType(self, property2.ty),
        /* init */ EXPR_ID_NONE,
        /* func */ FN_ID_NONE,
        name.start,
        /* start */ property.pos,
        /* loc */ new TextRange(property.pos, property.end),
        /* modifiers */ EMPTY_SPAN,
      ),
    );
  }
  const end = members.length > 0 ? members.room[members.length - 1].loc.end : pos;
  const members2 = fileInAddMembers(self.f, members.all());
  const bytess = comments.all();
  for (const [index, comment] of bytess) self.f.jsdocMemberComments.push([members2.at(index), kept(comment)]);
  const literal = fileInTy(self.f, { kind: TypeNodeKindTag.Object, value: members2 }, pos, end);
  if (isArray) return fileInTy(self.f, { kind: TypeNodeKindTag.Array, value: literal }, pos, end);
  return literal;
}

/** `makeQuestionIfOptional` */
function isOptional(property: Pinned<Property>): boolean {
  "use inline";
  const ty = property.ty;
  if (ty.kind === TagTypeKind.Expr) {
    const expr = ty.value;
    if ((expr.shape & TYPE_SHAPE_OPTIONAL) === TYPE_SHAPE_OPTIONAL) return true;
  }
  return property.isBracketed;
}

/** `gatherTypeParameters` */
function gatherTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  doc: JsDoc,
  typedefOrCallback: boolean,
): Span<TypeParamId> {
  // In a comment with a `@typedef` or a `@callback` the `@template` tags apply to the type being defined.
  let holds = !typedefOrCallback;
  if (holds) {
    holds = doc.tags.all().some(x => {
      const kind = x.kind;
      return kind.kind === TagKindTag.Typedef || kind.kind === TagKindTag.Callback;
    });
  }
  if (holds) return EMPTY_SPAN;
  const params = pinned(new Vec<TypeParam>());
  for (const tag of doc.tags.all()) {
    const kind = tag.kind;
    if (kind.kind !== TagKindTag.Template) continue;
    const template = kind.value;
    const typeParameters = template.params.all();
    for (let index = 0; index < typeParameters.length; index++) {
      const param = typeParameters[index];
      const templateConstraint = template.constraint;
      let constraint: TypeNodeId;
      if (templateConstraint !== null && index === 0) {
        checkNonIdentifierName(self, param.name);
        constraint = reparseType(self, templateConstraint);
      } else {
        constraint = TYPE_NODE_ID_NONE;
      }
      const paramDefault = param.default_;
      const default_ = paramDefault !== null ? reparseType(self, paramDefault) : TYPE_NODE_ID_NONE;
      const all = param.modifiers.all();
      let sum: u32 = 0;
      for (const item of all) sum = (sum | item[0]) >>> 0;
      const flags = (FLAGS_REPARSED | (sum & (FLAGS_CONST | FLAGS_IN | FLAGS_OUT))) >>> 0;
      const paramAll = param.modifiers.all();
      const modifiers2 = pinned(new Vec<Modifier>(64));
      modifiers2.reserve(paramAll.length);
      for (const item of paramAll) modifiers2.push(new Modifier({ kind: ModifierKindTag.Keyword, value: item[0] }, item[1]));
      const modifiers = fileInAddModifiers(self.f, modifiers2.all());
      params.push(
        new TypeParam(
          nameAtom(self, param.name),
          /* pos */ param.name.start,
          /* start */ param.pos,
          param.end,
          constraint,
          default_,
          flags,
          modifiers,
        ),
      );
    }
  }
  return fileInAddTypeParams(self.f, params.all());
}

/** `makeNewCast` */
function makeCast<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeExpr,
  e: ExprId,
  isAssertion: boolean,
): ExprId {
  if (e >= self.f.exprs.length) return e;
  const pos = self.f.exprs.room[e].pos;
  const end = self.f.exprs.room[e].end;
  const [pos2, end2]: [u32, u32] = parenOf(self, e) ?? [pos, end];
  // `isConstTypeReference`
  const kind: ExprKind =
    isAssertion && (ty.shape & TYPE_SHAPE_CONST) !== 0
      ? { kind: ExprKindTag.AsConst, value: e }
      : isAssertion
        ? { kind: ExprKindTag.As, expr: e, ty: reparseType(self, ty) }
        : { kind: ExprKindTag.Satisfies, expr: e, ty: reparseType(self, ty) };
  return fileInExpr(self.f, kind, pos2, end2);
}

/** `reparseTags` (JavaScript only), plus what the checker reads from `host`'s tags in every file. */
export function reparseTags<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  host: Ref<Host>,
  attached: Pinned<Attached>,
): void {
  // Parsing the comments already failed the file.
  if (hasFailed(self)) return;
  const isJs = self.f.isJs;
  // `EagerJSDoc`: in TypeScript `withJSDoc` parses the comments only if one has a link.
  const x = host.value;
  if (x.kind === HostKind.Class) {
    const class_ = x.value;
    if (isJs || attached.hasSeeOrLink) checkGrammarAugmentsTags(self, class_, attached);
  }
  const all = attached.docs.all();
  for (let i = 0; i < all.length; i++) {
    const doc = all[i];
    const isLast = attached.lastHasTags && i + 1 === attached.docs.length;
    const reparsed: Lasting<SyntaxTag[]> = isJs ? doc.tags.all() : [];
    for (const item of reparsed) {
      reparseUnhosted(self, item, host.value, doc);
      if (isLast) reparseHosted(self, item, host, doc);
    }
    if (isLast) noteUnmatchedParameters(self, host.value, doc);
  }
}

/**
 * Adds the type alias for a `@typedef` or a `@callback`, wrapped in the namespaces of its name
 * (`wrapInJSDocNamespace`).
 */
function reparseAlias<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: DeclaredName,
  ty: TypeNodeId,
  tag: Pinned<SyntaxTag>,
  host: Host,
  doc: JsDoc,
): void {
  const typeParams = gatherTypeParameters(self, doc, true);
  let flags: Flags = FLAGS_REPARSED;
  if (name.namespaces.length !== 0) flags = (flags | FLAGS_EXPORT) >>> 0;
  const alias = new Alias(nameAtom(self, name.name), name.name.start, flags, typeParams, ty, STMT_ID_NONE);
  const alias2 = fileInAddAlias(self.f, alias);
  let statement: StmtId = fileInStmt(self.f, { kind: StmtKindTag.TypeAlias, value: alias2 }, tag.pos);
  self.f.stmts.room[statement] = self.f.stmts.room[statement].withLoc(new TextRange(tag.pos, tag.end));
  // `IsImplicitlyExportedJSDocDeclaration`: the binder exports the outermost one, and only from a module.
  const all = name.namespaces.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const namespace = all[i];
    const module: Module = new Module(
      { kind: ModuleNameKind.Ident, value: nameAtom(self, namespace) },
      /* namePos */ namespace.start,
      i > 0 ? FLAGS_REPARSED | FLAGS_EXPORT : host.kind === HostKind.ClassMember ? FLAGS_REPARSED | FLAGS_CLASS_ELEMENT : FLAGS_REPARSED,
      /* body */ fileInList<StmtId>(self.f, [statement]),
      /* hasBody */ true,
      /* specifiesModule */ false,
      /* isErased */ true,
      STMT_ID_NONE,
    );
    const module2 = fileInAddModule(self.f, module);
    statement = fileInStmt(self.f, { kind: StmtKindTag.Module, value: module2 }, namespace.start);
    // `parseJSDocTypeNameWithNamespace`: the rest of the name is its body.
    self.f.stmts.room[statement] = self.f.stmts.room[statement].withLoc(new TextRange(namespace.start, name.name.end));
  }
  // `parseListIndex` only passes on type aliases and imports, so the namespace becomes a member of the class.
  if (name.namespaces.length > 0 && host.kind === HostKind.ClassMember) {
    const outermost = name.namespaces.room[0];
    flag(self, DiagnosticKind.Grammar, 1235, [outermost.start, 0], []);
  }
  self.jsdoc.reparsed.push(statement);
}

/** `reparseUnhosted` */
function reparseUnhosted<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  tag: Pinned<SyntaxTag>,
  host: Host,
  doc: JsDoc,
): void {
  const kind = tag.kind;
  switch (kind.kind) {
    case TagKindTag.Typedef: {
      const typedef = kind.value;
      if (typedef.ty.kind === TagTypeKind.None) return;
      checkNonIdentifierName(self, typedef.name.name);
      const ty = reparseTagType(self, typedef.ty);
      reparseAlias(self, typedef.name, ty, tag, host, doc);
      return;
    }
    case TagKindTag.Callback: {
      const callback = kind.value;
      const signature = reparseSignature(self, callback.signature, null, doc, tag);
      const kind2: TypeNodeKind = { kind: TypeNodeKindTag.Fn, value: signature };
      const ty = fileInTy(self.f, kind2, callback.signature.pos, tag.end);
      reparseAlias(self, callback.name, ty, tag, host, doc);
      return;
    }
    case TagKindTag.Import: {
      const import_ = kind.value;
      if (!import_.hasClause) return;
      // `checkImportDeclaration` returns after `checkGrammarModuleElementContext`.
      const reach = (self.lists & 2) === 0 ? Reach.Checked : Reach.Unvisited;
      const loc = new TextRange(tag.pos, tag.end);
      const statement = reparseJsdocImport(self, import_, loc, reach);
      self.jsdoc.reparsed.push(statement);
      return;
    }
    case TagKindTag.Overload: {
      const signature = kind.value;
      // Only for function, method and constructor declarations outside of object literals.
      if (isInObjectLiteral(self)) return;
      // `tag.TagName()`
      const loc = new TextRange(tag.namePos, (tag.namePos + 8) >>> 0);
      if (host.kind === HostKind.Function) {
        const func = host.value;
        if (fnIdIsSome(func) && self.f.fns.room[func].kind === FnKind.Decl) {
          const signature2 = reparseSignature(self, signature, func, doc, tag);
          const statement = fileInStmt(self.f, { kind: StmtKindTag.Fn, value: signature2 }, tag.namePos);
          self.f.stmts.room[statement] = self.f.stmts.room[statement].withLoc(loc);
          self.jsdoc.reparsed.push(statement);
          return;
        }
      }
      if (host.kind === HostKind.ClassMember) {
        const member = host.value;
        const kind = member.kind;
        if (
          (kind === MemberKind.Method || kind === MemberKind.Constructor) &&
          member.key.kind !== PropKeyKind.Computed &&
          fnIdIsSome(member.func)
        ) {
          const func = reparseSignature(self, signature, member.func, doc, tag);
          self.s.members.push(
            new Member(
              member.kind,
              member.key,
              (modifiersOf(member.flags) | FLAGS_REPARSED) >>> 0,
              TYPE_NODE_ID_NONE,
              /* init */ EXPR_ID_NONE,
              func,
              member.namePos,
              /* start */ tag.namePos,
              loc,
              member.modifiers,
            ),
          );
          return;
        }
      }
      return;
    }
    default:
      return;
  }
}

/**
 * Parameter name for tag number `index` of a signature, whose name is `text`. Characters that aren't valid in an
 * identifier become `_`.
 */
function parameterName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  text: Bytes,
  index: usize,
): SemaAtom {
  if (isIdentifier(text)) return atom(self, text);
  if (text.length === 0) {
    return atom(self, bytesNear(`_${index}`));
  }
  const spelled = pinned(new Buf());
  spelled.reserve(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    spelled.push(isAsciiLetter(c) || c === 95 || c === 36 || c >= 128 || (i > 0 && isAsciiDigit(c)) ? c : ch("_"));
  }
  return atom(self, spelled.bytes());
}

/** `reparseJSDocSignature`. `like`: the function an `@overload` tag is on. `null`: a `@callback`'s function type. */
function reparseSignature<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  signature: Pinned<Signature>,
  like: FnId | null,
  doc: JsDoc,
  tag: Pinned<SyntaxTag>,
): FnId {
  const like2 = like !== null ? self.f.fns.room[like] : null;
  // `checkNonIdentifierName(fun.Name())`: the only invalid name the parser accepts is a missing one.
  if (like2 !== null) {
    const kind = like2.kind;
    if (
      (kind === FnKind.Decl || kind === FnKind.Method) &&
      like2.name === empty &&
      (like2.flags & (FLAGS_COMPUTED_NAME | FLAGS_LITERAL_NAME)) === 0
    )
      checkNonIdentifierName(self, JsdocName.missing(like2.namePos));
  }
  const typeParams = like2 !== null ? gatherTypeParameters(self, doc, false) : EMPTY_SPAN;
  const source = self.lx.src;
  let thisParam: ParamId = PARAM_ID_NONE;
  const params = pinned(roomy<Param>(signature.params.length));
  const all = signature.params.all();
  for (let index = 0; index < all.length; index++) {
    const param = all[index];
    const loc: TextRange = new TextRange(param.pos, param.end);
    const kind = param.kind;
    if (kind.kind === TagKindTag.This) {
      const ty = kind.value;
      if (paramIdIsNone(thisParam)) {
        // `thisIdent.Loc = thisTag.Loc`
        const text = param.pos <= param.end && param.end <= source.length ? cut(source, param.pos, param.end) : null;
        const name = atom(self, text ?? NOTHING);
        const this_: Param = new Param(
          fileInPat(self.f, { kind: PatKindTag.Ident, value: name }, param.pos, param.end),
          reparseType(self, ty),
          /* default_ */ EXPR_ID_NONE,
          FLAGS_REPARSED,
          param.pos,
          loc,
        );
        thisParam = fileInAddParam(self.f, this_);
      }
      continue;
    }
    if (!(kind.kind === TagKindTag.Param || kind.kind === TagKindTag.Property)) continue;
    const property = kind.value;
    // `@param x.y` describes a property of another parameter.
    if (property.name.length !== 1) continue;
    const name = property.name.room[0];
    let flags: Flags = FLAGS_REPARSED;
    const propertyTy = property.ty;
    let ty: TypeNodeId;
    if (
      propertyTy.kind === TagTypeKind.Expr &&
      (propertyTy.value.shape & TYPE_SHAPE_VARIADIC) === TYPE_SHAPE_VARIADIC &&
      (propertyTy.value.shape & TYPE_SHAPE_OPTIONAL) !== TYPE_SHAPE_OPTIONAL
    ) {
      const expr = propertyTy.value;
      // The type after the dots is used unchanged as the type of the parameter.
      flags = (flags | FLAGS_REST) >>> 0;
      ty = reparseType(self, new TypeExpr(expr.entry, expr.pos, expr.shape & (~TYPE_SHAPE_VARIADIC & 255)));
    } else {
      ty = reparseTagType(self, property.ty);
    }
    if (isOptional(property)) flags = (flags | FLAGS_OPTIONAL) >>> 0;
    const nameAtom = parameterName(self, cowDeref_U8s(name.text), index);
    params.push(
      new Param(
        fileInPat(self.f, { kind: PatKindTag.Ident, value: nameAtom }, name.start, name.end),
        ty,
        /* default_ */ EXPR_ID_NONE,
        flags,
        param.pos,
        loc,
      ),
    );
  }
  const pos = like2 !== null ? tag.namePos : signature.pos;
  const signatureRet = signature.ret;
  const ret =
    signatureRet !== null
      ? reparseType(self, signatureRet)
      : signatureRet === null && like2 !== null
        ? TYPE_NODE_ID_NONE
        : fileInTy(self.f, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, pos, pos);
  let kind: FnKind;
  let flags: u32;
  let name: u32;
  if (like2 !== null) {
    kind = like2.kind;
    flags = modifiersOf(like2.flags);
    name = like2.name;
  } else {
    kind = FnKind.FunctionType;
    flags = 0;
    name = ATOM_NONE;
  }
  let span = fileInAddParams(self.f, params.all());
  // `GetThisParameter`. A parameter created from an `@this` tag precedes every `@param` tag.
  if (paramIdIsNone(thisParam)) {
    const [lhs, lhs2]: [ParamId, Span<ParamId>] = fileInSplitThisParameter(self.f, span);
    thisParam = lhs;
    span = lhs2;
  }
  // `clonedName`: the name of the function the `@overload` tag is on, at its own position.
  return fileInAddFn(
    self.f,
    new Func(
      kind,
      (flags | FLAGS_REPARSED) >>> 0,
      name,
      like2 !== null ? like2.namePos : pos,
      typeParams,
      /* params */ span,
      thisParam,
      ret,
      { kind: FnBodyKind.None },
      /* anchor */ pos,
      /* start */ pos,
      /* textStart */ pos,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
}

/** `reparseHosted` */
function reparseHosted<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  tag: Pinned<SyntaxTag>,
  host: Ref<Host>,
  doc: JsDoc,
): void {
  const kind = tag.kind;
  switch (kind.kind) {
    case TagKindTag.Type: {
      const ty = kind.value;
      const all = doc.tags.all();
      let found: Pinned<SyntaxTag> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const t = all[i];
        if (t.kind.kind !== TagKindTag.Type) continue;
        found = t;
        break;
      }
      const isLast = found !== null && found.pos === tag.pos;
      reparseTypeTag(self, ty, host, isLast);
      return;
    }
    case TagKindTag.Satisfies:
      reparseSatisfiesTag(self, kind.value, host);
      return;
    case TagKindTag.Template: {
      const func = functionLikeHost(self, host.value);
      if (fnIdIsSome(func)) {
        if (self.f.fns.room[func].typeParams.isEmpty() && !hasFullSignature(self, func)) {
          const typeParams = gatherTypeParameters(self, doc, false);
          self.f.fns.room[func] = self.f.fns.room[func].withTypeParams(typeParams);
          // `checkGrammarConstructorTypeParameters`: the list starts with its first tag.
          if (self.f.fns.room[func].kind === FnKind.Constructor && !typeParams.isEmpty()) {
            flag(self, DiagnosticKind.Grammar, 1092, [tag.pos, tag.end], []);
            return;
          }
          return;
        }
        return;
      }
      const x = host.value;
      if (x.kind === HostKind.Class) {
        const class_ = x.value;
        if (self.f.classes.room[class_].typeParams.isEmpty()) {
          const typeParams = gatherTypeParameters(self, doc, false);
          self.f.classes.room[class_].typeParams = typeParams;
          return;
        }
      }
      return;
    }
    case TagKindTag.Param: {
      const property = kind.value;
      reparseParamTag(self, tag, property, host.value, doc);
      return;
    }
    case TagKindTag.This: {
      const ty = kind.value;
      const func = functionLikeHost(self, host.value);
      if (fnIdIsSome(func) && paramIdIsNone(self.f.fns.room[func].thisParam)) {
        // `finishReparsedNode(thisParam, tag.TagName())`
        const this_ = new Param(
          fileInPat(self.f, { kind: PatKindTag.Missing }, tag.namePos, tag.namePos),
          reparseType(self, ty),
          /* default_ */ EXPR_ID_NONE,
          FLAGS_REPARSED,
          tag.namePos,
          /* loc */ new TextRange(tag.namePos, (tag.namePos + 4) >>> 0),
        );
        const this2 = fileInAddParam(self.f, this_);
        self.f.fns.room[func] = self.f.fns.room[func].withThisParam(this2);
        // `checkParameter`: the parameter is positioned at the tag's name.
        const kind = self.f.fns.room[func].kind;
        let code: u32 | null;
        switch (kind) {
          case FnKind.Arrow:
            code = 2730;
            break;
          case FnKind.Constructor:
            code = 2681;
            break;
          case FnKind.Getter:
          case FnKind.Setter:
            code = 2784;
            break;
          default:
            code = null;
        }
        if (code !== null) {
          flag(self, DiagnosticKind.Checker, code, [tag.namePos, 0], []);
          return;
        }
        return;
      }
      return;
    }
    case TagKindTag.Return:
      if (kind.value !== null) {
        const ty = kind.value;
        const func = functionLikeHost(self, host.value);
        if (fnIdIsSome(func) && !hasFullSignature(self, func) && typeNodeIdIsNone(self.f.fns.room[func].ret)) {
          const ty2 = reparseType(self, ty);
          self.f.fns.room[func] = self.f.fns.room[func].withRet(ty2);
          return;
        }
        return;
      }
      break;
    case TagKindTag.Modifier: {
      const modifier = kind.value;
      reparseModifierTag(self, modifier, tag, host);
      return;
    }
    case TagKindTag.Implements: {
      const className = kind.value;
      // A missing name is never resolved.
      const x = host.value;
      if (x.kind === HostKind.Class) {
        const class_ = x.value;
        if (className.name.length > 0 && !className.name.room[0].isMissing()) {
          const implemented = reparseClassName(self, className);
          const [from, to]: [usize, usize] = self.f.classes.room[class_].implements_.range();
          const all = pinned(new Vec<u32>());
          all.reserve(Math.max(to - from, 0));
          for (let i = from; i < to; i++) all.push(scopeIdFrom(self.f.ids.room[i]));
          all.push(implemented);
          const implements_ = fileInList(self.f, all.all());
          self.f.classes.room[class_].implements_ = implements_;
          return;
        }
      }
      return;
    }
    case TagKindTag.Augments: {
      const className = kind.first;
      const x = host.value;
      if (x.kind === HostKind.Class) {
        const class_ = x.value;
        reparseAugmentsTag(self, className, class_);
        return;
      }
      return;
    }
  }
}

/** `@param`, `@arg`, `@argument` */
function reparseParamTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  tag: Pinned<SyntaxTag>,
  property: Pinned<Property>,
  host: Host,
  doc: JsDoc,
): void {
  const func = functionLikeHost(self, host);
  if (fnIdIsNone(func) || hasFullSignature(self, func)) return;
  const param = findMatchingParameter(self, func, tag, property, doc);
  if (param === null) return;
  if (typeNodeIdIsNone(self.f.params.room[param].ty) && property.ty.kind !== TagTypeKind.None) {
    const ty = reparseTagType(self, property.ty);
    self.f.params.room[param] = self.f.params.room[param].withTy(ty);
  }
  if ((self.f.params.room[param].flags & FLAGS_OPTIONAL) !== 0 || !isOptional(property)) return;
  self.f.params.room[param] = self.f.params.room[param].withFlags(
    (self.f.params.room[param].flags | (FLAGS_OPTIONAL | FLAGS_REPARSED)) >>> 0,
  );
  // `checkGrammarParameterList`, `checkGrammarAccessor`: the `?` is positioned at the tag.
  const fn = self.f.fns.room[func];
  const { kind, typeParams, params, ret } = fn;
  if ((self.f.params.room[param].flags & FLAGS_REST) !== 0) {
    flag(self, DiagnosticKind.Grammar, 1047, [tag.pos, tag.end], []);
    return;
  }
  if (kind === FnKind.Setter && typeParams.isEmpty() && params.len === 1 && typeNodeIdIsNone(ret)) {
    flag(self, DiagnosticKind.Grammar, 1051, [tag.pos, tag.end], []);
  }
}

/** `A.B<T>` as a type. */
function reparseClassName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  className: Pinned<ClassName>,
): TypeNodeId {
  const all = className.name.all();
  const name2 = pinned(new Vec<[u32, u32]>(64));
  name2.reserve(all.length);
  for (const item of all) name2.push([nameAtom(self, item), item.start]);
  const args = reparseTypeArguments(self, className);
  const all2 = name2.all();
  const start = self.f.names.length;
  for (const [text, packedPos] of all2) self.f.names.push(new SemaHirName(text, packedPos));
  const names = self.f.names.all();
  const from = start + 1;
  for (let i = from; i < names.length; i++) names[i] = names[i].withPackedPos((names[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start, self.f.names.length - start);
  const pos = className.name.length > 0 ? className.name.room[0].start : 0;
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Ref, name, args };
  return fileInTy(self.f, kind, pos, className.end);
}

function reparseTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  className: Pinned<ClassName>,
): IdList<TypeNodeId> {
  "use inline";
  const typeArgs = className.typeArgs;
  if (typeArgs !== null) return reparseJsdocTypeArguments(self, typeArgs);
  return EMPTY_ID_LIST;
}

/**
 * `checkGrammarClassDeclarationHeritageClauses`: reports the first `@augments` tag, in any comment, whose last
 * name differs from the `extends` clause's. `Checker.checkGrammarAugmentsTags` chooses between this error and
 * the others.
 */
function checkGrammarAugmentsTags<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  class_: ClassId,
  attached: Pinned<Attached>,
): void {
  const extends_ = self.f.classes.room[class_].extends_;
  if (exprIdIsNone(extends_) || parenOf(self, extends_) !== null) return;
  // `getIdentifierFromEntityNameExpression`
  const kind = self.f.exprs.room[extends_].kind;
  if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot)) return;
  const target = kind.kind === ExprKindTag.Ident ? kind.value : kind.kind === ExprKindTag.Dot ? kind.name : unreachable();
  for (const part of attached.docs.all()) {
    for (const tag of part.tags.all()) {
      const kind = tag.kind;
      if (kind.kind === TagKindTag.Augments) {
        const { first: className, second: tagName } = kind;
        if (className.name.length > 0) {
          const source = className.name.room[className.name.length - 1];
          if (target !== nameAtom(self, source)) {
            const names = cowDeref_U8s(tagName);
            const names2 = cowDeref_U8s(source.text);
            const names3 = self.lx.textOf(target);
            const diagnostic = pinned(Diagnostic.new(DiagnosticKind.Grammar, [source.start, source.end], 8023, [names, names2, names3]));
            self.f.diagnostics.push(diagnostic);
            self.f.unmatchedAugmentsTags.push([class_, source.start]);
            return;
          }
        }
      }
    }
  }
}

/** `@augments`, `@extends`: moves the type arguments to the `extends` clause if it names the same class. */
function reparseAugmentsTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  className: Pinned<ClassName>,
  class_: ClassId,
): void {
  const classe = self.f.classes.room[class_];
  const { extends_, extendsArgs } = classe;
  if (exprIdIsNone(extends_)) return;
  // From the last name to the first.
  const extendsNames = pinned(new Vec<u32>());
  let at: ExprId = extends_;
  let isEntityName: boolean;
  for (;;) {
    if (parenOf(self, at) !== null) {
      isEntityName = false;
      break;
    }
    const kind = self.f.exprs.room[at].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      extendsNames.push(name);
      isEntityName = true;
      break;
    }
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      extendsNames.push(kind.name);
      at = obj;
    } else {
      isEntityName = false;
      break;
    }
  }
  // `HasSamePropertyAccessName`
  let isSame2: boolean = isEntityName && extendsNames.length === className.name.length;
  if (isSame2) {
    const all = extendsNames.all();
    const names = className.name.all();
    const count = Math.min(all.length, names.length);
    isSame2 = allFrom(0, count, i => {
      const a = all[all.length - 1 - i];
      const b = names[i];
      return a === nameAtom(self, b);
    });
  }
  if (isSame2 && extendsArgs.isEmpty() && className.typeArgs !== null) {
    const args = reparseTypeArguments(self, className);
    self.f.classes.room[class_].extendsArgs = args;
  }
}

/** `@type` */
function reparseTypeTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeExpr,
  host: Ref<Host>,
  isLastTypeTag: boolean,
): void {
  const x = host.value;
  switch (x.kind) {
    case HostKind.VariableStatement: {
      const decls = x.value;
      const from = decls.start;
      const end = (decls.start + decls.len) >>> 0;
      let decl: u32 | null = null;
      for (let i = from; i < end; i++) {
        const item = scopeIdFrom(i);
        if (typeNodeIdIsNone(self.f.varDecls.room[item].ty)) {
          decl = item;
          break;
        }
      }
      if (decl !== null) {
        const ty2 = reparseType(self, ty);
        self.f.varDecls.room[decl] = self.f.varDecls.room[decl].withTy(ty2);
        return;
      }
      break;
    }
    case HostKind.VariableDeclaration: {
      const decl = x.value;
      if (typeNodeIdIsNone(self.f.varDecls.room[decl].ty)) {
        const ty2 = reparseType(self, ty);
        self.f.varDecls.room[decl] = self.f.varDecls.room[decl].withTy(ty2);
        return;
      }
      break;
    }
    case HostKind.ExportAssignment: {
      const stmt = x.value;
      const owner: JsDocTypeOwner = { kind: JsDocTypeOwnerKind.Export, value: stmt };
      if (self.f.jsdocTypes.length === 0 || !equalsJsDocTypeOwner(self.f.jsdocTypes.room[self.f.jsdocTypes.length - 1][0], owner)) {
        const ty2 = reparseUncheckedType(self, ty);
        self.f.jsdocTypes.push([owner, ty2]);
        return;
      }
      break;
    }
    case HostKind.ClassMember: {
      let member = x.value;
      if (member.kind === MemberKind.Property) {
        if (typeNodeIdIsNone(member.ty)) {
          const next = reparseType(self, ty);
          member = member.withTy(next);
          host.value = { kind: HostKind.ClassMember, value: member } as Host;
          return;
        }
        break;
      }
      if (x.value.kind === MemberKind.Getter) {
        if (typeNodeIdIsNone(self.f.fns.room[getValueOfHost(host.value).func].ret)) {
          const ty2 = reparseType(self, ty);
          const id = getValueOfHost(host.value).func;
          self.f.fns.room[id] = self.f.fns.room[id].withRet(ty2);
          return;
        }
        break;
      }
      break;
    }
    case HostKind.Property: {
      const prop = x.first;
      let propTy: u32 = x.second;
      const kind = prop.kind;
      if (kind === PropKind.Init || kind === PropKind.Shorthand) {
        if (typeNodeIdIsNone(propTy)) {
          propTy = reparseUncheckedType(self, ty);
          host.value = withSecondOfHost(host.value, propTy);
          return;
        }
      } else if (kind === PropKind.Getter) {
        const func = functionOfExpression(self, prop.value);
        if (fnIdIsSome(func) && typeNodeIdIsNone(self.f.fns.room[func].ret)) {
          const ty2 = reparseType(self, ty);
          self.f.fns.room[func] = self.f.fns.room[func].withRet(ty2);
          return;
        }
      }
      break;
    }
    case HostKind.Parameter: {
      const param = x.value;
      if (typeNodeIdIsNone(self.f.params.room[param].ty)) {
        const ty2 = reparseType(self, ty);
        self.f.params.room[param] = self.f.params.room[param].withTy(ty2);
        return;
      }
      break;
    }
    case HostKind.ExpressionStatement: {
      const stmt = x.value;
      const e = statementExpression(self, stmt);
      if (exprIdIsSome(e) && isAssignmentDeclaration(self, e)) {
        // `SetType` is unconditional here, so the last tag wins.
        if (isLastTypeTag) {
          const ty2 = reparseUncheckedType(self, ty);
          const owner: JsDocTypeOwner = { kind: JsDocTypeOwnerKind.Assign, value: e };
          self.f.jsdocTypes.push([owner, ty2]);
        }
        return;
      }
      break;
    }
    case HostKind.ReturnStatement: {
      const stmt = x.value;
      const e = statementExpression(self, stmt);
      if (exprIdIsSome(e)) {
        const cast = makeCast(self, ty, e, true);
        setStatementExpression(self, stmt, cast);
        return;
      }
      break;
    }
    case HostKind.Parenthesized: {
      let e: u32 = x.value;
      e = makeCast(self, ty, e, true);
      host.value = { kind: HostKind.Parenthesized, value: e } as Host;
      return;
    }
  }
  const func = functionLikeHost(self, host.value);
  if (fnIdIsNone(func) || hasFullSignature(self, func)) return;
  const function_ = self.f.fns.room[func];
  const { typeParams, params, ret } = function_;
  let hasNoTypedParams = typeNodeIdIsNone(function_.thisTy(self.f));
  if (hasNoTypedParams) {
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    hasNoTypedParams = allFrom(from, end, i => typeNodeIdIsNone(self.f.params.room[scopeIdFrom(i)].ty));
  }
  if (typeParams.isEmpty() && typeNodeIdIsNone(ret) && hasNoTypedParams) {
    const ty2 = reparseUncheckedType(self, ty);
    self.f.jsdocTypes.push([{ kind: JsDocTypeOwnerKind.Fn, value: func }, ty2]);
    self.jsdoc.fullSignatures.insert(func);
  }
}

/** `@satisfies` */
function reparseSatisfiesTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeExpr,
  host: Ref<Host>,
): void {
  const x = host.value;
  switch (x.kind) {
    case HostKind.VariableStatement: {
      const decls = x.value;
      const from = decls.start;
      const end = (decls.start + decls.len) >>> 0;
      let decl: u32 | null = null;
      for (let i = from; i < end; i++) {
        const item = scopeIdFrom(i);
        if (exprIdIsSome(self.f.varDecls.room[item].init)) {
          decl = item;
          break;
        }
      }
      if (decl !== null) {
        const cast = makeCast(self, ty, self.f.varDecls.room[decl].init, false);
        self.f.varDecls.room[decl] = self.f.varDecls.room[decl].withInit(cast);
        return;
      }
      return;
    }
    case HostKind.VariableDeclaration: {
      const decl = x.value;
      const init = self.f.varDecls.room[decl].init;
      if (exprIdIsSome(init)) {
        const cast = makeCast(self, ty, init, false);
        self.f.varDecls.room[decl] = self.f.varDecls.room[decl].withInit(cast);
        return;
      }
      return;
    }
    case HostKind.ClassMember: {
      let member = x.value;
      if (member.kind === MemberKind.Property) {
        if (exprIdIsSome(member.init)) {
          const next = makeCast(self, ty, member.init, false);
          member = member.withInit(next);
          host.value = { kind: HostKind.ClassMember, value: member } as Host;
          return;
        }
        return;
      }
      break;
    }
    case HostKind.Property: {
      let prop = x.first;
      if (prop.kind === PropKind.Init) {
        if (exprIdIsSome(prop.value)) {
          const next = makeCast(self, ty, prop.value, false);
          prop = prop.withValue(next);
          host.value = withFirstOfHost(host.value, prop);
          return;
        }
        return;
      }
      break;
    }
    case HostKind.ReturnStatement: {
      const stmt = x.value;
      const e = statementExpression(self, stmt);
      if (exprIdIsSome(e)) {
        const cast = makeCast(self, ty, e, false);
        setStatementExpression(self, stmt, cast);
        return;
      }
      return;
    }
    case HostKind.ExportAssignment: {
      const stmt = x.value;
      const e = statementExpression(self, stmt);
      if (exprIdIsSome(e)) {
        const cast = makeCast(self, ty, e, false);
        setStatementExpression(self, stmt, cast);
        return;
      }
      return;
    }
    case HostKind.Parenthesized: {
      let e: u32 = x.value;
      e = makeCast(self, ty, e, false);
      host.value = { kind: HostKind.Parenthesized, value: e } as Host;
      return;
    }
    case HostKind.ExpressionStatement: {
      const stmt = x.value;
      const e = statementExpression(self, stmt);
      if (exprIdIsSome(e) && isAssignmentDeclaration(self, e)) {
        const kind = self.f.exprs.room[e].kind;
        if (kind.kind === ExprKindTag.Assign) {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const target = kind.target;
          const value = makeCast(self, ty, kind.value, false);
          self.f.exprs.room[e] = self.f.exprs.room[e].withKind({ kind: ExprKindTag.Assign, op: op ?? 255, target, value });
          return;
        }
      }
      return;
    }
  }
}

/** `@public`, `@private`, `@protected`, `@readonly`, `@override` */
function reparseModifierTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  modifier: Flags,
  tag: Pinned<SyntaxTag>,
  host: Ref<Host>,
): void {
  const x = host.value;
  if (x.kind === HostKind.ExpressionStatement) {
    const stmt = x.value;
    const e = statementExpression(self, stmt);
    if (exprIdIsSome(e) && parenOf(self, e) === null && self.f.exprs.room[e].kind.kind === ExprKindTag.Assign) {
      const last = self.f.jsdocModifiers.length - 1;
      if (self.f.jsdocModifiers.length > 0 && self.f.jsdocModifiers.room[last][0] === e) {
        self.f.jsdocModifiers.room[last] = [self.f.jsdocModifiers.room[last][0], (self.f.jsdocModifiers.room[last][1] | modifier) >>> 0];
        return;
      }
      self.f.jsdocModifiers.push([e, modifier]);
      return;
    }
    return;
  }
  if (x.kind === HostKind.ClassMember) {
    let member = x.value;
    const kind = member.kind;
    let isModified: boolean;
    switch (kind) {
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
        // They aren't modifiers in an object literal or in anything nested in one.
        isModified = !isInObjectLiteral(self);
        break;
      case MemberKind.Property:
      case MemberKind.Constructor:
        isModified = true;
        break;
      default:
        isModified = false;
    }
    if (isModified) {
      member = member.withFlags((member.flags | modifier) >>> 0);
      host.value = { kind: HostKind.ClassMember, value: member } as Host;
      if (fnIdIsSome(member.func)) {
        const id = member.func;
        self.f.fns.room[id] = self.f.fns.room[id].withFlags((self.f.fns.room[id].flags | modifier) >>> 0);
      }
      // Modifiers synthesized from tags come after those in the source.
      self.s.modifiers.push(new Modifier({ kind: ModifierKindTag.Keyword, value: (modifier | FLAGS_REPARSED) >>> 0 }, tag.pos));
    }
  }
}

/** `findMatchingParameter` */
function findMatchingParameter<GENERAL extends boolean, COMMENTS extends boolean>(
  semaParserParserParser: Parser<GENERAL, COMMENTS>,
  func: FnId,
  tag: Pinned<SyntaxTag>,
  property: Pinned<Property>,
  doc: JsDoc,
): ParamId | null {
  const all = doc.tags.all();
  let tagIndex: usize | null = null;
  let count = 0;
  for (const item of all) {
    if (item.kind.kind !== TagKindTag.Param) continue;
    if (item === tag) {
      tagIndex = count;
      break;
    }
    count++;
  }
  let tagName: [SemaAtom, boolean] | null;
  if (property.name.length === 1) {
    const name = property.name.room[0];
    tagName = [nameAtom(semaParserParserParser, name), name.isMissing()];
  } else {
    tagName = null;
  }
  const self = semaParserParserParser.f.fns.room[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const count2 = end - from;
  let matching: [usize, u32] | null = null;
  for (let item = 0; item < count2; item++) {
    const param = scopeIdFrom(from + item);
    const kind = semaParserParserParser.f.pats.room[semaParserParserParser.f.params.room[param].pat].kind;
    if (
      kind.kind === PatKindTag.Ident
        ? tagName !== null && (kind.value === tagName[0] || (tagIndex === item && tagName[1]))
        : tagIndex === item
    ) {
      matching = [item, param];
      break;
    }
  }
  return matching !== null ? matching[1] : null;
}

/**
 * `checkUnmatchedJSDocParameters`, as far as syntax can decide. `getAllJSDocTags`: only the nearest comment
 * counts, and it gets here first.
 */
function noteUnmatchedParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  semaParserParserParser: Parser<GENERAL, COMMENTS>,
  host: Host,
  doc: JsDoc,
): void {
  let func: FnId;
  if (host.kind === HostKind.ExpressionStatement) {
    const stmt = host.value;
    // `GetNextJSDocCommentLocation` doesn't look through an assignment.
    func = functionOfExpression(semaParserParserParser, statementExpression(semaParserParserParser, stmt));
  } else if (host.kind === HostKind.VariableDeclaration) {
    const decl = host.value;
    func = functionOfExpression(semaParserParserParser, semaParserParserParser.f.varDecls.room[decl].init);
  } else {
    func = functionLikeHost(semaParserParserParser, host);
  }
  if (fnIdIsNone(func) || !semaParserParserParser.jsdoc.documentedFunctions.insert(func)) return;
  const all = doc.tags.all();
  const tags = pinned(new Vec<Pinned<Property>>());
  for (const item of all) {
    const kind = item.kind;
    let property: Pinned<Property> | null = null;
    if (kind.kind === TagKindTag.Param) {
      const property2 = kind.value;
      if (property2.name.length !== 1 || !property2.name.room[0].isMissing()) property = property2;
    }
    if (property === null) continue;
    tags.push(property);
  }
  if (tags.length === 0) return;
  const last = tags.room[tags.length - 1];
  semaParserParserParser.f.functionsWithParamTags.push(func);
  // `isJs`
  if (!semaParserParserParser.f.isJs) return;
  const names = pinned(new Vec<u32>());
  const isPattern = pinned(new Vec<boolean>());
  const self = semaParserParserParser.f.fns.room[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const param = scopeIdFrom(i);
    const kind = semaParserParserParser.f.pats.room[semaParserParserParser.f.params.room[param].pat].kind;
    switch (kind.kind) {
      case PatKindTag.Ident: {
        const name = kind.value;
        names.push(name);
        isPattern.push(false);
        break;
      }
      case PatKindTag.Object:
      case PatKindTag.Array:
        isPattern.push(true);
        break;
      case PatKindTag.Missing:
        isPattern.push(false);
        break;
    }
  }
  const isMatched = pinned(roomy<boolean>(tags.length));
  const propertys = tags.all();
  for (let index = 0; index < propertys.length; index++) {
    const property = propertys[index];
    let holds: boolean;
    if (index < isPattern.length && isPattern.room[index] === true) {
      holds = true;
    } else if (property.name.length === 1) {
      const name = property.name.room[0];
      const atom = nameAtom(semaParserParserParser, name);
      holds = names.all().includes(atom);
    } else {
      holds = false;
    }
    isMatched.push(holds);
  }
  const errors = pinned(new Vec<[Lasting<JsdocName[]>, u32]>());
  // If the function refers to `arguments`, the last tag may describe it.
  if (last.name.length === 1 && isMatched.length > 0 && isMatched.room[isMatched.length - 1] === false) {
    if (last.ty.kind !== TagTypeKind.None && !isArrayType(last.ty)) errors.push([last.name.all(), 8029]);
  }
  pushUnmatchedNames(tags.all(), isMatched.all(), errors);
  for (const [name, code] of errors.all()) {
    if (!(name.length > 0 && name.length > 0)) continue;
    const first = name[0];
    const last = name[name.length - 1];
    const left = subarray(name, 0, name.length - 1);
    // The name and, for a qualified name, the part before its last dot.
    const whole = pinned(entityNameToString(name));
    const left2 = pinned(entityNameToString(left));
    const args: Lasting<Bytes[]> = code === 8032 ? [whole.bytes(), left2.bytes()] : [whole.bytes()];
    const diagnostic = pinned(Diagnostic.new(DiagnosticKind.Checker, [first.start, last.end], code, args));
    semaParserParserParser.f.jsdocParamErrors.push([func, diagnostic]);
  }
}

/** `isArrayType`, decided from the syntax of the type. */
function isArrayType(ty: TagType): boolean {
  switch (ty.kind) {
    case TagTypeKind.None:
      return false;
    case TagTypeKind.Literal:
      return ty.isArray;
    case TagTypeKind.Expr: {
      const expr = ty.value;
      if ((expr.shape & TYPE_SHAPE_OPTIONAL) === TYPE_SHAPE_OPTIONAL) return false;
      const tyExpr = ty.value;
      if ((tyExpr.shape & TYPE_SHAPE_VARIADIC) === TYPE_SHAPE_VARIADIC) return true;
      const expr2 = ty.value;
      return (expr2.shape & (TYPE_SHAPE_ARRAY | TYPE_SHAPE_ARRAY_REFERENCE)) !== 0;
    }
  }
}
