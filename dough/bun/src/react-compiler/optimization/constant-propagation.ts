"use on demand";
"use among threads";
import { Buf, charInBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { numberIsInfinite, numberPowf } from "../../../rust/formatting.ts";
import { i64OfFloat, parseU64 } from "../../../rust/integers.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { isAlphabeticChar, isAlphanumericChar, trimmedText } from "../../../rust/texts.ts";
import { Pulled, Vec, pinned, roomy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, floatOf, i64, int, latin1, letters, rawEquals } from "dough";
import type { EString } from "../../ast/e.ts";
import { dataStoreDupeStr } from "../../ast/index.ts";
import { FormatDouble } from "../../bun-core/fmt.ts";
import { ownEntriesRetain_2, ownPosition } from "../../common/traits.ts";
import { len, slice16 } from "../../model/ast/e.ts";
import { type SourceLocation, ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import {
  jsStringAsBytes,
  jsStringEq,
  jsStringEstring,
  jsStringFromCodeUnits,
  jsStringFromWtf8Bytes,
  jsStringIsEmpty,
  jsStringLenUtf16,
} from "../diagnostics/js-string.ts";
import { assertTerminalSuccessorsExist } from "../hir/assert-terminal-blocks-exist.ts";
import {
  markInstructionIds,
  markPredecessors,
  removeDeadDoWhileStatements,
  removeUnnecessaryTryCatch,
  removeUnreachableForUpdates,
  reversePostorderBlocks,
} from "../hir/cfg-utils.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  BinaryOperator,
  type BlockId,
  BlockKind,
  type FloatValue,
  type FunctionId,
  GotoVariant,
  type HirFunction,
  type IdentifierId,
  type Instruction,
  type InstructionValue,
  InstructionValueKind,
  type ManualMemoDependency,
  ManualMemoDependencyRootKind,
  type NonLocalBinding,
  type Phi,
  type Place,
  type PrimitiveValue,
  PrimitiveValueKind,
  type PropertyLiteral,
  PropertyLiteralKind,
  type Terminal,
  TerminalKind,
  UnaryOperator,
  UpdateOperator,
  floatValueValue,
  newFloatValue,
  withConstantOfManualMemoDependencyRoot,
} from "../hir/index.ts";
import { indexMapRetain, indexSetContains } from "../index.ts";
import { mergeConsecutiveBlocks } from "./merge-consecutive-blocks.ts";
import { eliminateRedundantPhi } from "../ssa/eliminate-redundant-phi.ts";
import { placeholderFunction } from "../ssa/enter-ssa.ts";

const enum ConstantPropagationConstantKind {
  Primitive,
  LoadGlobal,
}
type ConstantPropagationConstant =
  | { readonly kind: ConstantPropagationConstantKind.Primitive; readonly value: PrimitiveValue; readonly loc: SourceLocation | null }
  | { readonly kind: ConstantPropagationConstantKind.LoadGlobal; readonly binding: NonLocalBinding; readonly loc: SourceLocation | null };

function constantIntoInstructionValue(self: ConstantPropagationConstant): InstructionValue {
  if (self.kind === ConstantPropagationConstantKind.Primitive) {
    return { kind: InstructionValueKind.Primitive, value: self.value, loc: self.loc };
  }
  return { kind: InstructionValueKind.LoadGlobal, binding: self.binding, loc: self.loc };
}

export function constantPropagation(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  "use inline";
  const constants = pinned(IdMap.new<ConstantPropagationConstant>());
  constantPropagationImpl(func, env, constants);
}

function constantPropagationImpl(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
): void {
  if (!env.hasStack()) return;
  for (;;) {
    const haveTerminalsChanged = applyConstantPropagation(func, env, constants);
    if (!haveTerminalsChanged) return;
    const result = caught((): Pinned<IdMap<BlockId, Pinned<BasicBlock>>> => reversePostorderBlocks(func.body), ThrownCompilerDiagnostic);
    if (result instanceof ThrownCompilerDiagnostic) {
      const invariant = result.error;
      env.recordDiagnostic(invariant);
      return;
    }
    removeUnreachableForUpdates(func.body);
    removeDeadDoWhileStatements(func.body);
    removeUnnecessaryTryCatch(func.body);
    markInstructionIds(func.body, func.instructions.all());
    markPredecessors(func.body);
    // Now that predecessors are updated, prune phi operands that can never be reached
    const [keys, values] = func.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const block = values[i];
      for (const phi of block.phis.all()) {
        indexMapRetain(
          phi.operands,
          (pred: BlockId, operand: Pinned<Place>): boolean =>
            indexSetContains<BlockId, IdMap<BlockId, true>>(block.preds, pred, ownPosition),
          ownEntriesRetain_2,
        );
      }
    }
    eliminateRedundantPhi(func, env);
    const result2 = failureOf(() => mergeConsecutiveBlocks(func, env.functions.all()), ThrownCompilerDiagnostic);
    if (result2 instanceof ThrownCompilerDiagnostic) {
      const invariant = result2.error;
      env.recordDiagnostic(invariant);
      return;
    }
    // TODO: port assertConsistentIdentifiers(fn).
    const result3 = failureOf(() => assertTerminalSuccessorsExist(func), ThrownCompilerDiagnostic);
    if (result3 instanceof ThrownCompilerDiagnostic) {
      const invariant = result3.error;
      env.recordDiagnostic(invariant);
      return;
    }
  }
}

function applyConstantPropagation(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
): boolean {
  let hasChanges: boolean = false;
  const instructions = func.instructions;
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    // Initialize phi values if all operands have the same known constant value
    const phis = block.phis.all();
    const phiUpdates = pinned(new Vec<[u32, ConstantPropagationConstant]>());
    for (const phi of phis) {
      const f = (phi: Pinned<Phi>): [IdentifierId, ConstantPropagationConstant] | null => {
        const value = evaluatePhi(phi, constants);
        if (value === null) return null;
        return [phi.place.identifier, value];
      };
      const identifierId = f(phi);
      if (identifierId === null) continue;
      phiUpdates.push(identifierId);
    }
    for (const phiUpdate of phiUpdates.all()) {
      const id = phiUpdate[0];
      constants.insert(id, phiUpdate[1]);
    }
    const instrCount = block.instructions.length;
    const all = block.instructions.all();
    for (let i = 0; i < all.length; i++) {
      const instrId = all[i];
      if (block.kind === BlockKind.Sequence && i === instrCount - 1) continue;
      const instr = instructions.room[instrId];
      const result = evaluateInstruction(constants, instr, env);
      if (result !== null) constants.insert(instr.lvalue.identifier, result);
    }
    // no-op
    const terminal = block.terminal;
    switch (terminal.kind) {
      case TerminalKind.If: {
        const { test, consequent, alternate, id, loc } = terminal;
        const testValue = read(constants, test);
        if (testValue !== null && testValue.kind === ConstantPropagationConstantKind.Primitive) {
          const prim = testValue.value;
          hasChanges = true;
          const targetBlockId = constantPropagationIsTruthy(prim) ? consequent : alternate;
          const terminal: Terminal = { kind: TerminalKind.Goto, block: targetBlockId, variant: GotoVariant.Break, id, loc };
          block.terminal = terminal;
        }
        break;
      }
      case TerminalKind.Unsupported:
      case TerminalKind.Unreachable:
      case TerminalKind.Throw:
      case TerminalKind.Return:
      case TerminalKind.Goto:
      case TerminalKind.Branch:
      case TerminalKind.Switch:
      case TerminalKind.DoWhile:
      case TerminalKind.While:
      case TerminalKind.For:
      case TerminalKind.ForOf:
      case TerminalKind.ForIn:
      case TerminalKind.Logical:
      case TerminalKind.Ternary:
      case TerminalKind.Optional:
      case TerminalKind.Label:
      case TerminalKind.Sequence:
      case TerminalKind.MaybeThrow:
      case TerminalKind.Try:
      case TerminalKind.Scope:
      case TerminalKind.PrunedScope:
        break;
    }
  }
  return hasChanges;
}

function evaluatePhi(
  phi: Pinned<Phi>,
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
): ConstantPropagationConstant | null {
  let value: ConstantPropagationConstant | null = null;
  const all = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
  const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const operand = entriesValues[i];
    const operandValue = constants.get(operand.identifier);
    if (operandValue === null) return null;
    const current = value;
    if (current === null) {
      // first iteration of the loop
      value = operandValue;
      continue;
    }
    const constant = current;
    if (constant.kind === ConstantPropagationConstantKind.Primitive && operandValue.kind === ConstantPropagationConstantKind.Primitive) {
      // Use JS strict equality semantics: NaN !== NaN
      if (!jsStrictEqual(constant.value, operandValue.value)) return null;
    } else if (
      constant.kind === ConstantPropagationConstantKind.LoadGlobal &&
      operandValue.kind === ConstantPropagationConstantKind.LoadGlobal
    ) {
      const a = constant.binding;
      const b = operandValue.binding;
      // different global values, can't constant propagate
      if (!isSame(a.getName(), b.getName())) {
        // found different kinds of constants, can't constant propagate
        return null;
      }
    } else {
      return null;
    }
  }
  return value;
}

function evaluateInstruction(
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
  instr: Pinned<Instruction>,
  env: Pinned<Environment>,
): ConstantPropagationConstant | null {
  const x = instr.value;
  switch (x.kind) {
    case InstructionValueKind.Primitive:
      return { kind: ConstantPropagationConstantKind.Primitive, value: x.value, loc: x.loc };
    case InstructionValueKind.LoadGlobal:
      return { kind: ConstantPropagationConstantKind.LoadGlobal, binding: x.binding, loc: x.loc };
    case InstructionValueKind.ComputedLoad: {
      const { object, property, loc } = x;
      const propValue = read(constants, property);
      if (propValue !== null && propValue.kind === ConstantPropagationConstantKind.Primitive) {
        const prim = propValue.value;
        switch (prim.kind) {
          case PrimitiveValueKind.String: {
            const s = prim.value;
            const bytes = jsStringAsBytes(s);
            if (bytes !== null && isValidIdentifier(bytes)) {
              const object2 = pinned(object.clone());
              const newProperty: PropertyLiteral = {
                kind: PropertyLiteralKind.String,
                value: dataStoreDupeStr(jsStringAsBytes(s)!),
              };
              instr.value = { kind: InstructionValueKind.PropertyLoad, object: object2, property: newProperty, loc } as InstructionValue;
              break;
            }
            break;
          }
          case PrimitiveValueKind.Number: {
            const n = prim.value;
            const object2 = pinned(object.clone());
            const newProperty: PropertyLiteral = { kind: PropertyLiteralKind.Number, value: n };
            instr.value = { kind: InstructionValueKind.PropertyLoad, object: object2, property: newProperty, loc } as InstructionValue;
            break;
          }
          case PrimitiveValueKind.Null:
          case PrimitiveValueKind.Undefined:
          case PrimitiveValueKind.Boolean:
            break;
        }
      }
      return null;
    }
    case InstructionValueKind.ComputedStore: {
      const { object, property, value: value2, loc } = x;
      const propValue = read(constants, property);
      if (propValue !== null && propValue.kind === ConstantPropagationConstantKind.Primitive) {
        const prim = propValue.value;
        const primitiveValue = prim as PrimitiveValue;
        switch (primitiveValue.kind) {
          case PrimitiveValueKind.String: {
            const s = primitiveValue.value;
            const bytes = jsStringAsBytes(s);
            if (bytes !== null && isValidIdentifier(bytes)) {
              const object2 = pinned(object.clone());
              const storeValue = pinned(value2.clone());
              const newProperty: PropertyLiteral = {
                kind: PropertyLiteralKind.String,
                value: dataStoreDupeStr(jsStringAsBytes(s)!),
              };
              instr.value = {
                kind: InstructionValueKind.PropertyStore,
                object: object2,
                property: newProperty,
                value: storeValue,
                loc,
              } as InstructionValue;
              break;
            }
            break;
          }
          case PrimitiveValueKind.Number: {
            const n = primitiveValue.value;
            const object2 = pinned(object.clone());
            const storeValue = pinned(value2.clone());
            const newProperty: PropertyLiteral = { kind: PropertyLiteralKind.Number, value: n };
            instr.value = {
              kind: InstructionValueKind.PropertyStore,
              object: object2,
              property: newProperty,
              value: storeValue,
              loc,
            } as InstructionValue;
            break;
          }
          case PrimitiveValueKind.Null:
          case PrimitiveValueKind.Undefined:
          case PrimitiveValueKind.Boolean:
            break;
        }
      }
      return null;
    }
    case InstructionValueKind.PostfixUpdate: {
      const { lvalue, operation, value: value2, loc } = x;
      // Not in upstream: `PostfixUpdate`, `PrefixUpdate` and `StoreLocal` return
      // `null` instead of the constant for their own result temporary. Upstream
      // returns it, so a consumer can fold the temporary away (`-(x = 10)` to
      // `-10`). The instruction then has no lvalue and codegen prints it as a
      // statement ahead of an earlier store that is still inlined at its use:
      // `[(x = 5), -(x = 10), x++]` became `x = 10; [x = 5, -10, x++]`. The
      // assigned variable still gets its constant (#42628).
      const previous = read(constants, value2);
      if (
        previous !== null &&
        previous.kind === ConstantPropagationConstantKind.Primitive &&
        previous.value.kind === PrimitiveValueKind.Number
      ) {
        const nextVal = applyUpdate(operation, floatValueValue(previous.value.value));
        // Store the updated value for the lvalue
        const lvalueId = lvalue.identifier;
        constants.insert(lvalueId, {
          kind: ConstantPropagationConstantKind.Primitive,
          value: { kind: PrimitiveValueKind.Number, value: newFloatValue(nextVal) },
          loc,
        });
      }
      // Not in upstream: see `PostfixUpdate`.
      return null;
    }
    case InstructionValueKind.PrefixUpdate: {
      const { lvalue, operation, value: value2, loc } = x;
      const previous = read(constants, value2);
      if (
        previous !== null &&
        previous.kind === ConstantPropagationConstantKind.Primitive &&
        previous.value.kind === PrimitiveValueKind.Number
      ) {
        const nextVal = applyUpdate(operation, floatValueValue(previous.value.value));
        const result: ConstantPropagationConstant = {
          kind: ConstantPropagationConstantKind.Primitive,
          value: { kind: PrimitiveValueKind.Number, value: newFloatValue(nextVal) },
          loc,
        };
        // Store the updated value for the lvalue
        const lvalueId = lvalue.identifier;
        constants.insert(lvalueId, result);
      }
      return null;
    }
    case InstructionValueKind.UnaryExpression: {
      const { operator, value: value2, loc } = x;
      switch (operator) {
        case UnaryOperator.Not: {
          const operand = read(constants, value2);
          if (operand !== null && operand.kind === ConstantPropagationConstantKind.Primitive) {
            const prim = operand.value;
            const negated = !constantPropagationIsTruthy(prim);
            const result: ConstantPropagationConstant = {
              kind: ConstantPropagationConstantKind.Primitive,
              value: { kind: PrimitiveValueKind.Boolean, value: negated },
              loc,
            };
            instr.value = {
              kind: InstructionValueKind.Primitive,
              value: { kind: PrimitiveValueKind.Boolean, value: negated },
              loc,
            } as InstructionValue;
            return result;
          }
          return null;
        }
        case UnaryOperator.Minus: {
          const operand = read(constants, value2);
          if (
            operand !== null &&
            operand.kind === ConstantPropagationConstantKind.Primitive &&
            operand.value.kind === PrimitiveValueKind.Number
          ) {
            const negated: number = floatValueValue(operand.value.value) * -1;
            const result: ConstantPropagationConstant = {
              kind: ConstantPropagationConstantKind.Primitive,
              value: { kind: PrimitiveValueKind.Number, value: newFloatValue(negated) },
              loc,
            };
            instr.value = {
              kind: InstructionValueKind.Primitive,
              value: { kind: PrimitiveValueKind.Number, value: newFloatValue(negated) },
              loc,
            } as InstructionValue;
            return result;
          }
          return null;
        }
        default:
          return null;
      }
      break;
    }
    case InstructionValueKind.BinaryExpression: {
      const { operator, left, right, loc } = x;
      const lhsValue = read(constants, left);
      const rhsValue = read(constants, right);
      if (
        lhsValue !== null &&
        lhsValue.kind === ConstantPropagationConstantKind.Primitive &&
        rhsValue !== null &&
        rhsValue.kind === ConstantPropagationConstantKind.Primitive
      ) {
        const lhs = lhsValue.value;
        const rhs = rhsValue.value;
        const result = evaluateBinaryOp(operator, lhs, rhs);
        if (result !== null) {
          instr.value = { kind: InstructionValueKind.Primitive, value: result, loc } as InstructionValue;
          return { kind: ConstantPropagationConstantKind.Primitive, value: result, loc };
        }
      }
      return null;
    }
    case InstructionValueKind.PropertyLoad: {
      const { object, property, loc } = x;
      const objectValue = read(constants, object);
      if (
        objectValue !== null &&
        objectValue.kind === ConstantPropagationConstantKind.Primitive &&
        objectValue.value.kind === PrimitiveValueKind.String
      ) {
        const s = objectValue.value.value;
        if (property.kind === PropertyLiteralKind.String) {
          const propName = property.value;
          if (isText(propName, "length")) {
            // Use UTF-16 code unit count to match JS .length semantics
            const len = jsStringLenUtf16(s) as number;
            const result: ConstantPropagationConstant = {
              kind: ConstantPropagationConstantKind.Primitive,
              value: { kind: PrimitiveValueKind.Number, value: newFloatValue(len) },
              loc,
            };
            instr.value = {
              kind: InstructionValueKind.Primitive,
              value: { kind: PrimitiveValueKind.Number, value: newFloatValue(len) },
              loc,
            } as InstructionValue;
            return result;
          }
        }
      }
      return null;
    }
    case InstructionValueKind.TemplateLiteral: {
      const { subexprs, quasis, loc } = x;
      if (subexprs.length === 0) {
        // No subexpressions: join all cooked quasis
        const result = pinned(new Buf());
        for (const q of quasis.all()) {
          const cooked = q.cooked;
          if (cooked !== null) result.add(cooked);
          else return null;
        }
        const value2: PrimitiveValue = { kind: PrimitiveValueKind.String, value: jsStringFromWtf8Bytes(result.bytes()) };
        instr.value = { kind: InstructionValueKind.Primitive, value: value2, loc } as InstructionValue;
        return { kind: ConstantPropagationConstantKind.Primitive, value: value2, loc };
      }
      if (subexprs.length !== quasis.length - 1) return null;
      if (quasis.all().some(x => x.cooked === null)) return null;
      let quasiIndex: usize = 0;
      const result = pinned(Buf.of(quasis.room[quasiIndex].cooked!));
      quasiIndex++;
      for (const subexpr of subexprs.all()) {
        const subExprValue = read(constants, subexpr);
        if (!(subExprValue !== null && subExprValue.kind === ConstantPropagationConstantKind.Primitive)) return null;
        const subPrim = subExprValue.value;
        switch (subPrim.kind) {
          case PrimitiveValueKind.Null:
            result.addShort(0x6c6c756en, 4);
            break;
          case PrimitiveValueKind.Boolean:
            result.add(subPrim.value ? letters("true") : letters("false"));
            break;
          case PrimitiveValueKind.Number: {
            const n = subPrim.value;
            const buffer = zeros(124);
            result.add(FormatDouble.dtoa(buffer, floatValueValue(n)));
            break;
          }
          case PrimitiveValueKind.String: {
            const b = jsStringAsBytes(subPrim.value);
            if (b !== null) {
              result.add(b);
            } else {
              // TS rejects undefined subexpression values
              return null;
            }
            break;
          }
          case PrimitiveValueKind.Undefined:
            return null;
        }
        result.add(quasis.room[quasiIndex].cooked!);
        quasiIndex++;
      }
      const value2: PrimitiveValue = { kind: PrimitiveValueKind.String, value: jsStringFromWtf8Bytes(result.bytes()) };
      instr.value = { kind: InstructionValueKind.Primitive, value: value2, loc } as InstructionValue;
      return { kind: ConstantPropagationConstantKind.Primitive, value: value2, loc };
    }
    case InstructionValueKind.LoadLocal: {
      const constant = read(constants, x.place);
      if (constant === null) return null;
      // Replace the LoadLocal with the constant value (including the constant's original loc)
      instr.value = constantIntoInstructionValue(constant);
      return constant;
    }
    case InstructionValueKind.StoreLocal: {
      const lvalue = x.lvalue;
      const constant = read(constants, x.value);
      if (constant !== null) constants.insert(lvalue.place.identifier, constant);
      return null;
    }
    case InstructionValueKind.FunctionExpression: {
      const funcId = x.loweredFunc.func;
      processInnerFunction(funcId, env, constants);
      return null;
    }
    case InstructionValueKind.ObjectMethod: {
      const funcId = x.loweredFunc.func;
      processInnerFunction(funcId, env, constants);
      return null;
    }
    case InstructionValueKind.StartMemoize: {
      const deps = x.deps;
      if (deps !== null) {
        // Two-phase: collect which deps are constant, then mutate
        const all = deps.all();
        const constDepIndices = pinned(new Vec<usize>());
        for (let item = 0; item < all.length; item++) {
          const f = ([i, dep]: [usize, Pinned<ManualMemoDependency>]): usize | null => {
            const root = dep.root;
            if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
              const pv = read(constants, root.value);
              if (pv !== null && pv.kind === ConstantPropagationConstantKind.Primitive) return i;
            }
            return null;
          };
          const f2 = f([item, all[item]]);
          if (f2 === null) continue;
          constDepIndices.push(f2);
        }
        for (const idx of constDepIndices.all()) {
          const x = instr.value as InstructionValue;
          if (x.kind === InstructionValueKind.StartMemoize && x.deps !== null) {
            const deps = x.deps;
            const root = deps.room[idx].root;
            if (root.kind === ManualMemoDependencyRootKind.NamedLocal) {
              let constant = root.constant;
              constant = true;
              deps.room[idx].root = withConstantOfManualMemoDependencyRoot(deps.room[idx].root, constant);
            }
          }
        }
      }
      // All other instruction kinds: no constant folding
      return null;
    }
    case InstructionValueKind.LoadContext:
    case InstructionValueKind.DeclareLocal:
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.StoreContext:
    case InstructionValueKind.Destructure:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.NewExpression:
    case InstructionValueKind.CallExpression:
    case InstructionValueKind.MethodCall:
    case InstructionValueKind.TypeCastExpression:
    case InstructionValueKind.JsxExpression:
    case InstructionValueKind.ObjectExpression:
    case InstructionValueKind.ArrayExpression:
    case InstructionValueKind.JsxFragment:
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.PropertyStore:
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.ComputedDelete:
    case InstructionValueKind.StoreGlobal:
    case InstructionValueKind.TaggedTemplateExpression:
    case InstructionValueKind.Await:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.NextPropertyOf:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.FinishMemoize:
    case InstructionValueKind.UnsupportedNode:
      return null;
  }
  unreachable();
}

function processInnerFunction(
  funcId: FunctionId,
  env: Pinned<Environment>,
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
): void {
  const inner = env.functions.room[funcId];
  env.functions.room[funcId] = placeholderFunction();
  constantPropagationImpl(inner, env, constants);
  env.functions.room[funcId] = inner;
}

function applyUpdate(operation: UpdateOperator, value: number): number {
  "use inline";
  if (operation === UpdateOperator.Increment) return value + 1;
  return value - 1;
}

function read(
  constants: Pinned<IdMap<IdentifierId, ConstantPropagationConstant>>,
  place: Pinned<Place>,
): ConstantPropagationConstant | null {
  return constants.get(place.identifier);
}

/**
 * Check if a string is a valid JavaScript identifier.
 * Supports Unicode identifier characters per ECMAScript spec (ID_Start / ID_Continue).
 * Rejects JS reserved words (matching Babel's `isValidIdentifier` default behavior).
 */
function isValidIdentifier(s: Bytes): boolean {
  if (s.length === 0) return false;
  const chars = new Pulled<u32>(
    [],
    (function* (): Generator<u32> {
      for (let next: usize = 0; next < s.length;) {
        const found = charInBytes(s, next);
        next = next + found[1];
        yield found[0];
      }
    })(),
  );
  const c = chars.has() ? chars.take() : null;
  if (!(c !== null && isIdStart(c))) return false;
  let found: boolean = true;
  while (!!chars.has()) {
    if (!isIdContinue(chars.take())) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  return !isReservedWord(s);
}

/**
 * JS reserved words that cannot be used as identifiers.
 * Includes keywords, future reserved words, and strict mode reserved words.
 */
function isReservedWord(s: Bytes): boolean {
  if (
    isText(s, "break") ||
    isText(s, "case") ||
    isText(s, "catch") ||
    isText(s, "continue") ||
    isText(s, "debugger") ||
    isText(s, "default") ||
    isText(s, "do") ||
    isText(s, "else") ||
    isText(s, "finally") ||
    isText(s, "for") ||
    isText(s, "function") ||
    isText(s, "if") ||
    isText(s, "in") ||
    isText(s, "instanceof") ||
    isText(s, "new") ||
    isText(s, "return") ||
    isText(s, "switch") ||
    isText(s, "this") ||
    isText(s, "throw") ||
    isText(s, "try") ||
    isText(s, "typeof") ||
    isText(s, "var") ||
    isText(s, "void") ||
    isText(s, "while") ||
    isText(s, "with") ||
    isText(s, "class") ||
    isText(s, "const") ||
    isText(s, "enum") ||
    isText(s, "export") ||
    isText(s, "extends") ||
    isText(s, "import") ||
    isText(s, "super") ||
    isText(s, "implements") ||
    isText(s, "interface") ||
    isText(s, "let") ||
    isText(s, "package") ||
    isText(s, "private") ||
    isText(s, "protected") ||
    isText(s, "public") ||
    isText(s, "static") ||
    isText(s, "yield") ||
    isText(s, "await") ||
    isText(s, "delete") ||
    isText(s, "null") ||
    isText(s, "true") ||
    isText(s, "false")
  )
    return true;
  return false;
}

function pushUnits(out: Pinned<Vec<u16>>, s: Pinned<EString>): void {
  "use inline";
  if (s.isUtf16) {
    out.add(slice16(s));
    return;
  }
  for (const item of s.slice8()) out.push(item);
}

/** Check if a character is valid as the start of a JS identifier (ID_Start + _ + $). */
function isIdStart(c: u32): boolean {
  "use inline";
  return c === ch("_") || c === ch("$") || isAlphabeticChar(c);
}

/** Check if a character is valid as a continuation of a JS identifier (ID_Continue + $ + \u200C + \u200D). */
function isIdContinue(c: u32): boolean {
  "use inline";
  // ZWNJ
  // ZWJ
  return c === ch("$") || c === ch("_") || isAlphanumericChar(c) || c === 8204 || c === 8205;
}

function constantPropagationIsTruthy(value2: PrimitiveValue): boolean {
  switch (value2.kind) {
    case PrimitiveValueKind.Null:
    case PrimitiveValueKind.Undefined:
      return false;
    case PrimitiveValueKind.Boolean:
      return value2.value;
    case PrimitiveValueKind.Number: {
      const v = floatValueValue(value2.value);
      return v !== 0 && rawEquals(v, v);
    }
    case PrimitiveValueKind.String:
      return !jsStringIsEmpty(value2.value);
  }
}

function evaluateBinaryOp(operator: BinaryOperator, lhs: PrimitiveValue, rhs: PrimitiveValue): PrimitiveValue | null {
  switch (operator) {
    case BinaryOperator.Add:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(floatValueValue(l) + floatValueValue(r)) };
      }
      if (lhs.kind === PrimitiveValueKind.String && rhs.kind === PrimitiveValueKind.String) {
        const l = lhs.value;
        const r = rhs.value;
        const lb = jsStringAsBytes(l);
        const rb = jsStringAsBytes(r);
        if (lb !== null && rb !== null) {
          const joined = pinned(new Buf(lb.length + rb.length));
          joined.add(lb);
          joined.add(rb);
          return { kind: PrimitiveValueKind.String, value: jsStringFromWtf8Bytes(joined.bytes()) };
        }
        // Concatenate as code units: JS `+` can pair up
        // surrogate halves split across the operands.
        const le = jsStringEstring(l);
        const re = jsStringEstring(r);
        const units = pinned(roomy<u16>(len(le) + len(re)));
        pushUnits(units, le);
        pushUnits(units, re);
        return { kind: PrimitiveValueKind.String, value: jsStringFromCodeUnits(units.all()) };
      }
      return null;
    case BinaryOperator.Subtract:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(floatValueValue(l) - floatValueValue(r)) };
      }
      return null;
    case BinaryOperator.Multiply:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(floatValueValue(l) * floatValueValue(r)) };
      }
      return null;
    case BinaryOperator.Divide:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(floatValueValue(l) / floatValueValue(r)) };
      }
      return null;
    case BinaryOperator.Modulo:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(floatValueValue(l) % floatValueValue(r)) };
      }
      return null;
    case BinaryOperator.Exponent:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Number, value: newFloatValue(numberPowf(+floatValueValue(l), +floatValueValue(r))) };
      }
      return null;
    case BinaryOperator.BitwiseOr:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToInt32(floatValueValue(l)) | jsToInt32(floatValueValue(r))),
        };
      }
      return null;
    case BinaryOperator.BitwiseAnd:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToInt32(floatValueValue(l)) & jsToInt32(floatValueValue(r))),
        };
      }
      return null;
    case BinaryOperator.BitwiseXor:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToInt32(floatValueValue(l)) ^ jsToInt32(floatValueValue(r))),
        };
      }
      return null;
    case BinaryOperator.ShiftLeft:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToInt32(floatValueValue(l)) << (jsToUint32(floatValueValue(r)) & 31)),
        };
      }
      return null;
    case BinaryOperator.ShiftRight:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToInt32(floatValueValue(l)) >> (jsToUint32(floatValueValue(r)) & 31)),
        };
      }
      return null;
    case BinaryOperator.UnsignedShiftRight:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return {
          kind: PrimitiveValueKind.Number,
          value: newFloatValue(jsToUint32(floatValueValue(l)) >>> (jsToUint32(floatValueValue(r)) & 31)),
        };
      }
      return null;
    case BinaryOperator.LessThan:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Boolean, value: floatValueValue(l) < floatValueValue(r) };
      }
      return null;
    case BinaryOperator.LessEqual:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Boolean, value: floatValueValue(l) <= floatValueValue(r) };
      }
      return null;
    case BinaryOperator.GreaterThan:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Boolean, value: floatValueValue(l) > floatValueValue(r) };
      }
      return null;
    case BinaryOperator.GreaterEqual:
      if (lhs.kind === PrimitiveValueKind.Number && rhs.kind === PrimitiveValueKind.Number) {
        const l = lhs.value;
        const r = rhs.value;
        return { kind: PrimitiveValueKind.Boolean, value: floatValueValue(l) >= floatValueValue(r) };
      }
      return null;
    case BinaryOperator.StrictEqual:
      return { kind: PrimitiveValueKind.Boolean, value: jsStrictEqual(lhs, rhs) };
    case BinaryOperator.StrictNotEqual:
      return { kind: PrimitiveValueKind.Boolean, value: !jsStrictEqual(lhs, rhs) };
    case BinaryOperator.Equal:
      return { kind: PrimitiveValueKind.Boolean, value: jsAbstractEqual(lhs, rhs) };
    case BinaryOperator.NotEqual:
      return { kind: PrimitiveValueKind.Boolean, value: !jsAbstractEqual(lhs, rhs) };
    default:
      return null;
  }
}

function jsStrictEqual(lhs: PrimitiveValue, rhs: PrimitiveValue): boolean {
  switch (lhs.kind) {
    case PrimitiveValueKind.Null:
      if (rhs.kind === PrimitiveValueKind.Null) return true;
      break;
    case PrimitiveValueKind.Undefined:
      if (rhs.kind === PrimitiveValueKind.Undefined) return true;
      break;
    case PrimitiveValueKind.Boolean:
      if (rhs.kind === PrimitiveValueKind.Boolean) return lhs.value === rhs.value;
      break;
    case PrimitiveValueKind.Number:
      if (rhs.kind === PrimitiveValueKind.Number) {
        const a = lhs.value;
        const b = rhs.value;
        const av = floatValueValue(a);
        const bv = floatValueValue(b);
        // NaN !== NaN in JS
        if (!rawEquals(av, av) || !rawEquals(bv, bv)) return false;
        return av === bv;
      }
      break;
    case PrimitiveValueKind.String:
      if (rhs.kind === PrimitiveValueKind.String) return jsStringEq(lhs.value, rhs.value);
      break;
  }
  // Different types => false
  return false;
}

/**
 * Convert a string to a number using JS `ToNumber` semantics.
 * In JS: `""` → 0, `" "` → 0, `" 42 "` → 42, `"0x1A"` → 26, `"Infinity"` → Infinity.
 */
function jsToNumber(s: Bytes): number {
  if (!isUtf8(s)) return floatOf(0x7ff8000000000000n);
  const s2 = latin1(s);
  const trimmed = trimmedText(s2);
  if (trimmed === "") return 0;
  if (trimmed === "Infinity" || trimmed === "+Infinity") return floatOf(0x7ff0000000000000n);
  if (trimmed === "-Infinity") return floatOf(0xfff0000000000000n);
  // Handle hex literals (0x/0X)
  if (trimmed.startsWith("0x") || trimmed.startsWith("0X")) {
    const v = parseU64(trimmed.slice(2), 16);
    if (v !== null) return Number(v);
    return floatOf(0x7ff8000000000000n);
  }
  // Handle octal literals (0o/0O)
  if (trimmed.startsWith("0o") || trimmed.startsWith("0O")) {
    const v = parseU64(trimmed.slice(2), 8);
    if (v !== null) return Number(v);
    return floatOf(0x7ff8000000000000n);
  }
  // Handle binary literals (0b/0B)
  if (trimmed.startsWith("0b") || trimmed.startsWith("0B")) {
    const v = parseU64(trimmed.slice(2), 2);
    if (v !== null) return Number(v);
    return floatOf(0x7ff8000000000000n);
  }
  return floatIn(trimmed) ?? floatOf(0x7ff8000000000000n);
}

function jsAbstractEqual(lhs: PrimitiveValue, rhs: PrimitiveValue): boolean {
  let n: FloatValue;
  let s: Pinned<EString>;
  arm: {
    switch (lhs.kind) {
      case PrimitiveValueKind.Null:
        if (rhs.kind === PrimitiveValueKind.Null) return true;
        if (rhs.kind === PrimitiveValueKind.Undefined) return true;
        break;
      case PrimitiveValueKind.Undefined:
        if (rhs.kind === PrimitiveValueKind.Undefined) return true;
        if (rhs.kind === PrimitiveValueKind.Null) return true;
        break;
      case PrimitiveValueKind.Boolean: {
        if (rhs.kind === PrimitiveValueKind.Boolean) return lhs.value === rhs.value;
        const num = lhs.value ? 1 : 0;
        return jsAbstractEqual({ kind: PrimitiveValueKind.Number, value: newFloatValue(num) }, rhs);
      }
      case PrimitiveValueKind.Number:
        if (rhs.kind === PrimitiveValueKind.Number) {
          const a = lhs.value;
          const b = rhs.value;
          const av = floatValueValue(a);
          const bv = floatValueValue(b);
          if (!rawEquals(av, av) || !rawEquals(bv, bv)) return false;
          return av === bv;
        }
        if (rhs.kind === PrimitiveValueKind.String) {
          const lhsN = lhs.value;
          const rhsS = rhs.value;
          n = lhsN;
          s = rhsS;
          break arm;
        }
        break;
      case PrimitiveValueKind.String:
        if (rhs.kind === PrimitiveValueKind.String) return jsStringEq(lhs.value, rhs.value);
        if (rhs.kind === PrimitiveValueKind.Number) {
          const lhsS = lhs.value;
          n = rhs.value;
          s = lhsS;
          break arm;
        }
        break;
    }
    if (rhs.kind === PrimitiveValueKind.Boolean) {
      const num = rhs.value ? 1 : 0;
      return jsAbstractEqual(lhs, { kind: PrimitiveValueKind.Number, value: newFloatValue(num) });
    }
    // null/undefined vs number/string => false
    return false;
  }
  // Cross-type coercions for primitives
  // String is coerced to number using JS ToNumber semantics.
  // Non-ASCII content (UTF-16 storage) cannot be numeric → NaN.
  const bytes = jsStringAsBytes(s);
  const sv = bytes !== null ? jsToNumber(bytes) : floatOf(0x7ff8000000000000n);
  const nv = floatValueValue(n);
  if (!rawEquals(nv, nv) || !rawEquals(sv, sv)) return false;
  return nv === sv;
}

/** ECMAScript ToInt32: convert f64 to i32 with modular (wrapping) semantics. */
function jsToInt32(n: number): i32 {
  "use inline";
  if (!rawEquals(n, n) || numberIsInfinite(+n) || n === 0) return 0;
  // Truncate, then wrap to 32 bits
  const int64: i64 = i64OfFloat(Math.trunc(+n)) & 0xffffffffn;
  // Reinterpret as signed i32
  if (int64 >= 0x80000000n) return int(int64) | 0;
  return int(int64 & 0xffffffffn) | 0;
}

/** ECMAScript ToUint32: convert f64 to u32 with modular (wrapping) semantics. */
function jsToUint32(n: number): u32 {
  return jsToInt32(n) >>> 0;
}

// From src/react_compiler/optimization/constant_propagation.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
