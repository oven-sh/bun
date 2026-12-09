"use on demand";
"use among threads";
import { letters } from "dough";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { type ControlFlow, ControlFlowKind } from "../../../../model/core/ops/control-flow.ts";
import { async_, constructor } from "../../../atom.ts";
import { type Decl, DeclKind } from "../../../bind/index.ts";
import { isCompiledAsCommonjs } from "../compiled-file.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf, diagnosticClassOfCode } from "../diagnostic-class.ts";
import { earlyErrorClass, strictModeErrorClass } from "./syntax-class.ts";
import { startOf } from "../../errors.ts";
import { isInAmbientContext } from "../../errors-overloads.ts";
import type { Checker } from "../../flow.ts";
import { checkerHir } from "../../index.ts";
import { isWordAt } from "../../spans.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_STATIC,
  FnBodyKind,
  type MemberId,
  MemberKind,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  VarKind,
  classIdSome,
  equalsPropKey,
  exprIdIsNone,
  fnIdIsSome,
  hasBody,
  isParenthesized,
  stmtIdSome,
  varDeclIdFrom,
} from "../../../hir.ts";
import { type FileInInArena, Kind, type Node, exprIdToNode, memberIdToNode, nodeIsSome, stmtIdToNode } from "../../../node.ts";
import type { FileId } from "../../../program.ts";

export function hasLiteralPropertyName(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  const withKind = hir.withKind(hir.withName(hir.node<MemberId>(member, memberIdToNode)));
  if (withKind === Kind.Identifier || withKind === Kind.StringLiteral) return true;
  return false;
}

export function isInstanceConstructorName(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  "use inline";
  return (
    equalsPropKey(hir.members[member].key, { kind: PropKeyKind.Name, value: constructor }) &&
    (hir.members[member].flags & FLAGS_STATIC) === 0 &&
    hasLiteralPropertyName(hir, member)
  );
}

export function specialConstructorErrorClass(self: Checker, file: FileId, member: MemberId): DiagnosticClass {
  const hir = checkerHir(self, file);
  if (isInstanceConstructorName(hir, member)) return earlyErrorClass(self, file, hir.withName(hir.node<MemberId>(member, memberIdToNode)));
  return DiagnosticClass.Semantic;
}

export function superEarlyErrorCode(hir: Pinned<FileInInArena>, sup: Node): u32 | null {
  const isCall = hir.withKind(hir.parent(sup)) === Kind.CallExpression && hir.expression(hir.parent(sup)) === sup;
  let container: Node = hir.getSuperContainer(sup);
  while (hir.withKind(container) === Kind.ArrowFunction) container = hir.getSuperContainer(container);
  const class_ = classIdSome(hir.classOf(hir.parent(container)));
  const isInObjectLiteral = hir.withKind(hir.parent(container)) === Kind.ObjectLiteralExpression;
  let isLegal: boolean;
  if (isCall) {
    isLegal = hir.withKind(container) === Kind.Constructor && !hir.isStatic(container);
  } else {
    let holds: boolean = class_ !== null || isInObjectLiteral;
    if (holds) {
      switch (hir.withKind(container)) {
        case Kind.MethodDeclaration:
        case Kind.GetAccessor:
        case Kind.SetAccessor:
        case Kind.PropertyDeclaration:
        case Kind.ClassStaticBlockDeclaration:
        case Kind.Constructor:
          holds = true;
          break;
        default:
          holds = false;
      }
    }
    isLegal = holds;
  }
  const isInEnum = (node: Node): ControlFlow<boolean, true> => {
    const x = node === container;
    if (x) return { kind: ControlFlowKind.Break, value: false };
    if (!x && hir.withKind(node) === Kind.EnumDeclaration) return { kind: ControlFlowKind.Break, value: true };
    return { kind: ControlFlowKind.Continue, value: true };
  };
  if (isLegal && nodeIsSome(hir.findAncestorOrQuit(sup, isInEnum))) return 2338;
  if (isLegal) {
    const hasNoHeritage = class_ !== null && exprIdIsNone(hir.classes[class_].extends_);
    return isCall && hasNoHeritage ? 2335 : null;
  }
  const computedName = hir.findAncestorOrQuit(sup, node => {
    if (node === container) return { kind: ControlFlowKind.Break, value: false };
    if (hir.withKind(node) === Kind.ComputedPropertyName) return { kind: ControlFlowKind.Break, value: true };
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return nodeIsSome(computedName) ? 2466 : isCall ? 2337 : class_ === null && !isInObjectLiteral ? 2660 : 2338;
}

export function superErrorClass(hir: Pinned<FileInInArena>, sup: Node): DiagnosticClass {
  "use inline";
  return diagnosticClassEarlyErrorIf(superEarlyErrorCode(hir, sup) !== null, DiagnosticClass.Semantic);
}

export function isNewTargetOutsideFunction(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  let container: Node = hir.getThisContainer(hir.node<ExprId>(e, exprIdToNode), false, false);
  for (;;) {
    const withKind = hir.withKind(container);
    if (!(withKind === Kind.ModuleDeclaration || withKind === Kind.EnumDeclaration)) break;
    container = hir.getThisContainer(container, false, false);
  }
  return hir.withKind(container) === Kind.SourceFile && !isCompiledAsCommonjs(self, file);
}

export function isInClassInitializer(hir: Pinned<FileInInArena>, node: Node): boolean {
  const withKind = hir.withKind(hir.getThisContainer(node, false, false));
  return (withKind === Kind.PropertyDeclaration || withKind === Kind.ClassStaticBlockDeclaration) && !hir.isInTypeQuery(node);
}

export function isForAsyncOf(self: Checker, file: FileId, statement: StmtId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.stmts[statement].kind;
  if (!(kind.kind === StmtKindTag.ForOf && !kind.isAwait)) return false;
  const stmtId = stmtIdSome(kind.left);
  const stmtKind = stmtId !== null ? hir.stmts[stmtId].kind : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
    const target = stmtKind.value;
    const kind = hir.exprs[target].kind;
    const x = kind.kind === ExprKindTag.Ident && kind.value === async_;
    if (x && !isParenthesized(hir, target) && isWordAt(cowDeref_U8s(hir.text), startOf(self, file, target), letters("async"))) return true;
  }
  return false;
}

export function strictModeStatementErrorClass(self: Checker, file: FileId, statement: StmtId): DiagnosticClass {
  const hir = checkerHir(self, file);
  const kind = hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Labeled) return labeledDeclarationErrorClass(self, file, kind.body);
  return strictModeErrorClass(self, file, hir.node<StmtId>(statement, stmtIdToNode));
}

function labeledDeclarationErrorClass(self: Checker, file: FileId, body: StmtId): DiagnosticClass {
  const hir = checkerHir(self, file);
  const kind = hir.stmts[body].kind;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      if ((fromStart < end && hir.varDecls[varDeclIdFrom(fromStart)].kind === VarKind.Var) || fromStart >= end)
        return DiagnosticClass.TypeScriptGrammar;
      return DiagnosticClass.EarlyError;
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      return diagnosticClassEarlyErrorIf(
        (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0,
        DiagnosticClass.TypeScriptGrammar,
      );
    }
    case StmtKindTag.Class:
    case StmtKindTag.Import:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
      return DiagnosticClass.EarlyError;
    default:
      return DiagnosticClass.TypeScriptGrammar;
  }
}

export function isInstanceConstructorImplementation(self: Checker, declaration: [FileId, Decl]): boolean {
  const [file, decl] = declaration;
  const hir = checkerHir(self, file);
  let holds: boolean = false;
  if (decl.kind === DeclKind.Member) {
    const member = decl.value;
    if (
      hir.members[member].kind === MemberKind.Constructor &&
      (hir.members[member].flags & FLAGS_STATIC) === 0 &&
      fnIdIsSome(hir.members[member].func) &&
      hasBody(hir.fns[hir.members[member].func])
    ) {
      holds = true;
    }
  }
  return holds && !isInAmbientContext(self, declaration);
}

export function duplicateImplementationClass(
  self: Checker,
  declarations: Lasting<[FileId, Decl][]>,
  declaration: [FileId, Decl],
  code: u32,
): DiagnosticClass {
  let isEarlyError: boolean = code === 2392 && isInstanceConstructorImplementation(self, declaration);
  if (isEarlyError) {
    let count = 0;
    for (const declaration of declarations) {
      if (!isInstanceConstructorImplementation(self, declaration)) continue;
      count++;
    }
    isEarlyError = count > 1;
  }
  return diagnosticClassEarlyErrorIf(isEarlyError, diagnosticClassOfCode(code));
}

export function isRuntimeExportDeclaration(self: Checker, declaration: [FileId, Decl]): boolean {
  const [file, decl] = declaration;
  const hir = checkerHir(self, file);
  let isExport: boolean;
  switch (decl.kind) {
    case DeclKind.Var:
    case DeclKind.Class:
      isExport = true;
      break;
    case DeclKind.Fn: {
      const function_ = decl.value;
      isExport = hir.fns[function_].body.kind !== FnBodyKind.None;
      break;
    }
    case DeclKind.ExportSpec: {
      const specifier = decl.value;
      isExport = !hir.exportSpecs[specifier].typeOnly && !hir.exports[hir.exportSpecs[specifier].export_].typeOnly;
      break;
    }
    case DeclKind.ExportStarAs: {
      const statement = decl.value;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.ExportStar && !kind.typeOnly) isExport = true;
      else isExport = false;
      break;
    }
    case DeclKind.ExportExpr: {
      const statement = decl.value;
      if (hir.stmts[statement].kind.kind === StmtKindTag.ExportDefault) isExport = true;
      else isExport = false;
      break;
    }
    default:
      isExport = false;
  }
  return isExport && !isInAmbientContext(self, declaration);
}
