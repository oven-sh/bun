"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { at2, with2 } from "../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { Places } from "../../ahead.ts";
import { dataStoreDupeStr } from "../../ast/index.ts";
import { OfBytes3, OfString3 } from "../../common/manuals.ts";
import { ownVisitBlock, ownVisitValue } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { type Environment, OutputMode } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type DeclarationId,
  type EvaluationOrder,
  type FunctionId,
  type IdentifierId,
  type IdentifierName,
  IdentifierNameKind,
  InstructionValueKind,
  type Place,
  identifierNameValue,
  paramPatternPlace,
} from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import { lvalues, operands, terminalOperands } from "../hir/visitors.ts";
import {
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraverseScope,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitTerminal,
  reactiveFunctionVisitorTraverseInstruction_RenameVariablesVisitor2,
  reactiveFunctionVisitorTraverseTerminal_RenameVariablesVisitor2,
  reactiveFunctionVisitorVisitInstruction_RenameVariablesVisitor2,
  traverseValue2,
  visitReactiveFunction,
} from "./visitors.ts";

export class Scopes implements Value {
  constructor(
    readonly seen: Inline<Pinned<IdMap<DeclarationId, IdentifierName>>>,
    readonly stack: Inline<Pinned<Vec<Pinned<HashMap<Bytes, DeclarationId, typeof OfBytes3>>>>>,
    /** For each of `stack`: all `t0`, `t1`, .. below the first number and all `T0`, `T1`, .. below the second are taken. */
    readonly taken: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly globals: Inline<Pinned<HashSet<Bytes, typeof OfBytes3>>>,
    readonly names: Inline<Pinned<HashSet<Bytes, typeof OfBytes3>>>,
  ) {}

  static new(globals: Pinned<HashSet<Bytes, typeof OfBytes3>>): Scopes {
    "use inline";
    return new Scopes(
      /* seen */ IdMap.new(),
      /* stack */ vecOf<Pinned<HashMap<Bytes, DeclarationId, typeof OfBytes3>>>([HashMap.default2(OfBytes3)]),
      /* taken */ vecOf<[u32, u32]>([[0, 0]]),
      globals.moved(),
      /* names */ HashSet.default2(OfBytes3),
    );
  }

  visitIdentifier(this: Pinned<Scopes>, identifierId: IdentifierId, env: Pinned<Environment>): void {
    const identifier = env.identifiers.room[identifierId];
    const name = identifier.name;
    if (name === null) return;
    const originalName = name;
    const declarationId = identifier.declarationId;
    if (this.seen.containsKey(declarationId)) return;
    const originalValue = identifierNameValue(originalName);
    const isPromoted = originalName.kind === IdentifierNameKind.Promoted;
    const isPromotedTemp = isPromoted && startsWithText(originalValue, "#t");
    const isPromotedJsx = isPromoted && startsWithText(originalValue, "#T");
    const name2 = pinned(new Buf(originalValue.length + 4));
    const x = isPromotedTemp || isPromotedJsx;
    let x2: u32;
    if (x) {
      if (this.taken.length === 0) unreachable();
      x2 = at2(this.taken.room[this.taken.length - 1], bitOf(isPromotedJsx));
    } else {
      x2 = 0;
    }
    let id: u32 = x2;
    if (isPromotedTemp || isPromotedJsx) {
      name2.length = 0;
      if (isPromotedTemp) {
        name2.push(ch("t"));
      } else if (isPromotedJsx) {
        name2.push(ch("T"));
      } else {
        name2.add(originalValue);
        name2.push(ch("$"));
      }
      name2.addText(String(id));
      id = (id + 1) >>> 0;
    } else {
      name2.add(originalValue);
    }
    for (;;) {
      if (this.lookup(name2.bytes()) === null) {
        if (!this.globals.has(name2.bytes())) break;
      }
      name2.length = 0;
      if (isPromotedTemp) {
        name2.push(ch("t"));
      } else if (isPromotedJsx) {
        name2.push(ch("T"));
      } else {
        name2.add(originalValue);
        name2.push(ch("$"));
      }
      name2.addText(String(id));
      id = (id + 1) >>> 0;
    }
    if (isPromotedTemp || isPromotedJsx) {
      const last = this.taken.length - 1;
      if (this.taken.length === 0) unreachable();
      const at = bitOf(isPromotedJsx);
      this.taken.room[last] = with2(this.taken.room[last], at, id);
    }
    const stored = dataStoreDupeStr(name2.bytes());
    this.seen.insert(declarationId, { kind: IdentifierNameKind.Named, value: stored });
    const last = this.stack.length - 1;
    if (this.stack.length === 0) unreachable();
    this.stack.room[last].insert(stored, declarationId);
    this.names.insert(stored);
  }

  lookup(this: Pinned<Scopes>, name: Bytes): DeclarationId | null {
    const all = this.stack.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const scope = all[i];
      const id = scope.lookUp(name);
      if (id !== undefined) {
        return id;
      }
    }
    return null;
  }

  enter(this: Pinned<Scopes>): void {
    this.stack.push(HashMap.default2(OfBytes3));
    if (this.taken.length === 0) unreachable();
    this.taken.push(this.taken.room[this.taken.length - 1]);
  }

  leave(this: Pinned<Scopes>): void {
    "use inline";
    if (this.stack.length > 0) this.stack.pop();
    if (this.taken.length > 0) this.taken.pop();
  }
}

export class Visitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  /**
   * Walk an inner HIR function, visiting params, instructions (with lvalues,
   * value-lvalues and operands), and terminal operands, as if each instruction
   * were one of the reactive function.
   * TS: `visitHirFunction`
   * Upstream recurses into a nested function twice, which walks depth `d` 2^d times.
   */
  visitHirFunction(funcId: FunctionId, state: Pinned<Scopes>): void {
    const env = this.env;
    if (!env.hasStack()) return;
    const innerFunc = env.functions.room[funcId];
    for (const param of innerFunc.params.all()) state.visitIdentifier(paramPatternPlace(param).identifier, env);
    for (const block of innerFunc.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
      for (const instrId of block.instructions.all()) {
        const instr = innerFunc.instructions.room[instrId];
        const iterator = pinned(lvalues(instr));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) state.visitIdentifier(operand.identifier, env);
        const iterator2 = pinned(operands(instr.value, env.functions.all()));
        for (let place2 = iterator2.next(); place2 !== null; place2 = iterator2.next()) state.visitIdentifier(place2.identifier, env);
        const x = instr.value;
        if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
          this.visitHirFunction(x.loweredFunc.func, state);
        }
      }
      const iterator = pinned(terminalOperands(block.terminal));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) state.visitIdentifier(operand.identifier, env);
    }
  }

  /** TS: `visitParam(place, state) { state.visit(place.identifier) }` */
  visitParam(place: Pinned<Place>, state: Pinned<Scopes>): void {
    state.visitIdentifier(place.identifier, this.env);
  }

  /** TS: `visitLValue(_id, lvalue, state) { state.visit(lvalue.identifier) }` */
  visitLvalue(id: EvaluationOrder, lvalue: Pinned<Place>, state: Pinned<Scopes>): void {
    state.visitIdentifier(lvalue.identifier, this.env);
  }

  /** TS: `visitPlace(_id, place, state) { state.visit(place.identifier) }` */
  visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<Scopes>): void {
    state.visitIdentifier(place.identifier, this.env);
  }

  /** TS: `visitBlock(block, state) { state.enter(() => { this.traverseBlock(block, state) }) }` */
  visitBlock(block: Pinned<Vec<ReactiveStatement>>, state: Pinned<Scopes>): void {
    "use inline";
    state.enter();
    ReactiveFunctionVisitorTraverseBlock(this, block, state, OfRenameVariablesVisitor);
    state.leave();
  }

  /**
   * TS: `visitPrunedScope(scopeBlock, state) { this.traverseBlock(scopeBlock.instructions, state) }`
   * No enter/leave — names assigned inside pruned scopes remain visible in
   * the enclosing scope, preventing name reuse.
   */
  visitPrunedScope(scope: Pinned<PrunedReactiveScopeBlock>, state: Pinned<Scopes>): void {
    ReactiveFunctionVisitorTraverseBlock(this, scope.instructions, state, OfRenameVariablesVisitor);
  }

  /** TS: `visitScope(scope, state) { for (const [_, decl] of scope.scope.declarations) state.visit(decl.identifier); this.traverseScope(scope, state) }` */
  visitScope(scope: Pinned<ReactiveScopeBlock>, state: Pinned<Scopes>): void {
    const scopeData = this.env.scopes.room[scope.scope];
    const all = scopeData.declarations.all();
    for (const [, declaration] of all) state.visitIdentifier(declaration.identifier, this.env);
    ReactiveFunctionVisitorTraverseScope(this, scope, state, ownVisitBlock);
  }

  /** TS: `visitValue(id, value, state) { this.traverseValue(id, value, state); if (value.kind === 'FunctionExpression' || value.kind === 'ObjectMethod') this.visitHirFunction(value.loweredFunc.func, state) }` */
  visitValue(id: EvaluationOrder, value: ReactiveValue, state: Pinned<Scopes>): void {
    traverseValue2(this, id, value, state, ownVisitValue, reactiveFunctionVisitorVisitInstruction_RenameVariablesVisitor2);
    if (value.kind === ReactiveValueKind.Instruction) {
      const iv = value.value;
      if (iv.kind === InstructionValueKind.FunctionExpression || iv.kind === InstructionValueKind.ObjectMethod) {
        this.visitHirFunction(iv.loweredFunc.func, state);
      }
    }
  }
}

/**
 * Renames variables for output — assigns unique names, handles SSA renames.
 * Returns a Set of all unique variable names used.
 * TS: `renameVariables`
 */
export function renameVariables(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): HashSet<string, typeof OfString3> {
  return renameVariablesWithParent(func, env, null);
}

function renameVariablesWithParent(
  func: Pinned<ReactiveFunction>,
  env: Pinned<Environment>,
  parentNames: Pinned<HashSet<Bytes, typeof OfBytes3>> | null,
): HashSet<string, typeof OfString3> {
  const globals = pinned(collectReferencedGlobals(func.body, env));
  // Phase 1: Use ReactiveFunctionVisitor to compute the rename mapping.
  // This collects DeclarationId -> IdentifierName without mutating env.
  const scopes = pinned(Scopes.new(globals.clone()));
  // If parent names are provided (for outlined functions), pre-populate
  // the scope stack so that parameter names don't collide with parent
  // variables. In the TS compiler, outlined functions are placed in the
  // parent function body and processed within the parent's scope context.
  if (parentNames !== null) {
    scopes.enter();
    const iterator: Pinned<Iter<Bytes>> = new Iter<Bytes>(parentNames.all.all(), 0);
    for (let n = iterator.next(); n !== null; n = iterator.next()) {
      const last = scopes.stack.length - 1;
      if (scopes.stack.length === 0) unreachable();
      scopes.stack.room[last].insert(n, 0xffffffff);
      scopes.names.insert(n);
    }
  }
  renameVariablesImpl(func, new Visitor(env), scopes);
  // Phase 2: Apply the computed renames to all identifiers in env.
  for (const identifier of env.identifiers.all()) {
    const mappedName = scopes.seen.get(identifier.declarationId);
    if (mappedName !== null) {
      if (identifier.name !== null) identifier.name = mappedName as IdentifierName | null;
    }
  }
  // The names are for what is generated.
  if (env.outputMode === OutputMode.Lint) return HashSet.default2(OfString3);
  const result = pinned(new HashSet<string, typeof OfString3>(Places.new(), new Vec<string>(), OfString3));
  const iterator: Pinned<Iter<Bytes>> = new Iter<Bytes>(scopes.names.all.all(), 0);
  const iterator2: Pinned<Iter<Bytes>> = new Iter<Bytes>(globals.all.all(), 0);
  for (let n = iterator.next(); n !== null; n = iterator.next()) result.insert(asUtf8(n));
  for (let n = iterator2.next(); n !== null; n = iterator2.next()) result.insert(asUtf8(n));
  return result.moved();
}

/** TS: `renameVariablesImpl` */
function renameVariablesImpl(func: Pinned<ReactiveFunction>, visitor: Visitor, scopes: Pinned<Scopes>): void {
  scopes.enter();
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    visitor.visitParam(place, scopes);
  }
  visitReactiveFunction(func, visitor, scopes, ownVisitBlock);
  scopes.leave();
}

/**
 * Collects all globally referenced names from the reactive function.
 * TS: `collectReferencedGlobals`
 */
function collectReferencedGlobals(block: Pinned<Vec<ReactiveStatement>>, env: Pinned<Environment>): HashSet<Bytes, typeof OfBytes3> {
  "use inline";
  const globals = pinned(HashSet.default2<Bytes, typeof OfBytes3>(OfBytes3));
  collectGlobalsBlock(block, globals, env);
  return globals.moved();
}

function collectGlobalsBlock(
  block: Pinned<Vec<ReactiveStatement>>,
  globals: Pinned<HashSet<Bytes, typeof OfBytes3>>,
  env: Pinned<Environment>,
): void {
  if (!env.hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        collectGlobalsValue(instr.value, globals, env);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        collectGlobalsBlock(scope.instructions, globals, env);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        collectGlobalsBlock(scope.instructions, globals, env);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        collectGlobalsTerminal(terminal, globals, env);
        break;
      }
    }
  }
}

function collectGlobalsValue(value: ReactiveValue, globals: Pinned<HashSet<Bytes, typeof OfBytes3>>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.Instruction: {
      const iv = value.value;
      if (iv.kind === InstructionValueKind.LoadGlobal) globals.insert(iv.binding.getName());
      // Visit inner functions
      if (iv.kind === InstructionValueKind.FunctionExpression || iv.kind === InstructionValueKind.ObjectMethod) {
        collectGlobalsHirFunction(iv.loweredFunc.func, globals, env);
        return;
      }
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      for (const instruction of instructions.all()) collectGlobalsValue(instruction.value, globals, env);
      collectGlobalsValue(inner.value, globals, env);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      collectGlobalsValue(test.value, globals, env);
      collectGlobalsValue(consequent.value, globals, env);
      collectGlobalsValue(alternate.value, globals, env);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      collectGlobalsValue(left.value, globals, env);
      collectGlobalsValue(right.value, globals, env);
      return;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      collectGlobalsValue(inner.value, globals, env);
      return;
    }
  }
}

/** Recursively collects LoadGlobal names from an inner HIR function. */
function collectGlobalsHirFunction(funcId: FunctionId, globals: Pinned<HashSet<Bytes, typeof OfBytes3>>, env: Pinned<Environment>): void {
  if (!env.hasStack()) return;
  const innerFunc = env.functions.room[funcId];
  for (const block of innerFunc.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const instr = innerFunc.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.LoadGlobal) globals.insert(x.binding.getName());
      // Recurse into nested function expressions
      const instrX = instr.value;
      if (instrX.kind === InstructionValueKind.FunctionExpression || instrX.kind === InstructionValueKind.ObjectMethod) {
        collectGlobalsHirFunction(instrX.loweredFunc.func, globals, env);
      }
    }
  }
}

function collectGlobalsTerminal(
  stmt: Pinned<ReactiveTerminalStatement>,
  globals: Pinned<HashSet<Bytes, typeof OfBytes3>>,
  env: Pinned<Environment>,
): void {
  const terminal = stmt.terminal;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
    case ReactiveTerminalKind.Return:
    case ReactiveTerminalKind.Throw:
      return;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock } = terminal;
      collectGlobalsValue(init, globals, env);
      collectGlobalsValue(test, globals, env);
      collectGlobalsBlock(loopBlock, globals, env);
      if (update !== null) {
        collectGlobalsValue(update, globals, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock } = terminal;
      collectGlobalsValue(init, globals, env);
      collectGlobalsValue(test, globals, env);
      collectGlobalsBlock(loopBlock, globals, env);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      collectGlobalsValue(init, globals, env);
      collectGlobalsBlock(loopBlock, globals, env);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test } = terminal;
      collectGlobalsBlock(loopBlock, globals, env);
      collectGlobalsValue(test, globals, env);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      collectGlobalsValue(test, globals, env);
      collectGlobalsBlock(loopBlock, globals, env);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { consequent, alternate } = terminal;
      collectGlobalsBlock(consequent, globals, env);
      if (alternate !== null) {
        collectGlobalsBlock(alternate, globals, env);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch:
      for (const case2 of terminal.cases.all()) {
        const block = case2.block;
        if (block !== null) collectGlobalsBlock(block, globals, env);
      }
      return;
    case ReactiveTerminalKind.Label:
      collectGlobalsBlock(terminal.block, globals, env);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handler } = terminal;
      collectGlobalsBlock(block, globals, env);
      collectGlobalsBlock(handler, globals, env);
      return;
    }
  }
}

class OfRenameVariablesVisitor {
  static visitInstruction(self: Visitor, instruction: Pinned<ReactiveInstruction>, state: Pinned<Scopes>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<Visitor, Scopes>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_RenameVariablesVisitor2,
    );
  }

  static visitScope(renameVariablesVisitor: Visitor, scope: Pinned<ReactiveScopeBlock>, state: Pinned<Scopes>): void {
    "use inline";
    return renameVariablesVisitor.visitScope(scope, state);
  }

  static visitPrunedScope(renameVariablesVisitor: Visitor, scope: Pinned<PrunedReactiveScopeBlock>, state: Pinned<Scopes>): void {
    "use inline";
    return renameVariablesVisitor.visitPrunedScope(scope, state);
  }

  static visitTerminal(self: Visitor, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<Scopes>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<Visitor, Scopes>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_RenameVariablesVisitor2,
    );
  }
}

// From src/react_compiler/reactive_scopes/rename_variables.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
