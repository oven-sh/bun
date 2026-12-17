// Copyright (C) 2011 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

// transform.rb copies the body of a macro, with all that is nested in it, several times for each call. Here a macro is compiled once
// and then interpreted, so that an instruction is built once. The rules of scope are those that follow from Ruby's copying:
//
// - Parameters, and a `const` inside a macro, are lexical.
// - A top-level `const` is looked up when an instruction is emitted. Until then an argument that names one is only that name.
// - Names of macros and local labels are dynamic: they mean what the innermost macro being expanded that defines them says,
//   wherever in its body, even if they came in as an argument.
// - The operand of `aligned` is looked up in each macro that names the label as `aligned` does. Two results that are not written
//   the same are an error here: Ruby goes by the order in which the macros happen to be written and called.

import {
  AbsoluteAddress,
  Address,
  BaseIndex,
  BinaryImmediate,
  BIND,
  ExtractedConstant,
  FOLD,
  Immediate,
  Instruction,
  Label,
  LabelReference,
  LocalLabel,
  LocalLabelReference,
  Node,
  Placeholder,
  Register,
  Sequence,
  SUBSTITUTE,
  UnaryImmediate,
  Variable,
  type BinaryOperator,
  type Block,
  type CodeOrigin,
  type Macro,
  type Statement,
} from "./ast.ts";
import type { Settings } from "./config.ts";

//
// Compiling: resolves the settings, and the names that are lexical.
//

/** An argument, or the result of a concatenation, in the frame of the macro that is nested `level` deep. */
class Slot extends Placeholder {
  readonly level: number;
  readonly index: number;

  constructor(codeOrigin: CodeOrigin, name: string, level: number, index: number) {
    super(codeOrigin, name, SUBSTITUTE | BIND);
    this.level = level;
    this.index = index;
  }
}

const CONCATENATION = /%(\w+)%/g;

interface Concatenation {
  readonly template: Variable | ExtractedConstant | LabelReference;
  readonly parts: readonly (string | Node)[];
  readonly alignment: Node | undefined;
  /** False if it stands in a `const` that nothing uses, and has a parameter of a nested macro in it: transform.rb has dropped it by then. */
  isMade: boolean;
}

interface Call {
  readonly type: "call";
  readonly codeOrigin: CodeOrigin;
  readonly callee: Variable | Slot;
  readonly operands: readonly (Node | CompiledMacro)[];
}

type Step =
  Call | Extract<Statement, { type: "instruction" | "localLabel" | "error" | "const" }> | { type: "label" | "verbatim"; node: Node };

class CompiledMacro {
  readonly source: Macro;
  readonly parent: CompiledMacro | undefined;
  /** 0 for the top level of the program. */
  readonly level: number;
  /** Their slots follow those of the arguments. */
  readonly concatenations: Concatenation[] = [];
  readonly macros: { name: Variable; macro: CompiledMacro }[] = [];
  readonly localLabels: LocalLabel[] = [];
  readonly steps: Step[] = [];
  /** A top-level macro is compiled by its first call: it need not make sense in a configuration that never calls it. */
  compileBody: (() => void) | undefined;

  constructor(source: Macro, parent: CompiledMacro | undefined) {
    this.source = source;
    this.parent = parent;
    this.level = parent ? parent.level + 1 : 0;
  }
}

interface Scope {
  readonly variable: Variable;
  readonly value: Node;
  readonly isParameter: boolean;
  /** Those in the value of a `const`. */
  readonly concatenations?: readonly Concatenation[];
  readonly outer: Scope | undefined;
}

function compile(body: Block, settings: Settings): CompiledMacro {
  let current = new CompiledMacro({ codeOrigin: body.codeOrigin, variables: [], body }, undefined);
  let scope: Scope | undefined;
  let concatenationsOfConst: Concatenation[] | undefined;

  function use(concatenation: Concatenation): void {
    if (concatenationsOfConst) concatenationsOfConst.push(concatenation);
    else concatenation.isMade = true;
  }

  function lookUp(variable: Variable): Node | undefined {
    let entry = scope;
    while (entry !== undefined && entry.variable !== variable) entry = entry.outer;
    entry?.concatenations?.forEach(use);
    return entry?.value;
  }

  function lookUpCallee(variable: Variable): Variable | Slot {
    let entry = scope;
    while (entry !== undefined && !(entry.variable === variable && entry.isParameter)) entry = entry.outer;
    return entry ? (entry.value as Slot) : variable;
  }

  // A concatenation is made on entry to the outermost macro that knows all its parts, even if it stands in a nested macro that is
  // never called. That shows: making a label declares it, and a label or constant keeps the origin of what made it first.
  function compileConcatenation(template: Concatenation["template"], name: string, alignment?: Node): Node {
    if (current.level === 0) return template;
    const parts = name
      .split(CONCATENATION)
      .map((part, index) => (index % 2 ? (lookUp(Variable.forName(template.codeOrigin, part)) ?? `%${part}%`) : part));
    let level = 1;
    for (const part of [...parts, alignment]) {
      if (part instanceof Node && part.needs & SUBSTITUTE) level = Math.max(level, part instanceof Slot ? part.level : current.level);
    }
    let owner = current;
    while (owner.level > level) owner = owner.parent!;
    const index = owner.source.variables.length + owner.concatenations.length;
    const concatenation = { template, parts, alignment, isMade: level === 1 || alignment !== undefined };
    owner.concatenations.push(concatenation);
    use(concatenation);
    return new Slot(template.codeOrigin, name, level, index);
  }

  function compileOperand(node: Node): Node {
    if (!(node.needs & BIND)) return node;
    if (node instanceof Variable) return lookUp(node) ?? (node.name.includes("%") ? compileConcatenation(node, node.name) : node);
    if (node instanceof ExtractedConstant) return compileConcatenation(node, node.name);
    if (node instanceof LabelReference) {
      const label = node.label;
      const alignment = label.alignment && compileOperand(label.alignment);
      return label.name.includes("%") || alignment !== label.alignment ? compileConcatenation(node, label.name, alignment) : node;
    }
    return node.mapChildren(compileOperand);
  }

  function compileArgument(operand: Node | Macro): Node | CompiledMacro {
    return operand instanceof Node ? compileOperand(operand) : compileMacro(operand);
  }

  function compileMacro(source: Macro): CompiledMacro {
    const macro = new CompiledMacro(source, current);
    if (macro.level === 1) macro.compileBody = () => compileBody(macro);
    else compileBody(macro);
    return macro;
  }

  function compileBody(macro: CompiledMacro): void {
    const source = macro.source;
    const outerMacro = current;
    const outerScope = scope;
    current = macro;
    macro.compileBody = undefined;
    source.variables.forEach((variable, index) => {
      scope = { variable, value: new Slot(source.codeOrigin, variable.name, macro.level, index), isParameter: true, outer: scope };
    });
    source.body.list.forEach(compileStatement);
    current = outerMacro;
    scope = outerScope;
  }

  function compileConst(variable: Variable, value: Node): void {
    concatenationsOfConst = [];
    scope = { variable, value: compileOperand(value), isParameter: false, concatenations: concatenationsOfConst, outer: scope };
    concatenationsOfConst = undefined;
  }

  function compileStatement(statement: Statement): void {
    const steps = current.steps;
    switch (statement.type) {
      case "instruction": {
        const node = statement.node;
        if (needsOf(node.operands) === 0) steps.push({ type: "verbatim", node });
        else steps.push({ type: "instruction", node: node.cloneWithNewOperands(node.operands.map(compileOperand)) });
        break;
      }
      case "label":
        steps.push({ type: "label", node: compileOperand(new LabelReference(statement.node.codeOrigin, statement.node)) });
        break;
      case "localLabel":
        if (current.level > 0) current.localLabels.push(statement.node);
        steps.push(current.level > 0 ? statement : { type: "verbatim", node: statement.node });
        break;
      case "skip":
        steps.push({ type: "verbatim", node: statement.node });
        break;
      case "error":
        steps.push(statement);
        break;
      case "const": {
        // transform.rb concatenates such a name wherever it is used, and so never finds its `const`.
        const { codeOrigin, name } = statement.variable;
        const variable = name.match(CONCATENATION) ? new Variable(codeOrigin, name) : statement.variable;
        if (current.level === 0) steps.push({ ...statement, variable });
        else compileConst(variable, statement.value);
        break;
      }
      case "if":
        (statement.predicate(settings) ? statement.thenCase : statement.elseCase).forEach(compileStatement);
        break;
      case "macro":
        current.macros.push({ name: statement.name, macro: compileMacro(statement.macro) });
        break;
      case "call": {
        const { codeOrigin, name, operands, annotation } = statement;
        if (annotation !== undefined)
          steps.push({ type: "verbatim", node: new Instruction(codeOrigin, "localAnnotation", [], annotation) });
        steps.push({ type: "call", codeOrigin, callee: lookUpCallee(name), operands: operands.map(compileArgument) });
        break;
      }
    }
  }

  body.list.forEach(compileStatement);
  return current;
}

function needsOf(operands: readonly Node[]): number {
  let needs = 0;
  for (let index = 0; index < operands.length; ++index) needs |= operands[index].needs;
  return needs;
}

//
// Expanding.
//

interface Closure {
  readonly macro: CompiledMacro;
  readonly frame: Frame | undefined;
  /** For each parameter that has been passed a macro, the name of its own under which that macro is defined during the call. */
  readonly macroNames: (Variable | undefined)[];
}

interface Frame {
  readonly closure: Closure;
  readonly level: number;
  readonly slots: Node[];
}

/** A map whose entries can be shadowed, and uncovered again. */
class DynamicScope<Key, Value> {
  readonly values = new Map<Key, Value | undefined>();
  readonly shadowedKeys: Key[] = [];
  private readonly shadowedValues: (Value | undefined)[] = [];

  define(key: Key, value: Value): void {
    this.shadowedKeys.push(key);
    this.shadowedValues.push(this.values.get(key));
    this.values.set(key, value);
  }

  unwindTo(depth: number): void {
    while (this.shadowedKeys.length > depth) this.values.set(this.shadowedKeys.pop()!, this.shadowedValues.pop());
  }
}

export interface Expansion {
  /** Not ready for a backend before resolve(). */
  readonly sequence: Sequence;
  /** Where the first `error` stands. */
  readonly error: CodeOrigin | undefined;
  readonly constants: ReadonlySet<ExtractedConstant>;
  /** The instructions that resolve() has to fold. They share their arrays of operands with no other. */
  readonly unfolded: readonly Instruction[];
  readonly labels: readonly Label[];
  readonly alignments: ReadonlyMap<Label, Node>;
  /** The local labels of macros, and for each call that emitted some their range, inner calls first. */
  readonly localLabels: readonly LocalLabel[];
  readonly renames: readonly Rename[];
}

interface Rename {
  readonly start: number;
  readonly end: number;
  readonly comment: string;
  readonly codeOrigin: CodeOrigin;
}

function nameOf(node: Node, codeOrigin: CodeOrigin): string {
  if (node instanceof Variable || node instanceof Register) return node.name;
  if (node instanceof Immediate) return "0x" + node.value.toString(16);
  if (node.isLabel()) return node.dump();
  throw new Error(`Cannot concatenate '${node.dump()}' at ${codeOrigin}`);
}

/** Resolves the settings, and expands all macros and constants. */
export function demacroify(body: Block, settings: Settings): Expansion {
  const list: Node[] = [];
  const constants = new Set<ExtractedConstant>();
  const unfolded: Instruction[] = [];
  const labels: Label[] = [];
  const alignments = new Map<Label, Node>();
  const localLabels: LocalLabel[] = [];
  const renames: Rename[] = [];
  let error: CodeOrigin | undefined;

  const topLevelConstants = new Map<Variable, Node>();
  const mentionedLabels = new Set<Label>();
  /** Before the top-level constants are put in. */
  const alignmentsFromMacros = new Map<Label, Node>();
  const macroScope = new DynamicScope<Node | undefined, Closure>();
  const labelScope = new DynamicScope<LocalLabel, LocalLabel>();
  const callStack: Call[] = [];
  let frame: Frame = { closure: { macro: compile(body, settings), frame: undefined, macroNames: [] }, level: 0, slots: [] };

  function frameOf(slot: Slot): Frame {
    let owner = frame;
    while (owner.level > slot.level) owner = owner.closure.frame!;
    return owner;
  }

  /** Replaces the slots. */
  function substitute(node: Node): Node {
    if (!(node.needs & SUBSTITUTE)) return node;
    return node instanceof Slot ? frameOf(node).slots[node.index] : node.mapChildren(substitute);
  }

  // As in transform.rb, `export` is not passed on.
  function labelWithName(template: Label, name: string, alignment: Node | undefined): Label {
    const label = Label.forName(template.codeOrigin, name, !template.extern);
    if (template.global) label.global = true;
    if (!template.aligned) {
      label.aligned = false;
    } else if (alignment) {
      label.aligned = true;
      const first = alignmentsFromMacros.get(label);
      if (first === undefined) {
        alignmentsFromMacros.set(label, alignment);
        label.alignTo = alignment;
        if (mentionedLabels.has(label)) alignments.set(label, bind(alignment));
      } else if (first.dump() !== alignment.dump()) {
        throw new Error(`Ambiguous alignment of ${name} at ${template.codeOrigin}: both '${first.dump()}' and '${alignment.dump()}'`);
      }
    }
    return label;
  }

  function concatenate({ template, parts, alignment, isMade }: Concatenation): Node {
    if (!isMade) return template;
    let name = "";
    for (const part of parts) name += typeof part === "string" ? part : nameOf(substitute(part), template.codeOrigin);
    if (!(template instanceof LabelReference)) return template.withName(name);
    return new LabelReference(template.codeOrigin, labelWithName(template.label, name, alignment && substitute(alignment)));
  }

  function concatenateTopLevelConstants({ name, codeOrigin }: Variable | ExtractedConstant | Label): string {
    return name.replace(CONCATENATION, (match, part: string) => {
      const value = topLevelConstants.get(Variable.forName(codeOrigin, part));
      return value ? nameOf(value, codeOrigin) : match;
    });
  }

  /** Replaces the slots, the top-level constants and the local labels of macros. */
  function bind(node: Node): Node {
    if (!(node.needs & BIND)) return node;
    if (node instanceof Slot) return bind(frameOf(node).slots[node.index]);
    if (node instanceof Variable) return topLevelConstants.get(node) ?? node.withName(concatenateTopLevelConstants(node));
    if (node instanceof LocalLabelReference) {
      const label = labelScope.values.get(node.label);
      return label ? new LocalLabelReference(node.codeOrigin, label) : node;
    }
    if (node instanceof LabelReference) return bindLabelReference(node);
    if (node instanceof ExtractedConstant) return node.withName(concatenateTopLevelConstants(node));
    return node.mapChildren(bind);
  }

  function bindLabelReference(node: LabelReference): LabelReference {
    let label = node.label;
    if (label.name.includes("%"))
      label = labelWithName(label, concatenateTopLevelConstants(label), alignmentsFromMacros.get(label) ?? label.alignment);
    const alignment = alignments.get(label) ?? alignmentsFromMacros.get(label) ?? label.alignment;
    if (alignment && (!alignments.has(label) || alignment instanceof Variable)) alignments.set(label, bind(alignment));
    mentionedLabels.add(label);
    return label === node.label ? node : new LabelReference(node.codeOrigin, label);
  }

  function collectConstants(node: Node): void {
    if (!(node.needs & FOLD)) return;
    if (node instanceof ExtractedConstant) {
      constants.add(node);
    } else if (node instanceof BinaryImmediate) {
      collectConstants(node.left);
      collectConstants(node.right);
    } else if (node instanceof Address) {
      collectConstants(node.offset);
    } else if (node instanceof BaseIndex) {
      // Not the scale, as in ast.rb: it has to be used somewhere else too.
      collectConstants(node.base);
      collectConstants(node.index);
      collectConstants(node.offset);
    } else if (node instanceof UnaryImmediate) {
      collectConstants(node.child);
    }
  }

  function emitInstruction(node: Instruction): void {
    const operands = node.operands.map(bind);
    const instruction = node.cloneWithNewOperands(operands);
    list.push(instruction);
    if (needsOf(operands) & FOLD) {
      operands.forEach(collectConstants);
      unfolded.push(instruction);
    }
  }

  function expandCall(call: Call): void {
    callStack.push(call);
    const { callee, operands } = call;
    const closure = macroScope.values.get(callee instanceof Slot ? frameOf(callee).closure.macroNames[callee.index] : callee);
    if (closure === undefined) throw new Error(`Could not find macro ${callee.name}`);
    const macro = closure.macro;
    const { variables, codeOrigin } = macro.source;
    if (operands.length !== variables.length) {
      const counts = `expected ${variables.length} but got ${operands.length} arguments`;
      throw new Error(`Argument count mismatch for call to ${callee.name} (${counts} for macro ${callee.name} defined at ${codeOrigin})`);
    }

    const slots: Node[] = [];
    let macroArguments: { name: Variable; value: Closure }[] | undefined;
    for (let index = 0; index < operands.length; ++index) {
      const operand = operands[index];
      let value: Closure | undefined;
      if (operand instanceof CompiledMacro) value = { macro: operand, frame, macroNames: [] };
      else value = macroScope.values.get((slots[index] = substitute(operand)));
      if (value === undefined) continue;
      const name = (closure.macroNames[index] ??= new Variable(codeOrigin, `%macro ${variables[index].name}%`));
      slots[index] = name;
      (macroArguments ??= []).push({ name, value });
    }

    const callerFrame = frame;
    const macroDepth = macroScope.shadowedKeys.length;
    const labelDepth = labelScope.shadowedKeys.length;
    const start = localLabels.length;
    frame = { closure, level: macro.level, slots };
    if (macroArguments) for (const { name, value } of macroArguments) macroScope.define(name, value);

    expandBody(macro);

    const end = localLabels.length;
    if (end > start) renames.push({ start, end, comment: callee.name, codeOrigin: macro.source.body.codeOrigin });
    labelScope.unwindTo(labelDepth);
    macroScope.unwindTo(macroDepth);
    frame = callerFrame;
    callStack.pop();
  }

  function expandBody(macro: CompiledMacro): void {
    macro.compileBody?.();
    for (const concatenation of macro.concatenations) frame.slots.push(concatenate(concatenation));
    for (const nested of macro.macros) macroScope.define(nested.name, { macro: nested.macro, frame, macroNames: [] });
    for (const label of macro.localLabels) labelScope.define(label, new LocalLabel(label.codeOrigin, "_" + label.name.slice(1)));

    for (const step of macro.steps) {
      switch (step.type) {
        case "instruction":
          emitInstruction(step.node);
          break;
        case "call":
          expandCall(step);
          break;
        case "verbatim":
          list.push(step.node);
          break;
        case "localLabel": {
          const label = labelScope.values.get(step.node)!;
          localLabels.push(label);
          list.push(label);
          break;
        }
        case "label": {
          const label = (bind(step.node) as LabelReference).label;
          labels.push(label);
          list.push(label);
          break;
        }
        case "const":
          topLevelConstants.set(step.variable, bind(step.value));
          break;
        case "error":
          error ??= step.codeOrigin;
          break;
      }
    }
  }

  try {
    expandBody(frame.closure.macro);
  } catch (thrown) {
    const innermostCalls = callStack.slice(-50).reverse();
    if (thrown instanceof Error)
      thrown.message += innermostCalls.map(call => `\n  ${call.codeOrigin} in call to ${call.callee.name}`).join("");
    throw thrown;
  }
  for (const [label, alignment] of alignments) {
    if (label.aligned) collectConstants(alignment);
    else alignments.delete(label);
  }
  return { sequence: new Sequence(body.codeOrigin, list), error, constants, unfolded, labels, alignments, localLabels, renames };
}

//
// Resolving: what only asm.ts needs.
//

function renameLabels({ localLabels, renames }: Expansion): void {
  // Two loops, because a label that is defined twice is in the list twice.
  const newNames: string[] = [];
  for (const { start, end, comment, codeOrigin } of renames) {
    for (let index = start; index < end; ++index) newNames[index - start] = LocalLabel.uniqueName(comment + "_" + localLabels[index].name);
    for (let index = start; index < end; ++index) {
      localLabels[index].name = newNames[index - start];
      localLabels[index].codeOrigin = codeOrigin;
    }
  }
}

function compute(operator: BinaryOperator, left: bigint, right: bigint): bigint {
  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "|":
      return left | right;
    case "&":
      return left & right;
    case "^":
      return left ^ right;
  }
}

function foldBinary({ codeOrigin, operator }: BinaryImmediate, left: Node, right: Node): Node {
  if (right instanceof Immediate) {
    if (left instanceof Immediate) return new Immediate(codeOrigin, compute(operator, left.value, right.value));
    if (left instanceof LabelReference && (operator === "+" || operator === "-"))
      return new LabelReference(left.codeOrigin, left.label, compute(operator, left.offset, right.value));
  } else if (operator === "+" && left instanceof Immediate && right instanceof LabelReference) {
    return new LabelReference(right.codeOrigin, right.label, right.offset + left.value);
  }
  return new BinaryImmediate(codeOrigin, operator, left, right);
}

function isImmediateOperand(node: Node): boolean {
  if (node instanceof BinaryImmediate) return node.operator === "+" || node.operator === "-";
  return node instanceof Immediate || node instanceof Address || node instanceof AbsoluteAddress || node.isLabel();
}

/** Checks that what is left of an operand after folding is something a backend can print. */
function validate(node: Node, codeOrigin: CodeOrigin): void {
  if (!(node.needs & FOLD)) return;
  if (node instanceof Address || node instanceof BaseIndex) {
    validate(node.base, codeOrigin);
    if (node instanceof BaseIndex) validate(node.index, codeOrigin);
    validate(node.offset, codeOrigin);
  } else if (node instanceof BinaryImmediate && node.operator === "-") {
    const invalid = [node.left, node.right].find(operand => !isImmediateOperand(operand));
    if (invalid) throw new Error(`Invalid operand ${invalid.dump()} to immediate subtraction at ${codeOrigin}`);
  } else {
    throw new Error(`Unresolved '${node.dump()}' at ${node.codeOrigin} (due to ${codeOrigin})`);
  }
}

/** Compiles the expansion against a set of offsets, in place. */
export function resolve(expansion: Expansion, constantsMap: ReadonlyMap<ExtractedConstant, Immediate>): Sequence {
  function fold(node: Node): Node {
    if (!(node.needs & FOLD)) return node;
    if (node instanceof ExtractedConstant) {
      const value = constantsMap.get(node);
      if (value === undefined) throw new Error(`Could not find the value of '${node.dump()}' at ${node.codeOrigin}`);
      return value;
    }
    if (node instanceof BinaryImmediate) return foldBinary(node, fold(node.left), fold(node.right));
    if (node instanceof UnaryImmediate) {
      const child = fold(node.child);
      return child instanceof Immediate ? new Immediate(node.codeOrigin, node.operator === "-" ? -child.value : ~child.value) : node;
    }
    return node.mapChildren(fold);
  }

  renameLabels(expansion);
  for (const instruction of expansion.unfolded) {
    const operands = instruction.operands as Node[];
    for (let index = 0; index < operands.length; ++index) validate((operands[index] = fold(operands[index])), instruction.codeOrigin);
  }
  for (const [label, alignment] of expansion.alignments) label.alignTo = fold(alignment);
  for (const { name, codeOrigin } of expansion.labels) {
    if (name.includes("%")) throw new Error(`Unresolved substitution in Label ${name} at ${codeOrigin}`);
  }
  return expansion.sequence;
}
