"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { AccessKeyKind, typeOfExpr, valueOfOtherDeclaration } from "../../ahead.ts";
import { u32Cmp } from "../../common/answers.ts";
import { ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, OfU32, type SemaAtom } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_REGULAR_ENUM,
  type SymbolId,
  symbolIdIsNone,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { isNameWithObjectAssignmentInitializer, isNeverChecked } from "./check-source-file.ts";
import { declarationNameAt } from "./errors-access.ts";
import type { AccessKey, Checker } from "./flow.ts";
import { checkerBound, checkerHir, data, exprsByKind } from "./index.ts";
import { declaredHere } from "./related.ts";
import {
  apparentType,
  baseTypes,
  propRef,
  typeOfMemberDeclaration,
  valueDeclaration,
  valueDeclarationOfProp,
  valueDeclarationOfProperty,
} from "./shape.ts";
import { ArgKind, errorAt } from "./sink.ts";
import { endOfNode, getErrorRangeForNode } from "./spans.ts";
import {
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_DEFINITE,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_STATIC,
  FileKind,
  type FnId,
  MemberKind,
  type PatId,
  type StmtId,
  StmtKindTag,
  type TextRange,
  classIdIsNone,
  endOfExpr,
  exprIdIsSome,
  fileInIsInJsdoc,
  fileInNamePos,
  memberIdFrom,
  stmtIdIsNone,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  declToNode,
  exprIdToNode,
  kindIsAccessExpression,
  kindIsClassLike,
  kindIsFunctionLike,
  nodeIsNone,
  nodeIsSome,
  rangeSetContain,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { OriginKind, type Prop, PropSourceKind, TypeDataKind, type TypeId } from "../types.ts";
import { listDeref, sharedSortUnstableByKey } from "../util.ts";

export function checkUseBeforeDeclaration(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hir.kind === FileKind.Declaration) return;
  const index = exprsByKind(self, file);
  const declaredBy = pinned(vecOf(self.words.filled(bound.symbols.len(), 0)));
  // Indexed by symbol: the end of its declaring statement, plus one. Every branch of the rule accepts a use after
  // that position, so most uses cost one comparison. 0 means not computed yet.
  for (const e of index.of(ExprTag.Ident)) {
    const local = bound.symbolOfExpr(e);
    if (symbolIdIsNone(local)) continue;
    if (declaredBy.room[local] === 0) {
      const next = endOfDeclaringStatement(self, file, local);
      declaredBy.room[local] = next;
    }
    if (declaredBy.room[local] === 0) {
      const statement = hir.findAncestor(blockScopedDeclaration(self, file, self.files.sym(file, local)), n => {
        if (hir.data(n).kind === NodeDataKind.Stmt) return true;
        return false;
      });
      const data = hir.data(statement);
      let x: u32;
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        x = (hir.stmts[s].loc.end + 1) >>> 0;
      } else if (data.kind === NodeDataKind.None) {
        // No declaration, so no use can precede it.
        x = 1;
      } else {
        x = 0xffffffff;
      }
      declaredBy.room[local] = x;
    }
    if (
      (hir.exprs[e].pos + 1) >>> 0 < declaredBy.room[local] &&
      !bound.isUnchecked(e) &&
      !isNameWithObjectAssignmentInitializer(self, file, e)
    ) {
      checkResolvedBlockScopedVariable(
        self,
        file,
        valueOfOtherDeclaration(self, file, e) ?? self.files.sym(file, local),
        hir.node<ExprId>(e, exprIdToNode),
      );
    }
  }
  // In a file without a class, only the contents of member initializers and static blocks are checked.
  let holds = hir.classes.length === 0;
  if (holds) {
    // `isInPropertyInitializerOrClassStaticBlock` can only be true inside one of these.
    holds = !hir.members.some(x => exprIdIsSome(x.init));
  }
  if (holds) return;
  const members = hir.members;
  const ranges = pinned(new Vec<TextRange>());
  for (const member of members) {
    const kind = member.kind;
    if (!(kind === MemberKind.Property || kind === MemberKind.StaticBlock)) continue;
    ranges.push(member.loc);
  }
  sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
  ranges.dedupAt((i, k) => {
    const overlaps = ranges.room[i].pos < ranges.room[k].end;
    ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
    return overlaps;
  });
  // Outside an initializer, only a class that this file declares is reported. It's a property of its namespace or
  // module under its own name or `default`. Under an alias (`export { C as D }`), the property has no value
  // declaration.
  const all: Lasting<u32[]> = [KNOWN_default];
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const classe of hir.classes) set.insert(classe.name);
  for (const value of all) set.insert(value);
  for (const e of index.of(ExprTag.Dot)) {
    const mayBeInInitializer = rangeSetContain(ranges, hir.exprs[e].pos);
    if (!mayBeInInitializer) {
      const kind = fileInCheckedKind(hir, e);
      let holds: boolean = false;
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        if (set.has(name)) holds = true;
      }
      if (!holds) continue;
    }
    if (!bound.isUnchecked(e) && !isNeverChecked(self, hir.exprs[e].pos))
      checkPropertyNotUsedBeforeDeclaration(self, file, e, mayBeInInitializer);
  }
}

/**
 * The end of the statement that declares `local`, plus one, read from the binder's tables. Only for a symbol with
 * a single declaration that's a variable, a class statement or an enum. Returns 0 if the tables don't determine
 * it.
 */
function endOfDeclaringStatement(self: Checker, file: FileId, local: SymbolId): u32 {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const symbol = bound.symbol(local);
  const isBlockScoped = SYM_FLAGS_BLOCK_SCOPED_VARIABLE | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM;
  if ((symbol.flags & isBlockScoped) === 0) return 1;
  if (symbol.decls.length !== 1) return 0;
  const declaration = symbol.decls[0];
  // Cases that `blockScopedDeclaration` handles specially.
  const specialFlags = SYM_FLAGS_MERGED | SYM_FLAGS_FUNCTION | SYM_FLAGS_FUNCTION_SCOPED_VARIABLE | SYM_FLAGS_ASSIGNMENT;
  if ((symbol.flags & specialFlags) !== 0) return 0;
  let stmtId: StmtId;
  switch (declaration.kind) {
    case DeclKind.Var: {
      let name: PatId = declaration.value;
      outer: for (;;) {
        const item = bound.patParent[name];
        switch (item.kind) {
          case PatParentKind.Prop:
            name = item.first;
            break;
          case PatParentKind.Elem:
            name = item.first;
            break;
          case PatParentKind.Var: {
            const d = item.value;
            stmtId = bound.varStmt[d];
            break outer;
          }
          case PatParentKind.Param:
          case PatParentKind.None:
            return 0;
        }
      }
      break;
    }
    case DeclKind.Class: {
      const c = declaration.value;
      const item = bound.classOwner[c];
      if (item.kind === ClassOwnerKind.Stmt) stmtId = item.value;
      else return 0;
      break;
    }
    case DeclKind.Enum: {
      const e = declaration.value;
      const list = hir.enums;
      stmtId = (list !== null ? list.all() : [])[e].stmt;
      break;
    }
    default:
      return 0;
  }
  let statement: StmtId = stmtId;
  if (stmtIdIsNone(statement)) return 0;
  // A `for` statement's head is inside that statement.
  const parentOfStmt = bound.parentOfStmt(statement);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const outerStatement = parentOfStmt.value;
    const kind = hir.stmts[outerStatement].kind;
    if (kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) statement = outerStatement;
  }
  return (hir.stmts[statement].loc.end + 1) >>> 0;
}

/**
 * The declaration `checkResolvedBlockScopedVariable` checks for `result`. Returns `NONE` if it doesn't check one,
 * or if the declaration isn't in `file`, in which case the order can't be determined.
 */
function blockScopedDeclaration(self: Checker, file: FileId, result: Sym): Node {
  const files = self.files;
  const flags = files.flags(result);
  const isFunction = SYM_FLAGS_FUNCTION | SYM_FLAGS_FUNCTION_SCOPED_VARIABLE | SYM_FLAGS_ASSIGNMENT;
  if (
    (flags & (SYM_FLAGS_BLOCK_SCOPED_VARIABLE | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM)) === 0 ||
    ((flags & SYM_FLAGS_CLASS) !== 0 && (flags & isFunction) !== 0)
  )
    return NODE_NONE;
  const declarations = files.declsOf(result);
  const all = listDeref<[FileId, Decl]>(declarations);
  let declaration: [u32, u32] | null = null;
  for (const item of all) {
    const of = item[0];
    const d = files.hir(of).node(item[1], declToNode);
    const hir = files.hir(of);
    if (hir.isBlockOrCatchScoped(d) || kindIsClassLike(hir.withKind(d)) || hir.withKind(d) === Kind.EnumDeclaration) {
      declaration = [of, d];
      break;
    }
  }
  if (declaration !== null) {
    const [of, declaration2] = declaration;
    if (of === file) return declaration2;
  }
  return NODE_NONE;
}

/** `checkResolvedBlockScopedVariable` */
export function checkResolvedBlockScopedVariable(self: Checker, file: FileId, result: Sym, errorLocation: Node): void {
  const hir = checkerHir(self, file);
  const flags = self.files.flags(result);
  const declaration = blockScopedDeclaration(self, file, result);
  if (nodeIsNone(declaration) || hir.isAmbient(declaration) || isBlockScopedNameDeclaredBeforeUse(self, file, declaration, errorLocation))
    return;
  let code: u32;
  if ((flags & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0) code = 2448;
  else if ((flags & SYM_FLAGS_CLASS) !== 0) code = 2449;
  else if ((flags & SYM_FLAGS_REGULAR_ENUM) !== 0 || moduleOptions(self, file).isolatedModules) code = 2450;
  else return;
  const at = getErrorRangeForNode(self, file, errorLocation);
  const name = hir.start(hir.withName(declaration));
  reportUseBeforeDeclaration(self, file, at, code, name, declaration);
}

/**
 * Reports the error `code` at `at`, with the source text at `name` as its argument, and the related information
 * `'{0}' is declared here.` at `declaration`.
 */
function reportUseBeforeDeclaration(self: Checker, file: FileId, at: [u32, u32], code: u32, name: u32, declaration: Node): void {
  const [from, to]: [u32, u32] = getErrorRangeForNode(self, file, declaration);
  const name2 = pinned(declarationNameAt(self, file, name));
  const related = pinned(declaredHere(self, [file, from, to], name2.clone()));
  errorAt(self, [file, at[0], at[1]], code, [{ kind: ArgKind.Bytes, value: name2.bytes() }]).addRelatedInfo(related);
}

/** `isBlockScopedNameDeclaredBeforeUse` for a declaration and a use in `file`. */
export function isBlockScopedNameDeclaredBeforeUse(self: Checker, file: FileId, declaration: Node, usage: Node): boolean {
  const hir = checkerHir(self, file);
  const emitsStandardClassFields = moduleOptions(self, file).reportsStandardClassFields;
  const hasLegacyDecorators = moduleOptions(self, file).experimentalDecorators;
  const container = hir.getEnclosingBlockScopeContainer(declaration);
  if (fileInIsInJsdoc(hir, hir.start(usage)) || hir.isInTypeQuery(usage) || hir.isInAmbientOrTypeNode(usage)) return true;
  const kind = hir.withKind(declaration);
  const isProperty = kind === Kind.PropertyDeclaration;
  if (
    hir.start(declaration) <= hir.start(usage) &&
    !(
      isProperty &&
      hir.isThisProperty(hir.parent(usage)) &&
      nodeIsNone(hir.initializer(declaration)) &&
      (hir.flags(declaration) & FLAGS_DEFINITE) === 0
    )
  ) {
    switch (kind) {
      case Kind.BindingElement: {
        const errorBindingElement = hir.findAncestorKind(usage, Kind.BindingElement);
        if (nodeIsSome(errorBindingElement))
          return errorBindingElement !== declaration || hir.start(declaration) < hir.start(errorBindingElement);
        const variable = hir.findAncestorKind(declaration, Kind.VariableDeclaration);
        return isBlockScopedNameDeclaredBeforeUse(self, file, variable, usage);
      }
      case Kind.VariableDeclaration:
        return !isImmediatelyUsedInInitializerOfBlockScopedVariable(hir, declaration, usage, container);
    }
    if (kindIsClassLike(kind)) {
      const semaNodeNode = hir.findAncestor(usage, n => {
        const parent = hir.withKind(hir.parent(n));
        if (n === declaration) return true;
        if (hir.withKind(n) === Kind.ComputedPropertyName) {
          const levels = 2 as u32;
          let sum: u32 = n;
          for (let item = 0; item < levels; item++) sum = hir.parent(sum);
          if (sum === declaration) return true;
        }
        if (!(!hasLegacyDecorators && hir.withKind(n) === Kind.Decorator)) return false;
        const levels = 1 as u32;
        let sum: u32 = n;
        for (let item = 0; item < levels; item++) sum = hir.parent(sum);
        if (sum === declaration) return true;
        if (
          parent === Kind.MethodDeclaration ||
          parent === Kind.GetAccessor ||
          parent === Kind.SetAccessor ||
          parent === Kind.PropertyDeclaration
        ) {
          const levels = 2 as u32;
          let sum: u32 = n;
          for (let item = 0; item < levels; item++) sum = hir.parent(sum);
          if (sum === declaration) return true;
        }
        if (parent !== Kind.Parameter) return false;
        const levels2 = 3 as u32;
        let sum2: u32 = n;
        for (let item = 0; item < levels2; item++) sum2 = hir.parent(sum2);
        return sum2 === declaration;
      });
      if (nodeIsNone(semaNodeNode) || semaNodeNode === declaration) return true;
      if (hir.withKind(semaNodeNode) !== Kind.Decorator) return false;
      const deferred = hir.findAncestor(
        usage,
        n => n === semaNodeNode || (kindIsFunctionLike(hir.withKind(n)) && nodeIsNone(hir.getImmediatelyInvokedFunctionExpression(n))),
      );
      return nodeIsSome(deferred) && deferred !== semaNodeNode;
    }
    switch (kind) {
      case Kind.PropertyDeclaration:
        return !isPropertyImmediatelyReferencedWithinDeclaration(self, file, declaration, usage, false);
    }
    if (hir.isParameterPropertyDeclaration(declaration))
      return !(
        emitsStandardClassFields &&
        hir.getContainingClass(declaration) === hir.getContainingClass(usage) &&
        isUsedInFunctionOrInstanceProperty(self, file, usage, declaration, container)
      );
    return true;
  }
  if (hir.withKind(hir.parent(usage)) === Kind.ExportSpecifier) return true;
  const n = hir.parent(usage);
  const data = hir.data(n);
  if (data.kind === NodeDataKind.Stmt && hir.stmts[data.value].kind.kind === StmtKindTag.ExportAssign) return true;
  const data2 = hir.data(usage);
  if (data2.kind === NodeDataKind.Stmt && hir.stmts[data2.value].kind.kind === StmtKindTag.ExportAssign) return true;
  if (!isUsedInFunctionOrInstanceProperty(self, file, usage, declaration, container)) return false;
  return !(
    emitsStandardClassFields &&
    nodeIsSome(hir.getContainingClass(declaration)) &&
    (isProperty || hir.isParameterPropertyDeclaration(declaration)) &&
    isPropertyImmediatelyReferencedWithinDeclaration(self, file, declaration, usage, true)
  );
}

/** `isUsedInFunctionOrInstanceProperty` */
function isUsedInFunctionOrInstanceProperty(self: Checker, file: FileId, usage: Node, declaration: Node, container: Node): boolean {
  const hir = checkerHir(self, file);
  const isProperty = hir.withKind(declaration) === Kind.PropertyDeclaration;
  const semaNodeNode = hir.findAncestorOrQuit(usage, current => {
    if (current === container) return { kind: ControlFlowKind.Break, value: false };
    if (kindIsFunctionLike(hir.withKind(current))) {
      const isFound = nodeIsNone(hir.getImmediatelyInvokedFunctionExpression(current));
      return isFound ? { kind: ControlFlowKind.Break, value: true } : { kind: ControlFlowKind.Continue, value: true };
    }
    if (hir.withKind(current) === Kind.ClassStaticBlockDeclaration) {
      const isFound = hir.start(declaration) < hir.start(usage);
      return isFound ? { kind: ControlFlowKind.Break, value: true } : { kind: ControlFlowKind.Continue, value: true };
    }
    const parent = hir.parent(current);
    if (hir.withKind(parent) === Kind.PropertyDeclaration && hir.initializer(parent) === current) {
      if (!hir.isStatic(parent)) {
        if (!(isProperty && !hir.isStatic(declaration)) || hir.getContainingClass(usage) !== hir.getContainingClass(declaration)) {
          return { kind: ControlFlowKind.Break, value: true };
        }
      } else {
        const holds =
          hir.withKind(declaration) === Kind.MethodDeclaration ||
          holdsFor(
            isProperty &&
              hir.getContainingClass(usage) === hir.getContainingClass(declaration) &&
              holdsFor(
                hir.withKind(hir.withName(declaration)),
                withKind => withKind === Kind.Identifier || withKind === Kind.PrivateIdentifier,
              ),
            it => it && isPropertyInitializedInStaticBlocks(self, file, declaration, hir.start(current)),
          );
        if (holds) return { kind: ControlFlowKind.Break, value: true };
      }
    }
    if (hir.withKind(parent) === Kind.Decorator && hir.expression(parent) === current) {
      const decorated = hir.parent(parent);
      const withKind = hir.withKind(decorated);
      let class_: Node;
      if (withKind === Kind.Parameter) class_ = hir.parent(hir.parent(decorated));
      else if (withKind === Kind.MethodDeclaration) class_ = hir.parent(decorated);
      else return { kind: ControlFlowKind.Continue, value: true };
      return { kind: ControlFlowKind.Break, value: isUsedInFunctionOrInstanceProperty(self, file, class_, declaration, container) };
    }
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return nodeIsSome(semaNodeNode);
}

/**
 * `isPropertyInitializedInStaticBlocks` for the property `declaration` and the static blocks of its class that
 * start no later than `end`.
 */
function isPropertyInitializedInStaticBlocks(checker: Checker, file: FileId, declaration: Node, end: u32): boolean {
  const hir = checkerHir(checker, file);
  const data = hir.data(declaration);
  if (data.kind !== NodeDataKind.Member) return false;
  const member = data.value;
  const name = hir.withText(hir.withName(declaration));
  const class_ = hir.classOf(hir.parent(declaration));
  const self = hir.classes[class_].members;
  const from = self.start;
  const end2 = (self.start + self.len) >>> 0;
  let ty: TypeId | null = null;
  for (let i = from; i < end2; i++) {
    const block = memberIdFrom(i);
    if (!(hir.members[block].kind === MemberKind.StaticBlock && hir.members[block].start <= end)) continue;
    if (ty === null) ty = typeOfMemberDeclaration(checker, file, member);
    const key: AccessKey = { kind: AccessKeyKind.Name, value: name };
    if (checker.isAssignedInConstructor(file, hir.members[block].func, key, ty)) return true;
  }
  return false;
}

/** `isPropertyImmediatelyReferencedWithinDeclaration` */
function isPropertyImmediatelyReferencedWithinDeclaration(
  self: Checker,
  file: FileId,
  declaration: Node,
  usage: Node,
  stopAtAnyPropertyDeclaration: boolean,
): boolean {
  const hir = checkerHir(self, file);
  if (endOfNode(self, file, usage) > endOfNode(self, file, declaration)) return false;
  let node: Node = usage;
  while (nodeIsSome(node) && node !== declaration) {
    switch (hir.withKind(node)) {
      case Kind.ArrowFunction:
        return false;
      case Kind.PropertyDeclaration: {
        const class_ = hir.parent(declaration);
        return (
          stopAtAnyPropertyDeclaration &&
          ((hir.withKind(declaration) === Kind.PropertyDeclaration && hir.parent(node) === class_) ||
            (hir.isParameterPropertyDeclaration(declaration) && hir.parent(node) === hir.parent(class_)))
        );
      }
      case Kind.Block: {
        const withKind = hir.withKind(hir.parent(node));
        if (withKind === Kind.MethodDeclaration || withKind === Kind.GetAccessor || withKind === Kind.SetAccessor) return false;
        break;
      }
    }
    node = hir.parent(node);
  }
  return true;
}

/** `prop.ValueDeclaration` */
function valueDeclarationOf(self: Checker, prop: Pinned<Prop>): [FileId, Node] | null {
  const declarationOfProp = valueDeclarationOfProp(self, prop);
  if (declarationOfProp === null) return null;
  let file: FileId = declarationOfProp[0];
  let decl: Decl = declarationOfProp[1];
  // `mergeSymbol`, `SetValueDeclaration`: a late bound declaration replaces an assignment, and nothing else.
  if (decl.kind === DeclKind.ThisProperty || decl.kind === DeclKind.Expando) {
    const declaration = valueDeclaration(prop);
    if (declaration !== null && declaration.kind === PropSourceKind.Symbol) {
      const sym = declaration.value;
      const declarationOfProperty = valueDeclarationOfProperty(self, sym);
      if (declarationOfProperty === null) return null;
      const [lhs, declarationOfPropertyLhs] = declarationOfProperty;
      file = lhs;
      decl = declarationOfPropertyLhs;
    }
  }
  return [file, checkerHir(self, file).node(decl, declToNode)];
}

/** `checkPropertyNotUsedBeforeDeclaration` for the property access `e`. */
function checkPropertyNotUsedBeforeDeclaration(self: Checker, file: FileId, e: ExprId, mayBeInInitializer: boolean): void {
  const hir = checkerHir(self, file);
  const exprKind = fileInCheckedKind(hir, e);
  if (exprKind.kind !== ExprKindTag.Dot) return;
  const { obj, name } = exprKind;
  const node = hir.node<ExprId>(e, exprIdToNode);
  const right = hir.withName(hir.node<ExprId>(e, exprIdToNode));
  const isInInitializer =
    mayBeInInitializer &&
    hir.isInPropertyInitializerOrClassStaticBlock(node, false) &&
    !kindIsAccessExpression(hir.withKind(hir.expression(node)));
  // Elsewhere only a class declaration exported by a namespace is considered.
  if (!isInInitializer && hir.classes.length === 0) return;
  const object = typeOfExpr(self, file, obj);
  if (!isInInitializer) {
    const objectData = data(self, object);
    if (!(
      objectData.it.kind === TypeDataKind.Anon &&
      (objectData.it.origin.kind === OriginKind.Module ||
        objectData.it.origin.kind === OriginKind.Namespace ||
        objectData.it.origin.kind === OriginKind.ClassStatic ||
        objectData.it.origin.kind === OriginKind.Function ||
        objectData.it.origin.kind === OriginKind.EnumObject)
    ))
      return;
  }
  const object2 = apparentType(self, object);
  const ref = propRef(self, object2, name);
  if (ref === null) return;
  const prop = ref[0];
  const valueDeclaration = valueDeclarationOf(self, prop);
  if (valueDeclaration === null) return;
  const [declaredIn, declaration] = valueDeclaration;
  // A declaration in another file counts as declared.
  if (declaredIn !== file || isBlockScopedNameDeclaredBeforeUse(self, file, declaration, right)) return;
  const kind = hir.withKind(declaration);
  const flags = hir.flags(declaration);
  // `isOptionalPropertyDeclaration`
  const isOptional = kind === Kind.PropertyDeclaration && (flags & FLAGS_OPTIONAL) !== 0 && (flags & FLAGS_ACCESSOR) === 0;
  let code: u32;
  if (
    isInInitializer &&
    !isOptional &&
    !(kind === Kind.MethodDeclaration && (flags & FLAGS_STATIC) !== 0) &&
    (moduleOptions(self, file).reportsDefineForClassFields || !isPropertyDeclaredInAncestorClass(self, file, declaration, name))
  ) {
    code = 2729;
  } else if (kind === Kind.ClassDeclaration && !hir.isAmbient(declaration)) {
    code = 2449;
  } else {
    return;
  }
  reportUseBeforeDeclaration(self, file, [fileInNamePos(hir, e), 0], code, fileInNamePos(hir, e), declaration);
}

/** `isPropertyDeclaredInAncestorClass` for the property `name` that `declaration` declares. */
function isPropertyDeclaredInAncestorClass(self: Checker, file: FileId, declaration: Node, name: SemaAtom): boolean {
  const hir = checkerHir(self, file);
  const class_ = hir.classOf(hir.getContainingClass(declaration));
  if (classIdIsNone(class_)) return false;
  const sym = self.files.sym(file, checkerBound(self, file).classSymbol[class_]);
  const all = listDeref<TypeId>(baseTypes(self, sym));
  if (all.length === 0) return false;
  const base = all[0];
  const base2 = apparentType(self, base);
  const ref = propRef(self, base2, name);
  if (ref !== null) {
    const property = ref[0];
    if (valueDeclaration(property) !== null) return true;
  }
  return false;
}

/** `GetImmediatelyInvokedFunctionExpression(f) != nil` */
export function isImmediatelyInvoked(self: Checker, file: FileId, f: FnId): boolean {
  return checkerBound(self, file).getImmediatelyInvokedFunctionExpression(checkerHir(self, file), f) !== null;
}

/** `isImmediatelyUsedInInitializerOfBlockScopedVariable` */
function isImmediatelyUsedInInitializerOfBlockScopedVariable(
  hir: Pinned<FileInInArena>,
  declaration: Node,
  usage: Node,
  container: Node,
): boolean {
  const grandparent = hir.parent(hir.parent(declaration));
  const kind = hir.withKind(grandparent);
  if (
    (kind === Kind.VariableStatement || kind === Kind.ForStatement || kind === Kind.ForOfStatement) &&
    isSameScopeDescendentOf(hir, usage, declaration, container)
  )
    return true;
  return (
    (kind === Kind.ForInStatement || kind === Kind.ForOfStatement) &&
    isSameScopeDescendentOf(hir, usage, hir.expression(grandparent), container)
  );
}

/** `isSameScopeDescendentOf` */
function isSameScopeDescendentOf(hir: Pinned<FileInInArena>, initial: Node, parent: Node, stopAt: Node): boolean {
  if (nodeIsNone(parent)) return false;
  // FOR SPEED: a descendant starts before its ancestor ends. The uses in the body of `for (let i = 0; ..)` don't.
  const data = hir.data(parent);
  const end =
    data.kind === NodeDataKind.VarDecl
      ? hir.varDecls[data.value].loc.end
      : data.kind === NodeDataKind.Expr
        ? endOfExpr(hir, data.value)
        : 0xffffffff;
  if (hir.start(initial) >= end) return false;
  const semaNodeNode = hir.findAncestorOrQuit(initial, n => {
    if (n === parent) return { kind: ControlFlowKind.Break, value: true };
    if (
      n === stopAt ||
      (kindIsFunctionLike(hir.withKind(n)) &&
        (nodeIsNone(hir.getImmediatelyInvokedFunctionExpression(n)) || (hir.flags(n) & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0))
    ) {
      return { kind: ControlFlowKind.Break, value: false };
    }
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return nodeIsSome(semaNodeNode);
}
