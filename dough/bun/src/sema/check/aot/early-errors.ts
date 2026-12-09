"use on demand";
"use among threads";
import { checkClassEarlyErrors, checkFunctionEarlyErrors } from "./early-errors/classes.ts";
import {
  checkConstantAssignmentEarlyErrors,
  checkExportEarlyErrors,
  checkImportRedeclarationEarlyErrors,
  checkNamespaceMemberAssignmentEarlyErrors,
  checkRedeclarationEarlyErrors,
} from "./early-errors/declarations.ts";
import { checkExpressionEarlyErrors } from "./early-errors/expressions.ts";
import { checkEvalOrArgumentsEarlyErrors, checkReservedNameEarlyErrors } from "./early-errors/names.ts";
import { checkBindingPatternEarlyErrors } from "./early-errors/patterns.ts";
import { checkStatementEarlyErrors } from "./early-errors/statements.ts";
import { checkTypescriptSyntaxEarlyErrors } from "./early-errors/typescript-syntax.ts";
import { checkStrictMode } from "../errors-grammar.ts";
import { checkStrictModeStatements } from "../errors-statements.ts";
import { hasParseDiagnostics } from "../errors-type-nodes.ts";
import type { Checker } from "../flow.ts";
import { checkerHir } from "../index.ts";
import { FileKind } from "../../hir.ts";
import type { FileId } from "../../program.ts";

export function checkEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const kind = hir.kind;
  if (kind === FileKind.Declaration || kind === FileKind.Json) return;
  checkRedeclarationEarlyErrors(self, file);
  checkImportRedeclarationEarlyErrors(self, file);
  checkConstantAssignmentEarlyErrors(self, file);
  checkNamespaceMemberAssignmentEarlyErrors(self, file);
  checkExportEarlyErrors(self, file);
  checkStatementEarlyErrors(self, file);
  checkFunctionEarlyErrors(self, file);
  checkClassEarlyErrors(self, file);
  checkBindingPatternEarlyErrors(self, file);
  checkReservedNameEarlyErrors(self, file);
  checkStrictMode(self, file, !hasParseDiagnostics(hir));
  checkStrictModeStatements(self, file);
  checkEvalOrArgumentsEarlyErrors(self, file);
  checkExpressionEarlyErrors(self, file);
  checkTypescriptSyntaxEarlyErrors(self, file);
}
