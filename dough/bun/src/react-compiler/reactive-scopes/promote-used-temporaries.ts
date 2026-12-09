"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { type Aim, Ptr, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Records, sortRecords } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecCopied } from "../../../rust/vec.ts";
import { int } from "dough";
import "../../model/rustc-hash.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import { invariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  ArrayElementKind,
  type BasicBlock,
  type DeclarationId,
  type FunctionId,
  type IdentifierId,
  IdentifierNameKind,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  JsxAttributeKind,
  JsxTagKind,
  type LValue,
  ObjectPropertyOrSpreadKind,
  type OfIdentifierId,
  type ParamPattern,
  ParamPatternKind,
  type Place,
  type ScopeId,
  isPrimitiveType,
  paramPatternPlace,
} from "../hir/index.ts";
import {
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveStatement,
  ReactiveStatementKind,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import { eachInstructionValueOperand, eachInstructionValueOperandIds, operands, patternOperands } from "../hir/visitors.ts";

class ToStatementsOfInterState extends Ptr<Statements> {
  constructor(private readonly it: Pinned<InterState>) {
    super();
  }

  get(): Statements {
    return this.it.statements;
  }

  set(x: Statements): void {
    this.it.statements = x;
  }
}

class State implements Value {
  constructor(
    readonly tags: Inline<Pinned<IdBitSet<DeclarationId>>>,
    readonly promoted: Inline<Pinned<IdBitSet<DeclarationId>>>,
    readonly pruned: Inline<Pinned<IdMap<DeclarationId, Pinned<PrunedInfo>, Records<PrunedInfo>>>>,
    /** `promoteIdentifier` was asked for one that has a name. */
    public hasPromotedAVariable: boolean,
  ) {}
}

class PrunedInfo implements Value {
  constructor(
    readonly activeScopes: Inline<Pinned<Vec<ScopeId>>>,
    public usedOutsideScope: boolean,
  ) {}

  moved(): PrunedInfo {
    return new PrunedInfo(this.activeScopes.moved(), this.usedOutsideScope);
  }

  become(this: Pinned<PrunedInfo>, other: PrunedInfo): void {
    this.activeScopes.become(other.activeScopes);
    this.usedOutsideScope = other.usedOutsideScope;
  }

  swapWith(this: Pinned<PrunedInfo>, other: Pinned<PrunedInfo>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

/**
 * Promotes temporary (unnamed) identifiers used in scopes to named identifiers.
 * TS: `promoteUsedTemporaries`
 */
export function promoteUsedTemporaries(
  func: Pinned<ReactiveFunction>,
  env: Pinned<Environment>,
  inlineMacroOperands: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
): void {
  const state = pinned(
    new State(/* tags */ IdBitSet.new(), /* promoted */ IdBitSet.new(), /* pruned */ IdMap.new_2(), /* hasPromotedAVariable */ false),
  );
  // Phase 1: collect promotable temporaries (jsx tags, pruned scope usage)
  const activeScopes = pinned(new Vec<u32>());
  collectPromotableBlock(func.body, state, activeScopes, env);
  // Promote params
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const identifier = env.identifiers.room[place.identifier];
    if (identifier.name === null) promoteIdentifier(place.identifier, state, env);
  }
  // Phase 2: promote identifiers used in scopes
  promoteTemporariesBlock(func.body, state, env);
  // Phase 3: promote interposed temporaries
  const consts = pinned(IdBitSet.new<IdentifierId>());
  const globals = pinned(IdBitSet.new<IdentifierId>());
  for (const param of func.params.all()) {
    if (param.kind === ParamPatternKind.Place) consts.insert(param.value.identifier);
    else consts.insert(param.value.place.identifier);
  }
  const interState = pinned(InterState.new(inlineMacroOperands));
  promoteInterposedBlock(func.body, state, interState, consts, globals, env);
  // Phase 4: promote all instances of promoted declaration IDs
  promoteAllInstancesParams(func, state, env);
  promoteAllInstancesBlock(func.body, state, env);
  invariant(!state.hasPromotedAVariable, "promoteTemporary: Expected to be called only for temporary variables");
}

function collectPromotableBlock(
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<State>,
  activeScopes: Pinned<Vec<ScopeId>>,
  env: Pinned<Environment>,
): void {
  if (!env.hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        collectPromotableInstruction(instr, state, activeScopes, env);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        const scopeId = scope.scope;
        activeScopes.push(scopeId);
        collectPromotableBlock(scope.instructions, state, activeScopes, env);
        if (activeScopes.length > 0) activeScopes.pop();
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        const scopeData = env.scopes.room[scope.scope];
        const reactiveScopeDeclarations = scopeData.declarations.all();
        for (const [, decl] of reactiveScopeDeclarations) {
          const identifier = env.identifiers.room[decl.identifier];
          state.pruned.insert_2<Pinned<PrunedInfo>>(identifier.declarationId, new PrunedInfo(activeScopes.clone(), false));
        }
        collectPromotableBlock(scope.instructions, state, activeScopes, env);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        collectPromotableTerminal(terminal, state, activeScopes, env);
        break;
      }
    }
  }
}

function collectPromotablePlace(
  place: Pinned<Place>,
  state: Pinned<State>,
  activeScopes: Lasting<ScopeId[]>,
  env: Pinned<Environment>,
): void {
  if (activeScopes.length !== 0) {
    const identifier = env.identifiers.room[place.identifier];
    const pruned = state.pruned.getMut(identifier.declarationId);
    if (pruned !== null) {
      if (activeScopes.length > 0) {
        const last = activeScopes[activeScopes.length - 1];
        if (!pruned.activeScopes.all().includes(last)) pruned.usedOutsideScope = true;
      }
    }
  }
}

function collectPromotableInstruction(
  instr: Pinned<ReactiveInstruction>,
  state: Pinned<State>,
  activeScopes: Pinned<Vec<ScopeId>>,
  env: Pinned<Environment>,
): void {
  collectPromotableValue(instr.value, state, activeScopes, env);
}

function collectPromotableValue(
  value: ReactiveValue,
  state: Pinned<State>,
  activeScopes: Pinned<Vec<ScopeId>>,
  env: Pinned<Environment>,
): void {
  if (!env.hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.Instruction: {
      const instrValue = value.value;
      // Visit operands
      const iterator = pinned(operands(instrValue, env.functions.all()));
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        collectPromotablePlace(place, state, activeScopes.all(), env);
      }
      // Check for JSX tag
      if (instrValue.kind === InstructionValueKind.JsxExpression && instrValue.tag.kind === JsxTagKind.Place) {
        const place = instrValue.tag.value;
        const identifier = env.identifiers.room[place.identifier];
        state.tags.insert(identifier.declarationId);
        return;
      }
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      for (const instruction of instructions.all()) collectPromotableInstruction(instruction, state, activeScopes, env);
      collectPromotableValue(inner.value, state, activeScopes, env);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      collectPromotableValue(test.value, state, activeScopes, env);
      collectPromotableValue(consequent.value, state, activeScopes, env);
      collectPromotableValue(alternate.value, state, activeScopes, env);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      collectPromotableValue(left.value, state, activeScopes, env);
      collectPromotableValue(right.value, state, activeScopes, env);
      return;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      collectPromotableValue(inner.value, state, activeScopes, env);
      return;
    }
  }
}

function collectPromotableTerminal(
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<State>,
  activeScopes: Pinned<Vec<ScopeId>>,
  env: Pinned<Environment>,
): void {
  const terminal = stmt.terminal;
  let place: Pinned<Place>;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      return;
    case ReactiveTerminalKind.Return:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.Throw:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock } = terminal;
      collectPromotableValue(init, state, activeScopes, env);
      collectPromotableValue(test, state, activeScopes, env);
      collectPromotableBlock(loopBlock, state, activeScopes, env);
      if (update !== null) {
        collectPromotableValue(update, state, activeScopes, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock } = terminal;
      collectPromotableValue(init, state, activeScopes, env);
      collectPromotableValue(test, state, activeScopes, env);
      collectPromotableBlock(loopBlock, state, activeScopes, env);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      collectPromotableValue(init, state, activeScopes, env);
      collectPromotableBlock(loopBlock, state, activeScopes, env);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test } = terminal;
      collectPromotableBlock(loopBlock, state, activeScopes, env);
      collectPromotableValue(test, state, activeScopes, env);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      collectPromotableValue(test, state, activeScopes, env);
      collectPromotableBlock(loopBlock, state, activeScopes, env);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent, alternate } = terminal;
      collectPromotablePlace(test, state, activeScopes.all(), env);
      collectPromotableBlock(consequent, state, activeScopes, env);
      if (alternate !== null) {
        collectPromotableBlock(alternate, state, activeScopes, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases } = terminal;
      collectPromotablePlace(test, state, activeScopes.all(), env);
      for (const case2 of cases.all()) {
        const t = case2.test;
        if (t !== null) collectPromotablePlace(t, state, activeScopes.all(), env);
        const block = case2.block;
        if (block !== null) collectPromotableBlock(block, state, activeScopes, env);
      }
      return;
    }
    case ReactiveTerminalKind.Label:
      collectPromotableBlock(terminal.block, state, activeScopes, env);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler } = terminal;
      collectPromotableBlock(block, state, activeScopes, env);
      if (handlerBinding !== null) collectPromotablePlace(handlerBinding, state, activeScopes.all(), env);
      collectPromotableBlock(handler, state, activeScopes, env);
      return;
    }
  }
  collectPromotablePlace(place, state, activeScopes.all(), env);
}

function promoteTemporariesBlock(block: Pinned<Vec<ReactiveStatement>>, state: Pinned<State>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        promoteTemporariesValue(instr.value, state, env);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        const scopeId = scope.scope;
        const scopeData = env.scopes.room[scopeId];
        // Collect all IDs to promote first
        const idsToCheck = pinned(new Vec<u32>());
        for (const dependency of scopeData.dependencies.all()) idsToCheck.push(dependency.identifier);
        const reactiveScopeDeclarations = scopeData.declarations.all();
        for (const [, d] of reactiveScopeDeclarations) idsToCheck.push(d.identifier);
        for (const id of idsToCheck.all()) {
          const identifier = env.identifiers.room[id];
          if (identifier.name === null) promoteIdentifier(id, state, env);
        }
        promoteTemporariesBlock(scope.instructions, state, env);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        const scopeId = scope.scope;
        const scopeData = env.scopes.room[scopeId];
        const reactiveScopeDeclarations = scopeData.declarations.all();
        const decls = pinned(new Vec<[u32, u32]>());
        decls.reserve(reactiveScopeDeclarations.length);
        for (const [, d] of reactiveScopeDeclarations) {
          const identifier = env.identifiers.room[d.identifier];
          decls.push([d.identifier, identifier.declarationId]);
        }
        const all = decls.all();
        for (const [id, declId] of all) {
          const identifier = env.identifiers.room[id];
          if (identifier.name === null) {
            const pruned = state.pruned.get(declId);
            if (pruned !== null) {
              if (pruned.usedOutsideScope) promoteIdentifier(id, state, env);
            }
          }
        }
        promoteTemporariesBlock(scope.instructions, state, env);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        promoteTemporariesTerminal(terminal, state, env);
        break;
      }
    }
  }
}

function promoteTemporariesValue(value: ReactiveValue, state: Pinned<State>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.Instruction: {
      const instrValue = value.value;
      // Visit inner functions: promote params and recurse into nested functions
      // TS: visitHirFunction(value.loweredFunc.func, state)
      if (instrValue.kind === InstructionValueKind.FunctionExpression || instrValue.kind === InstructionValueKind.ObjectMethod) {
        visitHirFunctionForPromotion(instrValue.loweredFunc.func, state, env);
        return;
      }
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      for (const instruction of instructions.all()) promoteTemporariesValue(instruction.value, state, env);
      promoteTemporariesValue(inner.value, state, env);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      promoteTemporariesValue(test.value, state, env);
      promoteTemporariesValue(consequent.value, state, env);
      promoteTemporariesValue(alternate.value, state, env);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      promoteTemporariesValue(left.value, state, env);
      promoteTemporariesValue(right.value, state, env);
      return;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      promoteTemporariesValue(inner.value, state, env);
      return;
    }
  }
}

function promoteTemporariesTerminal(stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<State>, env: Pinned<Environment>): void {
  const terminal = stmt.terminal;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
    case ReactiveTerminalKind.Return:
    case ReactiveTerminalKind.Throw:
      return;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock } = terminal;
      promoteTemporariesValue(init, state, env);
      promoteTemporariesValue(test, state, env);
      promoteTemporariesBlock(loopBlock, state, env);
      if (update !== null) {
        promoteTemporariesValue(update, state, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock } = terminal;
      promoteTemporariesValue(init, state, env);
      promoteTemporariesValue(test, state, env);
      promoteTemporariesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      promoteTemporariesValue(init, state, env);
      promoteTemporariesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test } = terminal;
      promoteTemporariesBlock(loopBlock, state, env);
      promoteTemporariesValue(test, state, env);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      promoteTemporariesValue(test, state, env);
      promoteTemporariesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { consequent, alternate } = terminal;
      promoteTemporariesBlock(consequent, state, env);
      if (alternate !== null) {
        promoteTemporariesBlock(alternate, state, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch:
      for (const case2 of terminal.cases.all()) {
        const block = case2.block;
        if (block !== null) promoteTemporariesBlock(block, state, env);
      }
      return;
    case ReactiveTerminalKind.Label:
      promoteTemporariesBlock(terminal.block, state, env);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handler } = terminal;
      promoteTemporariesBlock(block, state, env);
      promoteTemporariesBlock(handler, state, env);
      return;
    }
  }
}

/**
 * Promotes params and recursively visits nested functions for param promotion.
 * Specialized version of the TS `visitHirFunction` pattern for the PromoteTemporaries
 * phase — only promotes unnamed params and recurses into nested functions.
 * Other `visitHirFunction` behaviors (visitPlace on terminal operands, visitInstruction
 * on all instructions) are no-ops for this phase and are intentionally omitted.
 */
function visitHirFunctionForPromotion(funcId: FunctionId, state: Pinned<State>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  // Promote params of this function
  const func = env.functions.room[funcId];
  const paramIds = mappedList<ParamPattern, u32>(func.params.all(), item => paramPatternPlace(item).identifier);
  for (const id of paramIds.all()) {
    const identifier = env.identifiers.room[id];
    if (identifier.name === null) promoteIdentifier(id, state, env);
  }
  // Find nested FunctionExpression/ObjectMethod in body instructions
  const envFunc = env.functions.room[funcId];
  const nested = pinned(new Vec<u32>());
  const keys = envFunc.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = envFunc.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = envFunc.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        nested.push(x.loweredFunc.func);
      }
    }
  }
  for (const nestedId of nested.all()) visitHirFunctionForPromotion(nestedId, state, env);
}

function effectCmp(self: Effect, other: Effect): int {
  return orderOf(self, other);
}

/** Two evaluations conflict when one writes state and the other reads or writes it. */
const enum Effect {
  None,
  Read,
  Write,
}

class Temporary implements Value {
  constructor(
    readonly position: u32,
    readonly effect: Effect,
  ) {}
}

/** Positions of the last statement that reads and of the last statement that writes. */
class Statements implements Value {
  constructor(
    readonly read: u32,
    readonly write: u32,
  ) {}

  withRead(value: u32): Statements {
    "use inline";
    return new Statements(value, this.write);
  }

  withWrite(value: u32): Statements {
    "use inline";
    return new Statements(this.read, value);
  }

  static default(): Statements {
    return new Statements(0, 0);
  }
}

/** Not in upstream: a use promotes a temporary when a statement after its definition conflicts. */
class InterState implements Value {
  constructor(
    /** By declaration, as in codegen: a value block result has another identifier at its use. */
    readonly temporaries: Inline<Pinned<IdMap<DeclarationId, Temporary>>>,
    public position: u32,
    public statements: Statements,
    /** Statements that print in place inside the value block being visited. They count only there. */
    public valueBlockStatements: Statements | null,
    /** fbt wants these inside the macro call: they stay inline and their operands get the names. */
    readonly inlineMacroOperands: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
    readonly operandsOfMacroOperands: Inline<Pinned<IdMap<DeclarationId, Pinned<Records<Place>>>>>,
  ) {}

  static new(inlineMacroOperands: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>): InterState {
    "use inline";
    return new InterState(
      /* temporaries */ IdMap.new(),
      /* position */ 0,
      Statements.default(),
      /* valueBlockStatements */ null,
      inlineMacroOperands,
      /* operandsOfMacroOperands */ IdMap.new(),
    );
  }

  temporary(this: Pinned<InterState>, id: DeclarationId, effect: Effect): void {
    this.position = (this.position + 1) >>> 0;
    this.temporaries.insert(id, new Temporary(this.position, effect));
  }

  statement(this: Pinned<InterState>, effect: Effect): void {
    this.position = (this.position + 1) >>> 0;
    const valueBlockStatements = this.valueBlockStatements;
    const statements: Aim<Statements> =
      valueBlockStatements !== null
        ? new ToPlace<Statements>(
            () => valueBlockStatements,
            statements2 => {
              this.valueBlockStatements = statements2;
            },
          )
        : new ToStatementsOfInterState(this);
    switch (effect) {
      case Effect.None:
        return;
      case Effect.Read:
        aim<Statements>(statements, aimed<Statements>(statements).withRead(this.position));
        return;
      default:
        aim<Statements>(statements, aimed<Statements>(statements).withWrite(this.position));
        return;
    }
  }

  promoted(this: Pinned<InterState>, temporary: Temporary): void {
    switch (temporary.effect) {
      case Effect.None:
        return;
      case Effect.Read:
        this.statements = this.statements.withRead(Math.max(this.statements.read, temporary.position));
        return;
      default:
        this.statements = this.statements.withWrite(Math.max(this.statements.write, temporary.position));
        return;
    }
  }

  conflicts(this: Pinned<InterState>, temporary: Temporary): boolean {
    const inValueBlock = this.valueBlockStatements ?? Statements.default();
    const read = Math.max(this.statements.read, inValueBlock.read);
    const write = Math.max(this.statements.write, inValueBlock.write);
    switch (temporary.effect) {
      case Effect.None:
        return false;
      case Effect.Read:
        return write > temporary.position;
      default:
        return Math.max(read, write) > temporary.position;
    }
  }

  enterValueBlock(this: Pinned<InterState>): Statements | null {
    "use inline";
    const outer = this.valueBlockStatements;
    this.valueBlockStatements = outer ?? Statements.default();
    return outer;
  }

  exitValueBlock(this: Pinned<InterState>, outer: Statements | null): void {
    this.valueBlockStatements = outer;
  }
}

function promoteInterposedBlock(
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): void {
  if (!env.hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        promoteInterposedInstruction(instr, state, interState, consts, globals, env);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        // The memo block compares its dependencies first, and what writes must not print in it: it may not run.
        interState.statement(Effect.Read);
        promoteInterposedBlock(scope.instructions, state, interState, consts, globals, env);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        promoteInterposedBlock(scope.instructions, state, interState, consts, globals, env);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        promoteInterposedTerminal(terminal, state, interState, consts, globals, env);
        break;
      }
    }
  }
}

/** The temporary that prints in place of `place`, if it has no name yet. */
function inlineTemporary(
  place: Pinned<Place>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  env: Pinned<Environment>,
): Temporary | null {
  const identifier = env.identifiers.room[place.identifier];
  if (identifier.name !== null || state.promoted.contains(identifier.declarationId)) return null;
  return interState.temporaries.get(identifier.declarationId);
}

/** Returns the effect that the place adds to the expression that uses it. */
function promoteInterposedPlace(
  place: Pinned<Place>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): Effect {
  const temporary = inlineTemporary(place, state, interState, env);
  if (temporary === null) return Effect.None;
  if (!interState.conflicts(temporary) || consts.contains(place.identifier)) return temporary.effect;
  if (interState.inlineMacroOperands.find(place.identifier) !== null) {
    const declarationId = env.identifiers.room[place.identifier].declarationId;
    const operands = interState.operandsOfMacroOperands.swapRemove(declarationId);
    if (operands !== null) promoteInterposedOperands(operands, state, interState, consts, env);
    return temporary.effect;
  }
  promoteIdentifier(place.identifier, state, env);
  interState.promoted(temporary);
  return Effect.None;
}

/** Last defined first: a promoted operand becomes a statement ahead of the earlier operands. */
function promoteInterposedOperands(
  operands: Pinned<Records<Place>>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): Effect {
  if (!env.hasStack()) return Effect.None;
  sortRecords(operands.room, 0, operands.length, (x, y) => {
    const declarationId = env.identifiers.room[x.identifier].declarationId;
    const temporary = interState.temporaries.get(declarationId);
    const envDeclarationId = env.identifiers.room[y.identifier].declarationId;
    const interStateTemporary = interState.temporaries.get(envDeclarationId);
    return orderOfOptions(
      interStateTemporary !== null ? interStateTemporary.position : null,
      temporary !== null ? temporary.position : null,
      (x, y) => orderOf(x, y),
    );
  });
  let effect = Effect.None;
  for (const operand of operands.all()) {
    const promoteUsedTemporariesEffect = promoteInterposedPlace(operand, state, interState, consts, env);
    effect = effectCmp(promoteUsedTemporariesEffect, effect) < 0 ? effect : promoteUsedTemporariesEffect;
  }
  return effect;
}

/** A const cannot change between being loaded and being used. */
function isReassignable(id: IdentifierId, consts: Pinned<IdBitSet<IdentifierId>>, env: Pinned<Environment>): boolean {
  const identifier = env.identifiers.room[id];
  const name = identifier.name;
  return name !== null && name.kind === IdentifierNameKind.Named && !consts.contains(id);
}

/** The effect of the instruction itself, without the operands that print inside it. */
function instructionEffect(
  iv: InstructionValue,
  operands: Lasting<Place[]>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): Effect {
  let lvalue: Pinned<LValue>;
  let place: Pinned<Place>;
  let object: Pinned<Place>;
  arm3: {
    arm2: {
      arm: {
        switch (iv.kind) {
          case InstructionValueKind.CallExpression:
          case InstructionValueKind.MethodCall:
          case InstructionValueKind.NewExpression:
          case InstructionValueKind.TaggedTemplateExpression:
          case InstructionValueKind.Await:
          case InstructionValueKind.GetIterator:
          case InstructionValueKind.IteratorNext:
          case InstructionValueKind.NextPropertyOf:
          case InstructionValueKind.PropertyStore:
          case InstructionValueKind.PropertyDelete:
          case InstructionValueKind.ComputedStore:
          case InstructionValueKind.ComputedDelete:
          case InstructionValueKind.PostfixUpdate:
          case InstructionValueKind.PrefixUpdate:
          case InstructionValueKind.StoreGlobal:
          case InstructionValueKind.Destructure:
            // An array pattern runs an iterator, and an object pattern can run a getter.
            return Effect.Write;
          case InstructionValueKind.StoreLocal:
            lvalue = iv.lvalue;
            break arm;
          case InstructionValueKind.StoreContext:
            lvalue = iv.lvalue;
            break arm;
          case InstructionValueKind.LoadLocal:
            place = iv.place;
            break arm2;
          case InstructionValueKind.LoadContext:
            place = iv.place;
            break arm2;
          case InstructionValueKind.PropertyLoad:
            object = iv.object;
            break arm3;
          case InstructionValueKind.ComputedLoad:
            object = iv.object;
            break arm3;
          case InstructionValueKind.BinaryExpression:
          case InstructionValueKind.UnaryExpression:
          case InstructionValueKind.TemplateLiteral:
            if (
              operands.some(x => {
                // An operator converts an operand that is an object, and `in` looks into one.
                const identifier = env.identifiers.room[x.identifier];
                return !isPrimitiveType(env.types.room[identifier.type_]);
              })
            ) {
              return Effect.Read;
            }
            break;
          case InstructionValueKind.ArrayExpression:
            if (iv.elements.all().some(x => x.kind === ArrayElementKind.Spread)) return Effect.Read;
            break;
          case InstructionValueKind.ObjectExpression:
            if (
              iv.properties.all().some(x => {
                return x.kind === ObjectPropertyOrSpreadKind.Spread;
              })
            ) {
              return Effect.Read;
            }
            break;
          case InstructionValueKind.JsxExpression:
            if (
              iv.props.all().some(x => {
                return x.kind === JsxAttributeKind.SpreadAttribute;
              })
            ) {
              return Effect.Read;
            }
            break;
        }
        return Effect.None;
      }
      // A declaration writes a variable that nothing before it can read.
      if (lvalue.kind === InstructionKind.Reassign) return Effect.Write;
      return Effect.None;
    }
    if (isReassignable(place.identifier, consts, env)) return Effect.Read;
    return Effect.None;
  }
  if (globals.contains(object.identifier)) return Effect.None;
  return Effect.Read;
}

/** Returns the effect of the expression that the instruction prints as. */
function promoteInterposedInstruction(
  instr: Pinned<ReactiveInstruction>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): Effect {
  // Codegen prints nothing for these, so they do not evaluate their operands.
  const x = instr.value;
  if (
    x.kind === ReactiveValueKind.Instruction &&
    (x.value.kind === InstructionValueKind.StartMemoize || x.value.kind === InstructionValueKind.FinishMemoize)
  )
    return Effect.None;
  let effect: Effect;
  if (x.kind === ReactiveValueKind.Instruction) {
    const iv = x.value;
    matched: {
      let lvalue: Pinned<LValue>;
      let object: Pinned<Place>;
      arm2: {
        switch (iv.kind) {
          case InstructionValueKind.StoreContext:
            lvalue = iv.lvalue;
            break;
          case InstructionValueKind.StoreLocal:
            lvalue = iv.lvalue;
            break;
          case InstructionValueKind.DeclareContext:
            lvalue = iv.lvalue;
            break;
          case InstructionValueKind.DeclareLocal:
            lvalue = iv.lvalue;
            break;
          case InstructionValueKind.Destructure: {
            const lvalue = iv.lvalue;
            if (lvalue.kind === InstructionKind.Const || (lvalue.kind as InstructionKind) === InstructionKind.HoistedConst) {
              const iterator = pinned(patternOperands(lvalue.pattern));
              for (let operand = iterator.next(); operand !== null; operand = iterator.next()) consts.insert(operand.identifier);
            }
            break matched;
          }
          case InstructionValueKind.MethodCall:
            // Treat property of method call as constlike so we don't promote it.
            consts.insert(iv.property.identifier);
            break matched;
          case InstructionValueKind.PropertyLoad:
            object = iv.object;
            break arm2;
          case InstructionValueKind.ComputedLoad:
            object = iv.object;
            break arm2;
          case InstructionValueKind.LoadGlobal: {
            const lvalue = instr.lvalue;
            if (lvalue !== null) globals.insert(lvalue.identifier);
            break matched;
          }
          default:
            break matched;
        }
        if (lvalue.kind === InstructionKind.Const || (lvalue.kind as InstructionKind) === InstructionKind.HoistedConst)
          consts.insert(lvalue.place.identifier);
        break matched;
      }
      const instrLvalue = instr.lvalue;
      if (instrLvalue !== null) {
        if (globals.contains(object.identifier)) globals.insert(instrLvalue.identifier);
      }
    }
    effect = promoteInterposedValue(instr.value, state, interState, consts, globals, env);
  } else {
    const outer = interState.enterValueBlock();
    const effect2 = promoteInterposedValue(instr.value, state, interState, consts, globals, env);
    interState.exitValueBlock(outer);
    effect = effect2;
  }
  const lvalue = instr.lvalue;
  let temporary: DeclarationId | null;
  if (lvalue !== null) {
    const identifier = env.identifiers.room[lvalue.identifier];
    temporary = identifier.name === null && !state.promoted.contains(identifier.declarationId) ? identifier.declarationId : null;
  } else {
    temporary = null;
  }
  if (temporary !== null) {
    const lvalue = instr.lvalue;
    const x = instr.value;
    if (lvalue !== null && x.kind === ReactiveValueKind.Instruction) {
      const iv = x.value;
      if (interState.inlineMacroOperands.has(lvalue.identifier))
        interState.operandsOfMacroOperands.insert(temporary, eachInstructionValueOperand(iv, env));
    }
    interState.temporary(temporary, effect);
  } else {
    // With no lvalue, or a named one, codegen emits this instruction as a statement.
    interState.statement(effect);
  }
  return effect;
}

/** Returns the effect of the expression that the value prints as. */
function promoteInterposedValue(
  value: ReactiveValue,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): Effect {
  if (!env.hasStack()) return Effect.None;
  switch (value.kind) {
    case ReactiveValueKind.Instruction: {
      const iv = value.value;
      const operands = pinned(eachInstructionValueOperand(iv, env));
      const other = instructionEffect(iv, operands.all(), consts, globals, env);
      const promoteUsedTemporariesEffect = promoteInterposedOperands(operands, state, interState, consts, env);
      return effectCmp(promoteUsedTemporariesEffect, other) < 0 ? other : promoteUsedTemporariesEffect;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      let effect = Effect.None;
      for (const instruction of instructions.all()) {
        const promoteUsedTemporariesEffect = promoteInterposedInstruction(instruction, state, interState, consts, globals, env);
        effect = effectCmp(promoteUsedTemporariesEffect, effect) < 0 ? effect : promoteUsedTemporariesEffect;
      }
      const promoteUsedTemporariesEffect = promoteInterposedValue(inner.value, state, interState, consts, globals, env);
      return effectCmp(promoteUsedTemporariesEffect, effect) < 0 ? effect : promoteUsedTemporariesEffect;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      const test2 = promoteInterposedValue(test.value, state, interState, consts, globals, env);
      const consequent2 = promoteInterposedValue(consequent.value, state, interState, consts, globals, env);
      const alternate2 = promoteInterposedValue(alternate.value, state, interState, consts, globals, env);
      const other = effectCmp(consequent2, test2) < 0 ? test2 : consequent2;
      return effectCmp(alternate2, other) < 0 ? other : alternate2;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      const left2 = promoteInterposedValue(left.value, state, interState, consts, globals, env);
      const right2 = promoteInterposedValue(right.value, state, interState, consts, globals, env);
      return effectCmp(right2, left2) < 0 ? left2 : right2;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      return promoteInterposedValue(inner.value, state, interState, consts, globals, env);
    }
  }
  unreachable();
}

/** The value of a terminal prints as part of the statement of that terminal. */
function promoteInterposedTerminalValue(
  value: ReactiveValue,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): void {
  const outer = interState.enterValueBlock();
  const effect = promoteInterposedValue(value, state, interState, consts, globals, env);
  interState.exitValueBlock(outer);
  interState.statement(effect);
}

function promoteInterposedTerminalPlace(
  place: Pinned<Place>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): void {
  "use inline";
  const effect = promoteInterposedPlace(place, state, interState, consts, env);
  interState.statement(effect);
}

function promoteInterposedTerminal(
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<State>,
  interState: Pinned<InterState>,
  consts: Pinned<IdBitSet<IdentifierId>>,
  globals: Pinned<IdBitSet<IdentifierId>>,
  env: Pinned<Environment>,
): void {
  const terminal = stmt.terminal;
  let place: Pinned<Place>;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      return;
    case ReactiveTerminalKind.Return:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.Throw:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock } = terminal;
      promoteInterposedTerminalValue(init, state, interState, consts, globals, env);
      promoteInterposedTerminalValue(test, state, interState, consts, globals, env);
      promoteInterposedBlock(loopBlock, state, interState, consts, globals, env);
      if (update !== null) {
        promoteInterposedTerminalValue(update, state, interState, consts, globals, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock } = terminal;
      // `for (const item of collection)` prints the collection once, for init and test.
      const outer = interState.enterValueBlock();
      const init2 = promoteInterposedValue(init, state, interState, consts, globals, env);
      const test2 = promoteInterposedValue(test, state, interState, consts, globals, env);
      interState.exitValueBlock(outer);
      interState.statement(effectCmp(test2, init2) < 0 ? init2 : test2);
      promoteInterposedBlock(loopBlock, state, interState, consts, globals, env);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      promoteInterposedTerminalValue(init, state, interState, consts, globals, env);
      promoteInterposedBlock(loopBlock, state, interState, consts, globals, env);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test } = terminal;
      promoteInterposedBlock(loopBlock, state, interState, consts, globals, env);
      promoteInterposedTerminalValue(test, state, interState, consts, globals, env);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      promoteInterposedTerminalValue(test, state, interState, consts, globals, env);
      promoteInterposedBlock(loopBlock, state, interState, consts, globals, env);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent, alternate } = terminal;
      promoteInterposedTerminalPlace(test, state, interState, consts, env);
      promoteInterposedBlock(consequent, state, interState, consts, globals, env);
      if (alternate !== null) {
        promoteInterposedBlock(alternate, state, interState, consts, globals, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases } = terminal;
      // Case tests are lowered before the discriminant and print after it: never name them.
      let effect = promoteInterposedPlace(test, state, interState, consts, env);
      for (const case2 of cases.all()) {
        const t = case2.test;
        if (t !== null) {
          const temporary = inlineTemporary(t, state, interState, env);
          const promoteUsedTemporariesEffect = temporary !== null ? temporary.effect : Effect.None;
          effect = effectCmp(promoteUsedTemporariesEffect, effect) < 0 ? effect : promoteUsedTemporariesEffect;
        }
      }
      interState.statement(effect);
      for (const case2 of cases.all()) {
        const block = case2.block;
        if (block !== null) promoteInterposedBlock(block, state, interState, consts, globals, env);
      }
      return;
    }
    case ReactiveTerminalKind.Label:
      promoteInterposedBlock(terminal.block, state, interState, consts, globals, env);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler } = terminal;
      promoteInterposedBlock(block, state, interState, consts, globals, env);
      if (handlerBinding !== null) promoteInterposedPlace(handlerBinding, state, interState, consts, env);
      promoteInterposedBlock(handler, state, interState, consts, globals, env);
      return;
    }
  }
  promoteInterposedTerminalPlace(place, state, interState, consts, env);
}

function promoteAllInstancesParams(func: Pinned<ReactiveFunction>, state: Pinned<State>, env: Pinned<Environment>): void {
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const identifier = env.identifiers.room[place.identifier];
    if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(place.identifier, state, env);
  }
}

function promoteAllInstancesBlock(block: Pinned<Vec<ReactiveStatement>>, state: Pinned<State>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        promoteAllInstancesInstruction(instr, state, env);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        promoteAllInstancesBlock(scope.instructions, state, env);
        promoteAllInstancesScopeIdentifiers(scope.scope, state, env);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        promoteAllInstancesBlock(scope.instructions, state, env);
        promoteAllInstancesScopeIdentifiers(scope.scope, state, env);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        promoteAllInstancesTerminal(terminal, state, env);
        break;
      }
    }
  }
}

function promoteAllInstancesScopeIdentifiers(scopeId: ScopeId, state: Pinned<State>, env: Pinned<Environment>): void {
  const scopeData = env.scopes.room[scopeId];
  // Collect identifiers to promote
  const all = scopeData.declarations.all();
  const declIds = pinned(new Vec<u32>());
  declIds.reserve(all.length);
  for (const [, d] of all) declIds.push(d.identifier);
  const reactiveScopeDependencys = scopeData.dependencies.all();
  const depIds = pinned(new Vec<u32>());
  depIds.reserve(reactiveScopeDependencys.length);
  for (const reactiveScopeDependency of reactiveScopeDependencys) depIds.push(reactiveScopeDependency.identifier);
  const reassignIds = pinned(vecCopied(scopeData.reassignments.all()));
  for (const id of declIds.all()) {
    const identifier = env.identifiers.room[id];
    if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(id, state, env);
  }
  for (const id of depIds.all()) {
    const identifier = env.identifiers.room[id];
    if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(id, state, env);
  }
  for (const id of reassignIds.all()) {
    const identifier = env.identifiers.room[id];
    if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(id, state, env);
  }
}

function promoteAllInstancesPlace(place: Pinned<Place>, state: Pinned<State>, env: Pinned<Environment>): void {
  promoteAllInstancesId(place.identifier, state, env);
}

function promoteAllInstancesId(id: IdentifierId, state: Pinned<State>, env: Pinned<Environment>): void {
  const identifier = env.identifiers.room[id];
  if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(id, state, env);
}

function promoteAllInstancesInstruction(instr: Pinned<ReactiveInstruction>, state: Pinned<State>, env: Pinned<Environment>): void {
  "use inline";
  const lvalue = instr.lvalue;
  if (lvalue !== null) promoteAllInstancesPlace(lvalue, state, env);
  promoteAllInstancesValue(instr.value, state, env);
}

function promoteAllInstancesValue(value: ReactiveValue, state: Pinned<State>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.Instruction: {
      const iv = value.value;
      for (const id of eachInstructionValueOperandIds(iv, env).all()) promoteAllInstancesId(id, state, env);
      // Visit inner functions
      if (iv.kind === InstructionValueKind.FunctionExpression || iv.kind === InstructionValueKind.ObjectMethod) {
        const funcId = iv.loweredFunc.func;
        const innerFunc = env.functions.room[funcId];
        const paramIds = mappedList<ParamPattern, u32>(innerFunc.params.all(), item => paramPatternPlace(item).identifier);
        for (const id of paramIds.all()) {
          const identifier = env.identifiers.room[id];
          if (identifier.name === null && state.promoted.contains(identifier.declarationId)) promoteIdentifier(id, state, env);
        }
        return;
      }
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      for (const instruction of instructions.all()) promoteAllInstancesInstruction(instruction, state, env);
      promoteAllInstancesValue(inner.value, state, env);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      promoteAllInstancesValue(test.value, state, env);
      promoteAllInstancesValue(consequent.value, state, env);
      promoteAllInstancesValue(alternate.value, state, env);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      promoteAllInstancesValue(left.value, state, env);
      promoteAllInstancesValue(right.value, state, env);
      return;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      promoteAllInstancesValue(inner.value, state, env);
      return;
    }
  }
}

function promoteAllInstancesTerminal(stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<State>, env: Pinned<Environment>): void {
  const terminal = stmt.terminal;
  let place: Pinned<Place>;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      return;
    case ReactiveTerminalKind.Return:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.Throw:
      place = terminal.value;
      break;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock } = terminal;
      promoteAllInstancesValue(init, state, env);
      promoteAllInstancesValue(test, state, env);
      promoteAllInstancesBlock(loopBlock, state, env);
      if (update !== null) {
        promoteAllInstancesValue(update, state, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock } = terminal;
      promoteAllInstancesValue(init, state, env);
      promoteAllInstancesValue(test, state, env);
      promoteAllInstancesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      promoteAllInstancesValue(init, state, env);
      promoteAllInstancesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test } = terminal;
      promoteAllInstancesBlock(loopBlock, state, env);
      promoteAllInstancesValue(test, state, env);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      promoteAllInstancesValue(test, state, env);
      promoteAllInstancesBlock(loopBlock, state, env);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent, alternate } = terminal;
      promoteAllInstancesPlace(test, state, env);
      promoteAllInstancesBlock(consequent, state, env);
      if (alternate !== null) {
        promoteAllInstancesBlock(alternate, state, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases } = terminal;
      promoteAllInstancesPlace(test, state, env);
      for (const case2 of cases.all()) {
        const t = case2.test;
        if (t !== null) promoteAllInstancesPlace(t, state, env);
        const block = case2.block;
        if (block !== null) promoteAllInstancesBlock(block, state, env);
      }
      return;
    }
    case ReactiveTerminalKind.Label:
      promoteAllInstancesBlock(terminal.block, state, env);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler } = terminal;
      promoteAllInstancesBlock(block, state, env);
      if (handlerBinding !== null) promoteAllInstancesPlace(handlerBinding, state, env);
      promoteAllInstancesBlock(handler, state, env);
      return;
    }
  }
  promoteAllInstancesPlace(place, state, env);
}

function promoteIdentifier(identifierId: IdentifierId, state: Pinned<State>, env: Pinned<Environment>): void {
  const identifier = env.identifiers.room[identifierId];
  if (identifier.name !== null) {
    state.hasPromotedAVariable = true;
    return;
  }
  const declId = identifier.declarationId;
  if (state.tags.contains(declId)) env.promoteTemporaryJsxTag(identifierId);
  else env.promoteTemporary(identifierId);
  state.promoted.insert(declId);
}

// From src/react_compiler/reactive_scopes/promote_used_temporaries.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
