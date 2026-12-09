"use on demand";
"use among threads";
import { filter } from "../../../ahead.ts";
import type { SemaAtom } from "../../atom.ts";
import { PatParentKind } from "../../bind/index.ts";
import { declaredSig } from "../call.ts";
import { sigDecl } from "../decl.ts";
import { rootDeclaration } from "../errors-names-and-exports.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir, everyType, isErrorType, isPrimitive, withMissing } from "../index.ts";
import { type AccessNode, AccessNodeKind } from "../mapped.ts";
import { Access, Found, propertyType } from "../shape.ts";
import { ConstantKind, FoldedValueKind } from "../../fold.ts";
import { type ExprId, type PatId, type StmtId, VarKind } from "../../hir.ts";
import { ModuleFormat } from "../../module-format.ts";
import type { FileId, Files, Sym } from "../../program.ts";
import { FileRole, filesCompiled, filesIsCompiled, filesRole } from "../../program/code-graph.ts";
import { filesModuleOptions } from "../../program/projects.ts";
import type { Options } from "../../resolve.ts";
import { type SigId, TYPE_ID_ANY, TYPE_ID_MISSING, type TypeId } from "../../types.ts";

export function isInCompileBuild(files: Files, file: FileId): boolean {
  return filesCompiled(files, file) !== null;
}

export function keepsUniqueSymbol(self: Checker, name: [FileId, PatId] | null): boolean {
  if (name === null) return false;
  const [file, pattern] = name;
  const patParent = rootDeclaration(checkerBound(self, file), pattern);
  if (patParent.kind !== PatParentKind.Var) return false;
  const declaration = patParent.value;
  return self.p.isInCompileBuild(file) && checkerHir(self, file).varDecls[declaration].kind === VarKind.Const;
}

export function moduleOptions(self: Checker, file: FileId): Pinned<Options> {
  return filesModuleOptions(self.files, file);
}

export function checkerIsInCompileBuild(self: Checker, file: FileId): boolean {
  return isInCompileBuild(self.files, file);
}

export function noUncheckedIndexedAccessAt(self: Checker, node: AccessNode): boolean {
  let file: FileId;
  switch (node.kind) {
    case AccessNodeKind.IndexedAccessType:
      file = node.first;
      break;
    case AccessNodeKind.ElementAccess:
      file = node.first;
      break;
    case AccessNodeKind.PropertyName:
      file = node.first;
      break;
    case AccessNodeKind.BindingName:
      file = node.first;
      break;
    case AccessNodeKind.Name: {
      const nodeFile = node.value[0];
      file = nodeFile;
      break;
    }
    case AccessNodeKind.None:
    case AccessNodeKind.Other:
      return self.files.options.noUncheckedIndexedAccess;
  }
  return moduleOptions(self, file).noUncheckedIndexedAccess;
}

export function propertyTypeIn(
  self: Checker,
  file: FileId,
  leftType: TypeId,
  apparentType: TypeId,
  name: SemaAtom,
  access: Access,
): [TypeId, Found] | null {
  const found = propertyType(self, leftType, apparentType, name, access);
  const ofProgram = self.files.options.noUncheckedIndexedAccess;
  const ofFile = moduleOptions(self, file).noUncheckedIndexedAccess;
  if (found !== null && found[1] === Found.ByIndex) {
    const ty = found[0];
    if (access === Access.Read && ofFile !== ofProgram) {
      const ty2 = ofFile ? withMissing(self, ty) : filter(self, ty, (given, member) => member !== TYPE_ID_MISSING);
      return [ty2, Found.ByIndex];
    }
  }
  return found;
}

export function isCompiledFile(self: Checker, file: FileId): boolean {
  return filesIsCompiled(self.files, file);
}

export function isMadeByLoader(self: Checker, file: FileId): boolean {
  return isCompiledFile(self, file) && checkerHir(self, file).sourceLen === 0;
}

export function isDeclaredInPlaceOfBunTypes(self: Checker, module: Sym): boolean {
  return self.files.isShorthandAmbientModuleSymbol(module) && self.files.isOfLastResort(module.file);
}

export function lacksBunTypes(self: Checker): boolean {
  return self.files.options.declarationsOfLastResort.length !== 0;
}

export function lacksInstalledBunTypes(self: Checker): boolean {
  "use inline";
  return lacksBunTypes(self) || self.files.options.typeRootOfLastResort !== null;
}

export function baseOfInterfaceWithoutBunTypes(self: Checker, base: TypeId): TypeId {
  if (lacksBunTypes(self) && isErrorType(self, base)) return TYPE_ID_ANY;
  return base;
}

export function isInferredFile(self: Checker, file: FileId): boolean {
  return checkerIsInCompileBuild(self, file) && filesRole(self.files, file) === FileRole.Inferred;
}

export function isOutOfSightOfCheckedFiles(self: Checker, file: FileId): boolean {
  "use inline";
  return isInferredFile(self, file) && !self.files.module(file).isInTypesProgram;
}

export function followsUntypedVariables(self: Checker, file: FileId): boolean {
  return moduleOptions(self, file).noImplicitAny || isInferredFile(self, file);
}

export function reportsNullChecks(self: Checker, file: FileId): boolean {
  return self.files.options.strictNullChecks && moduleOptions(self, file).strictNullChecks;
}

export function isUnderStrictFunctionTypes(self: Checker, signature: SigId): boolean {
  if (!self.files.options.strictFunctionTypes || !self.files.codeGraph.isCompileBuild) return self.files.options.strictFunctionTypes;
  const declared = declaredSig(self, signature);
  const decl = sigDecl(self, declared);
  return decl === null || moduleOptions(self, decl[0]).strictFunctionTypes;
}

export function reportsImplicitAny(self: Checker, file: FileId): boolean {
  return moduleOptions(self, file).noImplicitAny && !isInferredFile(self, file);
}

export function followsVariablesThatStartEmpty(self: Checker, file: FileId): boolean {
  "use inline";
  return followsUntypedVariables(self, file) || isNonStrictFileInStrictProgram(self, file);
}

export function isNonStrictFileInStrictProgram(self: Checker, file: FileId): boolean {
  return checkerIsInCompileBuild(self, file) && self.files.options.strictNullChecks && !moduleOptions(self, file).strictNullChecks;
}

export function isCompiledAsCommonjs(self: Checker, file: FileId): boolean {
  "use inline";
  const compiledModule = filesCompiled(self.files, file);
  return compiledModule !== null && compiledModule.analysis.moduleFormat === ModuleFormat.CommonJs;
}

export function hasOnlyDefaultAtRunTime(self: Checker, importer: FileId, moduleValue: TypeId): boolean {
  "use inline";
  return checkerIsInCompileBuild(self, importer) && everyType(self, moduleValue, isPrimitive);
}

export function isDeadStatement(self: Checker, file: FileId, statement: StmtId): boolean {
  "use inline";
  return filesCompiled(self.files, file)?.analysis.decisions.isDeadStmt(statement) === true;
}

export function isDeadExpression(self: Checker, file: FileId, expression: ExprId): boolean {
  "use inline";
  return filesCompiled(self.files, file)?.analysis.decisions.isDeadExpr(expression) === true;
}

export function constantString(self: Checker, file: FileId, key: ExprId): SemaAtom | null {
  const compiledModule = filesCompiled(self.files, file);
  if (compiledModule === null) return null;
  const decisions = compiledModule.analysis.decisions;
  const decisionsConstant = decisions.constant(checkerHir(self, file), key);
  const constant =
    decisionsConstant.kind === FoldedValueKind.Constant || decisionsConstant.kind === FoldedValueKind.ConstantOutsideDeadZone
      ? decisionsConstant.value
      : (decisions.constantRead(key) ?? decisions.constantOfLet(key));
  if (constant !== null && constant.kind === ConstantKind.String) return constant.value;
  return null;
}
