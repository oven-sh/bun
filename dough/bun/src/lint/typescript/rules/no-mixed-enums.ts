"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { letters } from "dough";
import { type Enum, EnumMember, type Module, ModuleNameKind } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Scope,
  type SemanticSymbol,
  newDeclaration,
  nodeScope,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { typesGetTypeAtLocation } from "../../types/index.ts";
import { nameOfTsSymbol3 } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import { isTypeFlagSet } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { TYPE_FLAGS_NUMBER_LIKE, TYPE_FLAGS_STRING_LIKE } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow enums from having both number and string members. */
export class NoMixedEnums implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-mixed-enums", LintRuleKind.Problem).withPresets(PRESETS_STRICT_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Enum]);
  }

  static new(given: Lasting<Json[]>): NoMixedEnums {
    return new NoMixedEnums();
  }

  start(given: File): Pinned<IdMap<SemanticSymbol, AllowedType | null>> | null {
    return IdMap.default(() => HashMap.default2<u32, AllowedType | null, typeof ManualsOfU32>(ManualsOfU32));
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoMixedEnums, Pinned<IdMap<SemanticSymbol, AllowedType | null>>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Enum) return;
    const node = kind.value;
    const first = node.members().first(EnumMember);
    if (first === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const desiredType = isOxlint
      ? tsgolintGetDesiredTypeForDefinition(node)
      : getDesiredTypeForDefinition(cx.base.file, node, first, cx.state);
    if (desiredType === AllowedType.Unknown) return;
    for (const member of node.members().each(EnumMember)) {
      const currentType = isOxlint ? tsgolintGetMemberType(member.tsNode()) : getMemberType(member);
      if (currentType === AllowedType.Unknown) return;
      if (currentType !== desiredType) {
        const initializer = member.init();
        if (initializer !== null) cx.report(initializer, MIXED).drop();
        else cx.report(member, MIXED).drop();
        return;
      }
    }
  }
}

const MIXED: Message = Message.new("mixed", "Mixing number and string enums can be confusing.");

export const enum AllowedType {
  Number,
  String,
  Unknown,
}

/** Returns whether the name is quoted, and one name of upstream's `getModuleName`. */
function namePart(module: Module): [boolean, Bytes] {
  const name = module.getName();
  switch (name.kind) {
    case ModuleNameKind.Ident: {
      const name2 = name.value;
      return [false, name2.bytes()];
    }
    case ModuleNameKind.String: {
      const name2 = name.value;
      return [true, name2.bytes()];
    }
    case ModuleNameKind.Global:
      return [false, letters("global")];
  }
}

/** `getModuleName(a.id) === getModuleName(b.id)` */
function haveSameModuleName(a: Module, b: Module): boolean {
  // Upstream takes the first name as written, escapes included.
  const part = namePart(a);
  const namePart2 = namePart(b);
  const holds =
    !(part[0] === namePart2[0] && isSame(part[1], namePart2[1])) ||
    (!namePart(a)[0] && !isSame(slice(a.stmt().file, a.nameSpan()), slice(b.stmt().file, b.nameSpan())));
  if (holds) return false;
  const a2 = a.nested();
  const b2 = b.nested();
  let left = a2;
  let right = b2;
  for (;;) {
    if (left === null && right === null) return true;
    if (left !== null && right !== null) {
      const part = namePart(left);
      const rightNamePart = namePart(right);
      if (part[0] === rightNamePart[0] && isSame(part[1], rightNamePart[1])) {
        left = left.nested();
        right = right.nested();
        continue;
      }
    }
    return false;
  }
}

/** `getEnclosingScopes(node).some(visit)`, for the statement of an enum or a namespace. */
function anyEnclosingScope(declaration: Stmt, visit: (a: Scope) => boolean): boolean {
  const enclosing = nodeScope({ kind: NodeKind.Stmt, value: declaration }).parent();
  if (enclosing === null) return false;
  // The `B` of `namespace A.B { }` is a member of `A`.
  const it = declaration.asModule();
  const isAfterDot = it !== null && !it.outermost().eq(it);
  if (!declaration.isExported() && !isAfterDot) return visit(enclosing);
  // `getMergedScopes`
  const node = enclosing.node();
  if (node.kind !== NodeKind.Stmt) return visit(enclosing);
  const block = node.value;
  const kind = block.kind();
  if (kind.kind !== StmtKindTag.Module) return visit(enclosing);
  const module = kind.value;
  return anyEnclosingScope(block, outer => {
    const { file, id } = outer;
    const scopes = scopeTree(file).scopes;
    const next = (id + 1) >>> 0;
    const last = outer.data().last;
    let next2: u32 = next as u32;
    const next3 = (): Scope | null => {
      while (next2 <= last) {
        const child = next2;
        if (child >= scopes.length) return null;
        const data = scopes.room[child];
        next2 = (data.last + 1) >>> 0;
        if (data.parent === id) return Scope.new(file, child);
      }
      return null;
    };
    let found: boolean = false;
    for (let child = next3(); child !== null; child = next3()) {
      const node = child.node();
      if (node.kind === NodeKind.Stmt) {
        const kind = node.value.kind();
        if (kind.kind === StmtKindTag.Module && haveSameModuleName(module, kind.value) && visit(child)) {
          found = true;
          break;
        }
      }
    }
    return found;
  });
}

function getAllowedType(ty: Type): AllowedType {
  if (ty.isUnresolved()) return AllowedType.Unknown;
  if (isTypeFlagSet(ty, TYPE_FLAGS_STRING_LIKE)) return AllowedType.String;
  return AllowedType.Number;
}

function getTypeFromImported(file: File, imported: Declaration): AllowedType | null {
  let ty: Type;
  switch (imported.kind) {
    case DeclarationTag.ImportSpec:
      ty = imported.value.typeAtLocation();
      break;
    case DeclarationTag.ImportEquals:
      ty = imported.value.typeAtLocation();
      break;
    case DeclarationTag.ImportDefault: {
      const node = imported.value.default();
      if (node === null) return null;
      ty = typesGetTypeAtLocation(file, node);
      break;
    }
    case DeclarationTag.ImportNamespace: {
      const node = imported.value.namespace();
      if (node === null) return null;
      ty = typesGetTypeAtLocation(file, node);
      break;
    }
    default:
      return null;
  }
  const tySymbol = ty.getSymbol();
  if (tySymbol === null) return null;
  const valueDeclaration = tySymbol.valueDeclaration();
  if (valueDeclaration === null) return null;
  if (valueDeclaration.kind() !== SemaNodeKind.EnumDeclaration) return null;
  const children = query(valueDeclaration.file, q => q.nodeChildren(valueDeclaration.raw));
  let first: TsNode | null = null;
  for (const item of children) {
    const item2 = TsNode.new(valueDeclaration.file, valueDeclaration.raw.file, item);
    if (item2.kind() === SemaNodeKind.EnumMember) {
      first = item2;
      break;
    }
  }
  if (first === null) return null;
  return getAllowedType(first.getTypeAtLocation());
}

function getMemberType(member: EnumMember): AllowedType {
  const initializer = member.init();
  if (initializer === null) return AllowedType.Number;
  switch (initializer.kind().kind) {
    case ExprKindTag.Number:
      return AllowedType.Number;
    case ExprKindTag.String:
    case ExprKindTag.Template:
      return AllowedType.String;
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return AllowedType.Unknown;
    default:
      return getAllowedType(initializer.ty());
  }
}

function getDesiredTypeForDefinition(
  file: File,
  node: Enum,
  first: EnumMember,
  known: Pinned<IdMap<SemanticSymbol, AllowedType | null>>,
): AllowedType {
  const statement = node.stmt();
  const name = node.getName().name;
  // Merged ambiently via module augmentation.
  const iterator = pinned(nodeScope({ kind: NodeKind.Stmt, value: statement }).chain());
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    const variable = iteratorScope.getName(name);
    if (variable === null) continue;
    const find = (): AllowedType | null => {
      const variableFile = variable.file;
      const variable2 = variable.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(variableFile).declarationsOf(variable2) : [];
      let found: AllowedType | null = null;
      for (const item of all) {
        const typeFromImported = getTypeFromImported(file, newDeclaration(variableFile, item));
        if (typeFromImported !== null) {
          found = typeFromImported;
          break;
        }
      }
      return found;
    };
    const to = known.ids.getOrInsertWith_2<AllowedType>(variable.index, find);
    const fromImported = aimed<AllowedType | null>(to);
    if (fromImported !== null) return fromImported;
  }
  // Several declarations in the file, possibly spread across a namespace's declarations.
  const start = statement.span().start;
  let previousSibling: EnumMember | null = null as EnumMember | null;
  anyEnclosingScope(statement, enclosing => {
    const variable = enclosing.getName(name);
    if (variable === null) return false;
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    let found: EnumMember | null = null;
    for (const item of all) {
      const definition = newDeclaration(file, item);
      const enumMember =
        definition.kind === DeclarationTag.Enum && definition.value.stmt().span().start < start
          ? definition.value.members().first(EnumMember)
          : null;
      if (enumMember !== null) {
        found = enumMember;
        break;
      }
    }
    previousSibling = found;
    return previousSibling !== null;
  });
  return getMemberType(previousSibling ?? first);
}

/**
 * tsgolint's `getMemberType`: only a numeric or string literal is classified by its syntax, and a type that isn't
 * `StringLike` or `NumberLike` itself is unknown.
 */
function tsgolintGetMemberType(member: TsNode): AllowedType {
  const initializer = member.initializer();
  if (initializer === null) return AllowedType.Number;
  const kind = initializer.kind();
  if (kind === SemaNodeKind.NumericLiteral) return AllowedType.Number;
  if (kind === SemaNodeKind.StringLiteral) return AllowedType.String;
  const ty = initializer.getTypeAtLocation();
  if (isTypeFlagSet(ty, TYPE_FLAGS_STRING_LIKE)) return AllowedType.String;
  if (isTypeFlagSet(ty, TYPE_FLAGS_NUMBER_LIKE)) return AllowedType.Number;
  return AllowedType.Unknown;
}

/**
 * tsgolint's `getDesiredTypeForDefinition`: `symbol.Declarations[0].Members()[0]` of the name's symbol, which fails if
 * that isn't an enum with a member.
 */
function tsgolintGetDesiredTypeForDefinition(node: Enum): AllowedType {
  const nodeSymbol = nameOfTsSymbol3(node);
  let declaration: TsNode | null;
  if (nodeSymbol !== null) {
    const file = nodeSymbol.file;
    const declarations = query(file, q => q.declarations(nodeSymbol.id));
    const nodeSymbolFile = nodeSymbol.file;
    const declarations2 = query(nodeSymbolFile, q => q.declarations(nodeSymbol.id));
    declaration = 0 < declarations2.length ? TsNode.of(nodeSymbolFile, declarations2[0]) : null;
  } else {
    declaration = null;
  }
  const it = declaration !== null && declaration.kind() === SemaNodeKind.EnumDeclaration ? declaration : null;
  let first: TsNode | null;
  if (it !== null) {
    const children = query(it.file, q => q.nodeChildren(it.raw));
    let found: TsNode | null = null;
    for (const item of children) {
      const item2 = TsNode.new(it.file, it.raw.file, item);
      if (item2.kind() === SemaNodeKind.EnumMember) {
        found = item2;
        break;
      }
    }
    first = found;
  } else {
    first = null;
  }
  return first !== null ? tsgolintGetMemberType(first) : AllowedType.Unknown;
}
