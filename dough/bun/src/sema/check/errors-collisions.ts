"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { classSym } from "../../ahead.ts";
import "../../model/rustc-hash.ts";
import { EntryKind } from "../../model/std/collections/hash/map.ts";
import {
  KNOWN_Object,
  KNOWN_Promise,
  KNOWN_Reflect,
  KNOWN_WeakMap,
  KNOWN_WeakSet,
  KNOWN_any,
  KNOWN_bigint,
  KNOWN_boolean,
  KNOWN_never,
  KNOWN_number,
  KNOWN_object,
  KNOWN_string,
  KNOWN_symbol,
  KNOWN_undefined,
  KNOWN_unknown,
  KNOWN_void,
  type SemaAtom,
  exports,
  require,
} from "../atom.ts";
import { ModuleInstanceState } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { emitModuleFormatOfFile } from "./errors-modules.ts";
import { languageVersion } from "./errors-operators.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir } from "./index.ts";
import { baseTypes, classDeclarationExtendsNull } from "./shape.ts";
import { type Arg, ArgKind, error } from "./sink.ts";
import {
  type ExprId,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_TYPE_ONLY,
  FnBodyKind,
  FnKind,
  type MemberId,
  StmtKindTag,
  classIdIsNone,
  exprIdIsNone,
  fnIdIsSome,
  memberIdFrom,
} from "../hir.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  type Node,
  NodeDataKind,
  Part,
  exprIdToNode,
  kindIsClassElement,
  kindIsClassLike,
  memberIdToNode,
  nodeIsSome,
  nodeToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";
import { ModuleKind, ScriptTarget, moduleKindCmp, moduleKindName, scriptTargetCmp } from "../resolve.ts";
import type { TypeId } from "../types.ts";
import { listDeref } from "../util.ts";

/** `NodeCheckFlagsContainsClassWithPrivateIdentifiers` */
const CONTAINS_CLASS_WITH_PRIVATE_IDENTIFIERS: u8 = 1;

/** `NodeCheckFlagsContainsSuperPropertyInStaticInitializer` */
const CONTAINS_SUPER_PROPERTY_IN_STATIC_INITIALIZER: u8 = 2;

function isReservedTypeName(text: SemaAtom): boolean {
  "use inline";
  if (
    text === KNOWN_any ||
    text === KNOWN_unknown ||
    text === KNOWN_never ||
    text === KNOWN_number ||
    text === KNOWN_bigint ||
    text === KNOWN_boolean ||
    text === KNOWN_string ||
    text === KNOWN_symbol ||
    text === KNOWN_void ||
    text === KNOWN_object ||
    text === KNOWN_undefined
  )
    return true;
  return false;
}

/**
 * `checkCollisionsForDeclarationName` for a declaration, or for the identifier that names a variable, a parameter
 * or a binding element. `text` is `name.Text()`. Few names can collide, so the name is tested first.
 */
export function checkCollisionsForDeclarationName<U>(
  self: Checker,
  file: FileId,
  declaration: U,
  text: SemaAtom,
  toNode: (bindDecl: U, file: Pinned<FileInInArena>) => Node,
): void {
  if (
    text === require ||
    text === exports ||
    text === KNOWN_Object ||
    text === KNOWN_Promise ||
    text === KNOWN_WeakMap ||
    text === KNOWN_WeakSet ||
    text === KNOWN_Reflect ||
    isReservedTypeName(text)
  ) {
    checkCollisionsForDeclarationNamed(self, file, checkerHir(self, file).node<U>(declaration, toNode));
  }
}

function checkCollisionsForDeclarationNamed(self: Checker, file: FileId, declaration: Node): void {
  const hir = checkerHir(self, file);
  let node: u32;
  let name: u32;
  if (hir.data(declaration).kind === NodeDataKind.Pat) {
    node = hir.parent(declaration);
    name = declaration;
  } else {
    node = declaration;
    name = hir.withName(declaration);
  }
  checkCollisionWithRequireExportsInGeneratedCode(self, file, node, name);
  checkCollisionWithGlobalObjectInGeneratedCode(self, file, node, name);
  checkCollisionWithGlobalPromiseInGeneratedCode(self, file, node, name);
  // `recordPotentialCollisionWithWeakMapSetInGeneratedCode`, `recordPotentialCollisionWithReflectInGeneratedCode`
  if (scriptTargetCmp(languageVersion(self), ScriptTarget.ES2021) <= 0) {
    const all: Lasting<u32[]> = [KNOWN_WeakMap, KNOWN_WeakSet, KNOWN_Reflect];
    if (all.some(x => needCollisionCheckForIdentifier(self, file, node, name, x))) self.deferredDiagnostics.push(node);
  }
  if (kindIsClassLike(hir.withKind(node))) {
    checkTypeNameIsReserved<Node>(self, file, node, hir.withText(name), 2414, nodeToNode);
    if (!hir.isAmbient(node)) {
      checkClassNameCollisionWithObject(self, file, name);
      return;
    }
    return;
  }
  if (hir.withKind(node) === Kind.EnumDeclaration) checkTypeNameIsReserved<Node>(self, file, node, hir.withText(name), 2431, nodeToNode);
}

/** `errorSkippedOnNoEmit` */
function errorSkippedOnNoEmit(self: Checker, file: FileId, node: Node, code: u32, args: Lasting<Arg[]>): void {
  "use inline";
  error<Node>(self, file, node, code, args, nodeToNode).skippedOnNoEmit = true;
}

/**
 * True if the declaration `node` is at the top level of a file that's a module, and isn't a namespace that emits
 * nothing.
 */
function isEmittedAtTopLevelOfModule(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const data = hir.data(node);
  let isUninstantiated: boolean = false;
  if (data.kind === NodeDataKind.Stmt) {
    const s = data.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Module) {
      const m = kind.value;
      const list = checkerBound(self, file).moduleInstanceState;
      if ((list !== null ? list.all() : [])[m] !== ModuleInstanceState.Instantiated) isUninstantiated = true;
    }
  }
  return !isUninstantiated && hir.getDeclarationContainer(node) === NODE_FILE && self.files.module(file).isModule();
}

/** `checkCollisionWithRequireExportsInGeneratedCode` */
function checkCollisionWithRequireExportsInGeneratedCode(self: Checker, file: FileId, node: Node, name: Node): void {
  if (
    moduleKindCmp(emitModuleFormatOfFile(self, file), ModuleKind.Es2015) < 0 &&
    (needCollisionCheckForIdentifier(self, file, node, name, require) ||
      needCollisionCheckForIdentifier(self, file, node, name, exports)) &&
    isEmittedAtTopLevelOfModule(self, file, node)
  ) {
    const text: Arg = { kind: ArgKind.Atom, value: checkerHir(self, file).withText(name) };
    errorSkippedOnNoEmit(self, file, name, 2441, [text, text]);
  }
}

/** `checkCollisionWithGlobalObjectInGeneratedCode` */
function checkCollisionWithGlobalObjectInGeneratedCode(self: Checker, file: FileId, node: Node, name: Node): void {
  if (
    !kindIsClassLike(checkerHir(self, file).withKind(node)) &&
    needCollisionCheckForIdentifier(self, file, node, name, KNOWN_Object) &&
    isEmittedAtTopLevelOfModule(self, file, node) &&
    emitModuleFormatOfFile(self, file) === ModuleKind.CommonJs
  ) {
    const text: Arg = { kind: ArgKind.Atom, value: KNOWN_Object };
    errorSkippedOnNoEmit(self, file, name, 2441, [text, text]);
  }
}

/** `checkCollisionWithGlobalPromiseInGeneratedCode` */
function checkCollisionWithGlobalPromiseInGeneratedCode(self: Checker, file: FileId, node: Node, name: Node): void {
  // `NodeFlagsHasAsyncFunctions`
  if (
    scriptTargetCmp(languageVersion(self), ScriptTarget.ES2017) < 0 &&
    needCollisionCheckForIdentifier(self, file, node, name, KNOWN_Promise) &&
    isEmittedAtTopLevelOfModule(self, file, node)
  ) {
    const hir = checkerHir(self, file);
    const all = hir.fns;
    let found: boolean = false;
    for (const item of all) {
      if (
        (item.flags & FLAGS_ASYNC) !== 0 &&
        (item.flags & (FLAGS_GENERATOR | FLAGS_AMBIENT)) === 0 &&
        item.body.kind !== FnBodyKind.None
      ) {
        const kind = item.kind;
        if (kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method) {
          found = true;
          break;
        }
      }
    }
    if (found) {
      const text: Arg = { kind: ArgKind.Atom, value: KNOWN_Promise };
      errorSkippedOnNoEmit(self, file, name, 2529, [text, text]);
    }
  }
}

/** `needCollisionCheckForIdentifier` */
function needCollisionCheckForIdentifier(self: Checker, file: FileId, node: Node, identifier: Node, name: SemaAtom): boolean {
  const hir = checkerHir(self, file);
  if (hir.withText(identifier) !== name) return false;
  // `IsTypeOnlyImportOrExportDeclaration`
  const data = hir.data(node);
  let isTypeOnly: boolean;
  if (data.kind === NodeDataKind.Part && data.first === Part.ImportClause) {
    const row = data.second;
    const data2 = hir.data(row);
    done2: {
      if (data2.kind === NodeDataKind.Stmt) {
        const s = data2.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Import && hir.imports[kind.value].typeOnly) {
          isTypeOnly = true;
          break done2;
        }
      }
      isTypeOnly = false;
    }
  } else if (data.kind === NodeDataKind.ImportSpec) {
    const s = data.value;
    isTypeOnly = hir.importSpecs[s].typeOnly || hir.imports[hir.importSpecs[s].import_].typeOnly;
  } else {
    isTypeOnly = hir.withKind(node) === Kind.ImportEqualsDeclaration && (hir.flags(node) & FLAGS_TYPE_ONLY) !== 0;
  }
  const holds =
    kindIsClassElement(hir.withKind(node)) ||
    holdsFor(
      hir.withKind(node),
      withKind => withKind === Kind.PropertySignature || withKind === Kind.MethodSignature || withKind === Kind.PropertyAssignment,
    );
  if (holds || hir.isAmbient(node) || isTypeOnly) return false;
  // An overload.
  const root = hir.getRootDeclaration(node);
  const function_ = hir.functionOf(hir.parent(root));
  return hir.withKind(root) !== Kind.Parameter || (fnIdIsSome(function_) && hir.fns[function_].body.kind !== FnBodyKind.None);
}

/** `nodeLinks.flags |= flag` for the block scopes that enclose `node`. */
function markEnclosingBlockScopeContainers(self: Checker, file: FileId, node: Node, flag: u8): void {
  const hir = checkerHir(self, file);
  let scope: Node = hir.getEnclosingBlockScopeContainer(node);
  while (nodeIsSome(scope)) {
    const entry = self.nodeCheckFlags.entry(scope);
    let x: Aim<u8>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, 0);
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    }
    aim<u8>(x, aimed<u8>(x) | flag);
    scope = hir.getEnclosingBlockScopeContainer(scope);
  }
}

/** `setNodeLinksForPrivateIdentifierScope` for a class member whose name is a private identifier. */
export function setNodeLinksForPrivateIdentifierScope(self: Checker, file: FileId, m: MemberId): void {
  if (scriptTargetCmp(languageVersion(self), ScriptTarget.ESNext) < 0 || !moduleOptions(self, file).useDefineForClassFields) {
    const node = checkerHir(self, file).node<MemberId>(m, memberIdToNode);
    const flag = CONTAINS_CLASS_WITH_PRIVATE_IDENTIFIERS;
    markEnclosingBlockScopeContainers(self, file, node, flag);
  }
}

/** The part of `checkSuperExpression` that marks the scopes enclosing `super.x` in a static initializer. */
export function markSuperPropertyInStaticInitializer(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const node = hir.node<ExprId>(e, exprIdToNode);
  const parent = hir.parent(node);
  if (
    scriptTargetCmp(languageVersion(self), ScriptTarget.ES2021) > 0 ||
    (hir.withKind(parent) === Kind.CallExpression && hir.expression(parent) === node)
  )
    return;
  let container: Node = hir.getSuperContainer(node);
  while (hir.withKind(container) === Kind.ArrowFunction) container = hir.getSuperContainer(container);
  const class_ = hir.classOf(hir.parent(container));
  const withKind = hir.withKind(container);
  if (
    !(withKind === Kind.PropertyDeclaration || withKind === Kind.ClassStaticBlockDeclaration) ||
    !hir.isStatic(container) ||
    classIdIsNone(class_) ||
    exprIdIsNone(hir.classes[class_].extends_)
  )
    return;
  const sym = classSym(self, file, class_);
  if (classDeclarationExtendsNull(self, sym) || listDeref<TypeId>(baseTypes(self, sym)).length === 0) return;
  const flag = CONTAINS_SUPER_PROPERTY_IN_STATIC_INITIALIZER;
  markEnclosingBlockScopeContainers(self, file, parent, flag);
  // `IsExternalOrCommonJSModule`
  if (!self.files.module(file).isModule()) {
    const i = self.nodeCheckFlags.find(NODE_FILE);
    if (i !== null) self.nodeCheckFlags.rows.values.room[i] &= ~flag & 255;
  }
}

/** `produceDeferredDiagnostics`, for the callbacks in `deferredDiagnostics`. */
export function produceDeferredDiagnostics(self: Checker, file: FileId): void {
  for (const node of self.deferredDiagnostics.taken().all()) {
    if (checkerHir(self, file).withText(checkerHir(self, file).withName(node)) === KNOWN_Reflect) checkReflectCollision(self, file, node);
    else checkWeakMapSetCollision(self, file, node);
  }
  self.nodeCheckFlags.clear();
}

export function hasNodeCheckFlag(self: Checker, node: Node, flag: u8): boolean {
  const finish = self.nodeCheckFlags.lookUp(node);
  return finish !== undefined && (finish & flag) !== 0;
}

/** `checkWeakMapSetCollision` */
function checkWeakMapSetCollision(self: Checker, file: FileId, node: Node): void {
  const hir = checkerHir(self, file);
  const scope = hir.getEnclosingBlockScopeContainer(node);
  if (hasNodeCheckFlag(self, scope, CONTAINS_CLASS_WITH_PRIVATE_IDENTIFIERS)) {
    const text: Arg = { kind: ArgKind.Atom, value: hir.withText(hir.withName(node)) };
    errorSkippedOnNoEmit(self, file, node, 18027, [text]);
  }
}

/** `checkReflectCollision` */
function checkReflectCollision(checker: Checker, file: FileId, node: Node): void {
  const hir = checkerHir(checker, file);
  const flag = CONTAINS_SUPER_PROPERTY_IN_STATIC_INITIALIZER;
  const withKind = hir.withKind(node);
  let hasCollision: boolean;
  if (withKind === Kind.ClassExpression) {
    // A class expression's name can only collide within its members.
    const id = hir.classOf(node);
    const self = hir.classes[id].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    hasCollision = anyFrom(from, end, i => hasNodeCheckFlag(checker, hir.node<MemberId>(memberIdFrom(i), memberIdToNode), flag));
  } else if (withKind === Kind.FunctionExpression) {
    hasCollision = hasNodeCheckFlag(checker, node, flag);
  } else {
    hasCollision = hasNodeCheckFlag(checker, hir.getEnclosingBlockScopeContainer(node), flag);
  }
  if (hasCollision) {
    const text: Arg = { kind: ArgKind.Atom, value: KNOWN_Reflect };
    errorSkippedOnNoEmit(checker, file, node, 2818, [text, text]);
  }
}

/** `checkClassNameCollisionWithObject` */
function checkClassNameCollisionWithObject(self: Checker, file: FileId, name: Node): void {
  if (checkerHir(self, file).withText(name) === KNOWN_Object && moduleKindCmp(emitModuleFormatOfFile(self, file), ModuleKind.Es2015) < 0) {
    const module = moduleKindName(moduleOptions(self, file).module);
    error<Node>(self, file, name, 2725, [{ kind: ArgKind.Bytes, value: module }], nodeToNode);
  }
}

/** `checkTypeNameIsReserved` for the name of `declaration`. `text` is `name.Text()`. */
export function checkTypeNameIsReserved<U>(
  self: Checker,
  file: FileId,
  declaration: U,
  text: SemaAtom,
  code: u32,
  toNode: (aliasId: U, file: Pinned<FileInInArena>) => Node,
): void {
  if (isReservedTypeName(text)) {
    const hir = checkerHir(self, file);
    error<Node>(self, file, hir.withName(hir.node<U>(declaration, toNode)), code, [{ kind: ArgKind.Atom, value: text }], nodeToNode);
  }
}
