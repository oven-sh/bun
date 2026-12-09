"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  ErrorCategory,
  type SourceLocation,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type FunctionId,
  type HirFunction,
  type IdentifierId,
  InstructionValueKind,
  type Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  PropertyLiteralKind,
  ReturnVariant,
  TerminalKind,
  paramPatternPlace,
} from "../hir/index.ts";
import { operands, terminalOperands } from "../hir/visitors.ts";

/**
 * Validates useMemo() usage patterns.
 *
 * Port of ValidateUseMemo.ts.
 * Returns VoidUseMemo errors separately (for logging via logErrors, not as compile errors).
 */
export function validateUseMemo(func: Pinned<HirFunction>, env: Pinned<Environment>): CompilerError {
  "use inline";
  return validateUseMemoImpl(func, env.functions.all(), env.errors, env.config.validateNoVoidUseMemo);
}

/** Information about a FunctionExpression needed for validation. */
class FuncExprInfo implements Value {
  constructor(
    readonly funcId: FunctionId,
    readonly loc: SourceLocation | null,
  ) {}
}

function validateUseMemoImpl(
  func: Pinned<HirFunction>,
  functions: Lasting<Pinned<HirFunction>[]>,
  errors: Pinned<CompilerError>,
  validateNoVoidUseMemo: boolean,
): CompilerError {
  const voidMemoErrors = pinned(CompilerError.new());
  const useMemos = pinned(IdBitSet.default<IdentifierId>());
  const react = pinned(IdBitSet.default<IdentifierId>());
  const funcExprs = pinned(IdMap.new<FuncExprInfo>());
  const unusedUseMemos = pinned(IdMap.new<[SourceLocation, string | null]>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const { lvalue, value } = instr;
      // Remove used operands from unused_use_memos
      if (!unusedUseMemos.isEmpty()) {
        const iterator = pinned(operands(value, functions));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) unusedUseMemos.remove(operand.identifier);
      }
      switch (value.kind) {
        case InstructionValueKind.LoadGlobal: {
          const name = value.binding.getName();
          if (isText(name, "useMemo")) useMemos.insert(lvalue.identifier);
          else if (isText(name, "React")) react.insert(lvalue.identifier);
          break;
        }
        case InstructionValueKind.PropertyLoad: {
          const { object, property } = value;
          if (react.contains(object.identifier) && property.kind === PropertyLiteralKind.String) {
            const propName = property.value;
            if (storeStrEq_267(propName, letters("useMemo"))) useMemos.insert(lvalue.identifier);
          }
          break;
        }
        case InstructionValueKind.FunctionExpression: {
          const { loweredFunc, loc } = value;
          funcExprs.insert(lvalue.identifier, new FuncExprInfo(loweredFunc.func, loc));
          break;
        }
        case InstructionValueKind.CallExpression:
          handlePossibleUseMemoCall(
            functions,
            errors,
            voidMemoErrors,
            useMemos,
            funcExprs,
            unusedUseMemos,
            value.callee,
            value.args.all(),
            lvalue,
            validateNoVoidUseMemo,
          );
          break;
        case InstructionValueKind.MethodCall:
          handlePossibleUseMemoCall(
            functions,
            errors,
            voidMemoErrors,
            useMemos,
            funcExprs,
            unusedUseMemos,
            value.property,
            value.args.all(),
            lvalue,
            validateNoVoidUseMemo,
          );
          break;
      }
    }
    // Check terminal operands for unused_use_memos
    if (!unusedUseMemos.isEmpty()) {
      const iterator = pinned(terminalOperands(block.terminal));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) unusedUseMemos.remove(operand.identifier);
    }
  }
  // Report unused useMemo results
  if (!unusedUseMemos.isEmpty()) {
    const sourceLocations = unusedUseMemos.values.all();
    for (const [loc, identName] of sourceLocations) voidMemoErrors.pushDiagnostic(diagUnusedUseMemo(loc, identName));
  }
  return voidMemoErrors.moved();
}

function diagUnusedUseMemo(loc: SourceLocation, identName: string | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.VoidUseMemo,
    "useMemo() result is unused",
    "This useMemo() value is unused. useMemo() is for computing and caching values, not for arbitrary side effects",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "useMemo() result is unused" });
}

function diagParamsNotAllowed(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.UseMemo,
    "useMemo() callbacks may not accept parameters",
    "useMemo() callbacks are called by React to cache calculations across re-renders. They should not take parameters. Instead, directly reference the props, state, or local variables needed for the computation",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Callbacks with parameters are not supported" });
}

function diagAsyncGenerator(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.UseMemo,
    "useMemo() callbacks may not be async or generator functions",
    "useMemo() callbacks are called once and must synchronously return a value",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Async and generator functions are not supported" });
}

function diagVoidReturn(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.VoidUseMemo,
    "useMemo() callbacks must return a value",
    "This useMemo() callback doesn't return a value. useMemo() is for computing and caching values, not for arbitrary side effects",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "useMemo() callbacks must return a value" });
}

function diagContextReassign(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.UseMemo,
    "useMemo() callbacks may not reassign variables declared outside of the callback",
    "useMemo() callbacks must be pure functions and cannot reassign variables defined outside of the callback function",
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Cannot reassign variable" });
}

function handlePossibleUseMemoCall(
  functions: Lasting<Pinned<HirFunction>[]>,
  errors: Pinned<CompilerError>,
  voidMemoErrors: Pinned<CompilerError>,
  useMemos: Pinned<IdBitSet<IdentifierId>>,
  funcExprs: Pinned<IdMap<IdentifierId, FuncExprInfo>>,
  unusedUseMemos: Pinned<IdMap<IdentifierId, [SourceLocation, string | null]>>,
  callee: Pinned<Place>,
  args: Lasting<PlaceOrSpread[]>,
  lvalue: Pinned<Place>,
  validateNoVoidUseMemo: boolean,
): void {
  const isUseMemo = useMemos.contains(callee.identifier);
  if (!isUseMemo || args.length === 0) return;
  const x = args[0];
  if (x.kind !== PlaceOrSpreadKind.Place) return;
  const firstArg = x.value;
  const info = funcExprs.get(firstArg.identifier);
  if (info === null) return;
  const bodyFunc = functions[info.funcId];
  // Validate no parameters
  if (bodyFunc.params.length !== 0) {
    const firstParam = bodyFunc.params.room[0];
    const loc = paramPatternPlace(firstParam).loc;
    errors.pushDiagnostic(diagParamsNotAllowed(loc));
  }
  // Validate not async or generator
  if (bodyFunc.isAsync || bodyFunc.generator) errors.pushDiagnostic(diagAsyncGenerator(info.loc));
  // Validate no context variable assignment
  validateNoContextVariableAssignment(bodyFunc, errors);
  if (validateNoVoidUseMemo && !hasNonVoidReturn(bodyFunc)) {
    voidMemoErrors.pushDiagnostic(diagVoidReturn(info.loc));
    return;
  }
  if (validateNoVoidUseMemo) {
    const calleeLoc = callee.loc;
    if (calleeLoc !== null) {
      // The callee is always useMemo/React.useMemo since we checked is_use_memo above.
      // The identifierName in Babel's AST SourceLocation is "useMemo".
      unusedUseMemos.insert(lvalue.identifier, [calleeLoc, "useMemo"]);
    }
  }
}

function validateNoContextVariableAssignment(func: Pinned<HirFunction>, errors: Pinned<CompilerError>): void {
  const all = func.context.all();
  const set = pinned(IdBitSet.new<IdentifierId>());
  for (const item of all) set.insert(item.identifier);
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.StoreContext) {
        const lvalue = x.lvalue;
        if (set.contains(lvalue.place.identifier)) errors.pushDiagnostic(diagContextReassign(lvalue.place.loc));
      }
    }
  }
}

function hasNonVoidReturn(func: Pinned<HirFunction>): boolean {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) {
      const returnVariant = terminal.returnVariant;
      if (returnVariant === ReturnVariant.Explicit || returnVariant === ReturnVariant.Implicit) return true;
    }
  }
  return false;
}
