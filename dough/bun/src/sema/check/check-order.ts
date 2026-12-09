"use on demand";
"use among threads";
import { anyFrom } from "../../../rust/lists.ts";
import { pinned } from "../../../rust/vec.ts";
import { OfFileIdAndSemaNodeNode } from "../../common/manuals.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { DeclKind, FnOwnerKind, PatParentKind, getValueOfDecl, symbolIdIsSome } from "../bind/index.ts";
import { isContextSensitive as callIsContextSensitive, resolvedSignature } from "./call.ts";
import { contextualSignature } from "./context.ts";
import { sigDecl } from "./decl.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir, isStackLow } from "./index.ts";
import { isLateBound } from "./late-bound.ts";
import {
  EXPR_ID_NONE,
  type ExprId,
  FnBodyKind,
  type FnId,
  type MemberId,
  MemberKind,
  type ParamId,
  PropKeyKind,
  type StmtId,
  type TypeNodeId,
  type VarDeclId,
  exprIdIsSome,
  fnIdIsNone,
  memberIdFrom,
  paramIdFrom,
  stmtIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import {
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLikeDeclaration,
  kindIsTypeNode,
  memberIdToNode,
  paramIdToNode,
  stmtIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";

class CheckOrder implements Value {
  constructor(
    /** The file being checked. */
    readonly file: FileId,
    readonly followsOtherFiles: boolean,
    /** `links.deferredNodes` */
    readonly deferredNodes: Inline<Pinned<VecDeque<Node>>>,
    readonly isDeferred: Inline<Pinned<HashSet<[FileId, Node], typeof OfFileIdAndSemaNodeNode>>>,
    /** Functions whose returned expressions have been visited, and variables and properties whose initializers have. */
    readonly isResolved: Inline<Pinned<HashSet<[FileId, Node], typeof OfFileIdAndSemaNodeNode>>>,
    /** `c.currentNode`, as set by `checkSourceElement` and `checkDeferredNode`. */
    public currentNode: Node,
  ) {}

  isFollowed(this: Pinned<CheckOrder>, file: FileId): boolean {
    return file === this.file || this.followsOtherFiles;
  }
}

/**
 * Calls `visit` on each expression in the order in which `checkSourceFile` of `file` reaches them, until `visit`
 * returns true. `visit` also receives the expression's file and `c.currentNode`. With `followsOtherFiles`,
 * requests are also followed into other files, from where they can lead back into `file`. Nodes deferred in
 * another file are skipped, because that file's own check handles them.
 */
export function followCheck(
  self: Checker,
  file: FileId,
  followsOtherFiles: boolean,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): void {
  const hir = checkerHir(self, file);
  const order = pinned(
    new CheckOrder(
      file,
      followsOtherFiles,
      /* deferredNodes */ VecDeque.default(),
      /* isDeferred */ HashSet.default2(OfFileIdAndSemaNodeNode),
      /* isResolved */ HashSet.default2(OfFileIdAndSemaNodeNode),
      /* currentNode */ NODE_NONE,
    ),
  );
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let ends = anyFrom(from, to, i => {
    const s = stmtIdFrom(all[i]);
    return followNode(self, file, hir.node<StmtId>(s, stmtIdToNode), order, visit);
  });
  // `checkDeferredNodes`
  while (!ends) {
    const node = order.deferredNodes.popFront();
    if (node === null) break;
    order.currentNode = node as u32;
    // `checkFunctionExpressionOrObjectLiteralMethodDeferred`, `checkAccessorDeclaration`
    ends =
      (kindIsFunctionLikeDeclaration(hir.withKind(node)) && followReturned(self, file, hir.functionOf(node), order, visit)) ||
      followChildren(self, file, node, order, visit);
  }
}

function followChildren(
  self: Checker,
  file: FileId,
  node: Node,
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  return checkerHir(self, file).forEachChild(node, child => followNode(self, file, child, order, visit));
}

function followParameters(
  checker: Checker,
  file: FileId,
  func: FnId,
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  const hir = checkerHir(checker, file);
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  return anyFrom(from, end, i => {
    const p = paramIdFrom(i);
    return followNode(checker, file, hir.node<ParamId>(p, paramIdToNode), order, visit);
  });
}

/** `getReturnTypeFromBody` */
function followReturned(
  self: Checker,
  file: FileId,
  func: FnId,
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (
    fnIdIsNone(func) ||
    typeNodeIdIsSome(hir.fns[func].ret) ||
    !order.isFollowed(file) ||
    !order.isResolved.insert([file, hir.node<FnId>(func, fnIdToNode)])
  )
    return false;
  const body = hir.fns[func].body;
  switch (body.kind) {
    case FnBodyKind.None:
      return false;
    case FnBodyKind.Expr: {
      const e = body.value;
      return followNode(self, file, hir.node<ExprId>(e, exprIdToNode), order, visit);
    }
    case FnBodyKind.Block: {
      const range = bound.fns[func].returns.range();
      const all = bound.ids;
      const [from, to] = range;
      return anyFrom(from, to, i => {
        const s = stmtIdFrom(all[i]);
        return followChildren(self, file, hir.node<StmtId>(s, stmtIdToNode), order, visit);
      });
    }
  }
}

/** `checkDeclarationInitializer` */
function followInitializer(
  self: Checker,
  file: FileId,
  declaration: Node,
  given: [TypeNodeId, ExprId],
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  const [ty, initializer] = given;
  return (
    typeNodeIdIsNone(ty) &&
    exprIdIsSome(initializer) &&
    order.isFollowed(file) &&
    order.isResolved.insert([file, declaration]) &&
    followNode(self, file, checkerHir(self, file).node<ExprId>(initializer, exprIdToNode), order, visit)
  );
}

function followNode(
  self: Checker,
  file: FileId,
  node: Node,
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  if (isStackLow(self)) return false;
  const data = checkerHir(self, file).data(node);
  let isSourceElement: boolean;
  switch (data.kind) {
    case NodeDataKind.Stmt:
    case NodeDataKind.VarDecl:
    case NodeDataKind.Param:
    case NodeDataKind.PatProp:
    case NodeDataKind.PatElem:
    case NodeDataKind.Member:
      isSourceElement = true;
      break;
    default:
      isSourceElement = false;
  }
  // `checkSourceElement`
  if (!isSourceElement || file !== order.file) return followNodeWorker(self, file, node, order, visit);
  const saveCurrentNode = order.currentNode;
  order.currentNode = node;
  const ends = followNodeWorker(self, file, node, order, visit);
  order.currentNode = saveCurrentNode;
  return ends;
}

function followNodeWorker(
  checker: Checker,
  file: FileId,
  node: Node,
  order: Pinned<CheckOrder>,
  visit: (a: Checker, b: FileId, c: ExprId, d: Node) => boolean,
): boolean {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const kind = hir.withKind(node);
  if (kindIsTypeNode(kind)) return false;
  const data = hir.data(node);
  const expression = data.kind === NodeDataKind.Expr ? data.value : EXPR_ID_NONE;
  if (exprIdIsSome(expression) && visit(checker, file, expression, order.currentNode)) return true;
  matched: {
    arm2: {
      switch (kind) {
        case Kind.JsxElement:
        case Kind.JsxSelfClosingElement:
        case Kind.VoidExpression: {
          // `checkNodeDeferred`. Returns true the first time the node is deferred.
          const isFirst = order.isDeferred.insert([file, node]);
          if (isFirst && file === order.file) order.deferredNodes.all.push(node);
          return false;
        }
        case Kind.GetAccessor:
          if (hir.withKind(hir.parent(node)) === Kind.ObjectLiteralExpression) break;
          break arm2;
        case Kind.SetAccessor:
          if (hir.withKind(hir.parent(node)) === Kind.ObjectLiteralExpression) break;
          break matched;
        case Kind.FunctionExpression:
        case Kind.ArrowFunction:
        case Kind.MethodDeclaration:
          if ((kind as Kind) !== Kind.MethodDeclaration || hir.withKind(hir.parent(node)) === Kind.ObjectLiteralExpression) {
            // `checkFunctionExpressionOrObjectLiteralMethod`
            const func = hir.functionOf(node);
            const boundOwner = bound.fns[func].owner;
            if (boundOwner.kind !== FnOwnerKind.Expr) return false;
            const owner = boundOwner.value;
            const isFirst = order.isDeferred.insert([file, node]);
            if (isFirst && file === order.file) order.deferredNodes.all.push(node);
            if (!isFirst) return false;
            // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` calls `assignContextualParameterTypes` or
            // `assignNonContextualParameterTypes`, then `getReturnTypeFromBody`, then `checkSignatureDeclaration`.
            const isContextSensitive = callIsContextSensitive(checker, file, owner);
            return (
              (isContextSensitive && followParameters(checker, file, func, order, visit)) ||
              (typeNodeIdIsNone(hir.fns[func].ret) &&
                contextualSignature(checker, file, func) !== null &&
                followReturned(checker, file, func, order, visit)) ||
              (!isContextSensitive && followParameters(checker, file, func, order, visit))
            );
          }
          break matched;
        case Kind.ClassDeclaration:
        case Kind.ClassExpression: {
          // `checkClassLikeDeclaration`. `checkIndexConstraints` requests the type of each property whose name
          // declares an index signature.
          const id = hir.classOf(node);
          const self = hir.classes[id].members;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const m = memberIdFrom(i);
            const member = hir.members[m];
            const holds = member.kind === MemberKind.Property && member.key.kind === PropKeyKind.Computed;
            if (
              holds &&
              !isLateBound(checker, file, m) &&
              followInitializer(checker, file, hir.node<MemberId>(m, memberIdToNode), [member.ty, member.init], order, visit)
            )
              return true;
          }
          if ((kind as Kind) === Kind.ClassExpression) {
            const isFirst = order.isDeferred.insert([file, node]);
            if (isFirst && file === order.file) order.deferredNodes.all.push(node);
            return false;
          }
          break matched;
        }
        case Kind.VariableDeclaration:
          order.isResolved.insert([file, node]);
          break matched;
        case Kind.ReturnStatement:
          break arm2;
        case Kind.Identifier:
          if (exprIdIsSome(expression) && symbolIdIsSome(bound.symbolOfExpr(expression))) {
            // `getTypeOfSymbol`
            const files = checker.files;
            const symbol = files.sym(file, bound.symbolOfExpr(expression));
            const target = order.followsOtherFiles && files.isNonLocalAlias(symbol) ? files.resolveAlias(symbol) : symbol;
            const declaration = target !== null ? files.valueDeclaration(target) : null;
            if (!(declaration !== null && declaration[1].kind === DeclKind.Var)) return false;
            const of = declaration[0];
            const name = getValueOfDecl(declaration[1]);
            const x = checkerBound(checker, of).patParent[name];
            if (x.kind !== PatParentKind.Var) return false;
            const declaration2 = x.value;
            const node = checkerHir(checker, of).node<VarDeclId>(declaration2, varDeclIdToNode);
            const declaration3 = checkerHir(checker, of).varDecls[declaration2];
            const { ty: parts, init: parts2 } = declaration3;
            return followInitializer(checker, of, node, [parts, parts2], order, visit);
          }
          break matched;
        default:
          break matched;
      }
      const isFirst = order.isDeferred.insert([file, node]);
      if (isFirst && file === order.file) order.deferredNodes.all.push(node);
      return false;
    }
    // `checkAccessorDeclaration`, `checkReturnStatement`
    const function_ = (kind as Kind) === Kind.GetAccessor ? node : hir.getContainingFunction(node);
    if (followReturned(checker, file, hir.functionOf(function_), order, visit)) return true;
  }
  if (followChildren(checker, file, node, order, visit)) return true;
  // `checkCallExpression` calls `getReturnTypeOfSignature`.
  if ((kind as Kind) !== Kind.CallExpression) return false;
  const sig = resolvedSignature(checker, file, expression).sig;
  const fileId = sig !== null ? sigDecl(checker, sig) : null;
  return fileId !== null && followReturned(checker, fileId[0], fileId[1], order, visit);
}
