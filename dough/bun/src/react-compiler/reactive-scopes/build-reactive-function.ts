"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver, reverseRecords } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldInvariant,
  coldTodo,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { type IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  type EvaluationOrder,
  GotoVariant,
  type HirFunction,
  type InstructionId,
  InstructionValueKind,
  OfBlockId,
  type Place,
  PrimitiveValueKind,
  type Terminal,
  TerminalKind,
  cloneAliasingEffect,
  cloneInstructionValue,
  cloneParamPattern,
  cloneTerminal,
} from "../hir/index.ts";
import {
  PrunedReactiveScopeBlock,
  ReactiveFunction,
  ReactiveInstruction,
  ReactiveLabel,
  ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  ReactiveSwitchCase,
  ReactiveTerminalKind,
  ReactiveTerminalStatement,
  ReactiveTerminalTargetKind,
  type ReactiveValue,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import { indexMapGet } from "../index.ts";
import { nestedTooDeeply } from "../lowering/index.ts";

/** Convert the HIR CFG into a tree-structured ReactiveFunction. */
export function buildReactiveFunction(hir: Pinned<HirFunction>, env: Pinned<Environment>): ReactiveFunction {
  const ctx = pinned(Context.new(hir));
  const driver = pinned(new Driver(ctx, hir, env));
  const entryBlockId = hir.body.entry;
  const body = pinned(new Vec<ReactiveStatement>());
  driver.visitBlock(entryBlockId, body);
  const loc = hir.loc;
  const id = hir.id;
  const x = id !== null ? asUtf8(id) : null;
  const cloneParamPattern2 = pinned(vecOf(hir.params.all().map(x => cloneParamPattern(x))));
  const { generator: x2, isAsync: x3 } = hir;
  const list = mappedList<Bytes, string>(hir.directives.all(), item => asUtf8(item));
  return new ReactiveFunction(
    loc,
    /* id */ x,
    /* params */ cloneParamPattern2.moved(),
    /* generator */ x2,
    /* isAsync */ x3,
    body.moved(),
    /* directives */ list.moved(),
  );
}

const enum ControlFlowTargetKind {
  If,
  Switch,
  Case,
  Loop,
}
type ControlFlowTarget =
  | { readonly kind: ControlFlowTargetKind.If; readonly block: BlockId; readonly id: u32 }
  | { readonly kind: ControlFlowTargetKind.Switch; readonly block: BlockId; readonly id: u32 }
  | { readonly kind: ControlFlowTargetKind.Case; readonly block: BlockId; readonly id: u32 }
  | {
      readonly kind: ControlFlowTargetKind.Loop;
      readonly block: BlockId;
      readonly continueBlock: BlockId;
      readonly loopBlock: BlockId | null;
      readonly ownsLoop: boolean;
      readonly id: u32;
    };

function controlFlowTargetBlock(self: ControlFlowTarget): BlockId {
  return self.block;
}

function controlFlowTargetId(self: ControlFlowTarget): u32 {
  return self.id;
}

function controlFlowTargetIsLoop(self: ControlFlowTarget): boolean {
  "use inline";
  if (self.kind === ControlFlowTargetKind.Loop) return true;
  return false;
}

class Context implements Value {
  constructor(
    readonly ir: Pinned<HirFunction>,
    public nextScheduleId: u32,
    readonly emitted: Inline<Pinned<HashSet<BlockId, typeof OfBlockId>>>,
    readonly scopeFallthroughs: Inline<Pinned<HashSet<BlockId, typeof OfBlockId>>>,
    readonly scheduled: Inline<Pinned<HashSet<BlockId, typeof OfBlockId>>>,
    readonly catchHandlers: Inline<Pinned<HashSet<BlockId, typeof OfBlockId>>>,
    readonly controlFlowStack: Inline<Pinned<Vec<ControlFlowTarget>>>,
  ) {}

  static new(ir: Pinned<HirFunction>): Context {
    "use inline";
    return new Context(
      ir,
      /* nextScheduleId */ 0,
      /* emitted */ HashSet.default2(OfBlockId),
      /* scopeFallthroughs */ HashSet.default2(OfBlockId),
      /* scheduled */ HashSet.default2(OfBlockId),
      /* catchHandlers */ HashSet.default2(OfBlockId),
      /* controlFlowStack */ new Vec<ControlFlowTarget>(),
    );
  }

  block(this: Pinned<Context>, id: BlockId): Pinned<BasicBlock> {
    return indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      this.ir.body.blocks,
      id,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
  }

  scheduleCatchHandler(this: Pinned<Context>, block: BlockId): void {
    this.catchHandlers.insert(block);
  }

  reachable(this: Pinned<Context>, id: BlockId): boolean {
    "use inline";
    const block = this.block(id);
    return block.terminal.kind !== TerminalKind.Unreachable;
  }

  schedule(this: Pinned<Context>, block: BlockId, targetType: string): u32 {
    const id = this.nextScheduleId;
    this.nextScheduleId = (this.nextScheduleId + 1) >>> 0;
    if (this.scheduled.has(block)) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, `Break block is already scheduled: bb${block}`, null),
      );
    }
    this.scheduled.insert(block);
    let target: ControlFlowTarget;
    if (targetType === "if") {
      target = { kind: ControlFlowTargetKind.If, block, id };
    } else if (targetType === "switch") {
      target = { kind: ControlFlowTargetKind.Switch, block, id };
    } else if (targetType === "case") {
      target = { kind: ControlFlowTargetKind.Case, block, id };
    } else {
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.new(ErrorCategory.Invariant, `Unknown target type: ${targetType}`, null));
    }
    this.controlFlowStack.push(target);
    return id;
  }

  scheduleLoop(this: Pinned<Context>, fallthroughBlock: BlockId, continueBlock: BlockId, loopBlock: BlockId | null): u32 {
    const id = this.nextScheduleId;
    this.nextScheduleId = (this.nextScheduleId + 1) >>> 0;
    this.scheduled.insert(fallthroughBlock);
    if (this.scheduled.has(continueBlock)) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, `Continue block is already scheduled: bb${continueBlock}`, null),
      );
    }
    this.scheduled.insert(continueBlock);
    let ownsLoop: boolean = false;
    if (loopBlock !== null) {
      ownsLoop = !this.scheduled.has(loopBlock);
      this.scheduled.insert(loopBlock);
    }
    this.controlFlowStack.push({ kind: ControlFlowTargetKind.Loop, block: fallthroughBlock, continueBlock, loopBlock, ownsLoop, id });
    return id;
  }

  unschedule(this: Pinned<Context>, scheduleId: u32): void {
    let last: ControlFlowTarget;
    try {
      if (this.controlFlowStack.length === 0)
        throw new ThrownCompilerError(coldInvariant("Can only unschedule the last target", null, null));
      const controlFlowTarget = this.controlFlowStack.pop();
      last = controlFlowTarget;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    if (controlFlowTargetId(last) !== scheduleId)
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant("Can only unschedule the last target", null, null)));
    const controlFlowTarget = last;
    if (controlFlowTarget.kind === ControlFlowTargetKind.Loop) {
      const { block, continueBlock, loopBlock, ownsLoop } = controlFlowTarget;
      // TS: always removes block from scheduled for loops
      // (ownsBlock is boolean, so `!== null` is always true)
      this.scheduled.remove(block);
      this.scheduled.remove(continueBlock);
      if (ownsLoop && loopBlock !== null) this.scheduled.remove(loopBlock);
    } else {
      this.scheduled.remove(controlFlowTargetBlock(last));
    }
  }

  unscheduleAll(this: Pinned<Context>, scheduleIds: Lasting<u32[]>): void {
    "use inline";
    for (let i = scheduleIds.length - 1; i >= 0; i--) {
      const id = scheduleIds[i];
      this.unschedule(id);
    }
  }

  isScheduled(this: Pinned<Context>, block: BlockId): boolean {
    if (this.scheduled.has(block)) return true;
    return this.catchHandlers.has(block);
  }

  getBreakTarget(this: Pinned<Context>, block: BlockId): [BlockId, ReactiveTerminalTargetKind] {
    let hasPrecedingLoop: boolean = false;
    const end = this.controlFlowStack.length;
    for (let i = end - 1; i >= 0; i--) {
      const target = this.controlFlowStack.room[i];
      if (controlFlowTargetBlock(target) === block) {
        const kind = controlFlowTargetIsLoop(target)
          ? hasPrecedingLoop
            ? ReactiveTerminalTargetKind.Labeled
            : ReactiveTerminalTargetKind.Unlabeled
          : i === this.controlFlowStack.length - 1
            ? ReactiveTerminalTargetKind.Implicit
            : ReactiveTerminalTargetKind.Labeled;
        return [controlFlowTargetBlock(target), kind];
      }
      hasPrecedingLoop = hasPrecedingLoop || controlFlowTargetIsLoop(target);
    }
    throw new ThrownCompilerDiagnostic(CompilerDiagnostic.new(ErrorCategory.Invariant, `Expected a break target for bb${block}`, null));
  }

  getContinueTarget(this: Pinned<Context>, block: BlockId): [BlockId, ReactiveTerminalTargetKind] | null {
    let hasPrecedingLoop: boolean = false;
    const end = this.controlFlowStack.length;
    for (let i = end - 1; i >= 0; i--) {
      const target = this.controlFlowStack.room[i];
      if (target.kind === ControlFlowTargetKind.Loop) {
        const fallthroughBlock = target.block;
        if (target.continueBlock === block) {
          const kind = hasPrecedingLoop
            ? ReactiveTerminalTargetKind.Labeled
            : i === this.controlFlowStack.length - 1
              ? ReactiveTerminalTargetKind.Implicit
              : ReactiveTerminalTargetKind.Unlabeled;
          return [fallthroughBlock, kind];
        }
      }
      hasPrecedingLoop = hasPrecedingLoop || controlFlowTargetIsLoop(target);
    }
    return null;
  }
}

class Driver implements Value {
  constructor(
    public cx: Pinned<Context>,
    readonly hir: Pinned<HirFunction>,
    readonly env: Pinned<Environment>,
  ) {}

  traverseBlock(this: Pinned<Driver>, blockId: BlockId): Vec<ReactiveStatement> {
    "use inline";
    const blockValue = pinned(new Vec<ReactiveStatement>());
    this.visitBlock(blockId, blockValue);
    return blockValue.moved();
  }

  visitBlock(this: Pinned<Driver>, blockId: BlockId, blockValue: Pinned<Vec<ReactiveStatement>>): void {
    // Bounds the tree for its walkers (the two visitor traits, codegen, `Clone`, drop): they take less stack a level.
    if (!this.env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
    // Use a loop to avoid deep recursion for fallthrough chains.
    // Each terminal that would tail-call visit_block(fallthrough, block_value)
    // instead sets next_block and continues the loop.
    // end loop
    for (;;) {
      // Extract data from block before any mutable operations
      const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        this.hir.body.blocks,
        blockId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!;
      const blockIdVal = block.id;
      const instructions = pinned(block.instructions.clone());
      const terminal = cloneTerminal(block.terminal);
      if (!this.cx.emitted.insert(blockIdVal)) {
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.new(ErrorCategory.Invariant, `Block bb${blockIdVal} was already emitted`, null),
        );
      }
      // Emit instructions
      for (const instrId of instructions.all()) {
        const instr = this.hir.instructions.room[instrId];
        const id = instr.id;
        const lvalue = pinned(instr.lvalue.clone());
        const reactiveValue: ReactiveValue = {
          kind: ReactiveValueKind.Instruction,
          value: cloneInstructionValue(instr.value),
        };
        const effects = instr.effects;
        effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null;
        blockValue.push({
          kind: ReactiveStatementKind.Instruction,
          value: new ReactiveInstruction(id, lvalue, reactiveValue, instr.loc),
        });
      }
      // Process terminal
      const scheduleIds = pinned(new Vec<u32>());
      let nextBlock: BlockId | null = null;
      switch (terminal.kind) {
        case TerminalKind.If: {
          const { test, consequent, alternate, fallthrough, id, loc } = terminal;
          // TS: reachable(fallthrough) && !isScheduled(fallthrough)
          const fallthroughId = this.cx.reachable(fallthrough) && !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          // TS: alternate !== fallthrough ? alternate : null
          const alternateId = alternate !== fallthrough ? alternate : null;
          if (fallthroughId !== null) scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
          if (this.cx.isScheduled(consequent)) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.new(
                ErrorCategory.Invariant,
                `Unexpected 'if' where consequent is already scheduled (bb${consequent})`,
                null,
              ),
            );
          }
          const consequentBlock = pinned(this.traverseBlock(consequent));
          let alternateBlock: Pinned<Vec<ReactiveStatement>> | null;
          if (alternateId !== null) {
            if (this.cx.isScheduled(alternateId)) {
              throw new ThrownCompilerDiagnostic(
                CompilerDiagnostic.new(
                  ErrorCategory.Invariant,
                  `Unexpected 'if' where the alternate is already scheduled (bb${alternateId})`,
                  null,
                ),
              );
            }
            alternateBlock = this.traverseBlock(alternateId);
          } else {
            alternateBlock = null;
          }
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                {
                  kind: ReactiveTerminalKind.If,
                  test: pinned(test.clone()),
                  consequent: consequentBlock,
                  alternate: alternateBlock,
                  id,
                  loc,
                },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Switch: {
          const { test, cases, fallthrough, id, loc } = terminal;
          // TS: reachable(fallthrough) && !isScheduled(fallthrough)
          const fallthroughId = this.cx.reachable(fallthrough) && !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) scheduleIds.push(this.cx.schedule(fallthroughId, "switch"));
          // TS processes cases in reverse order, then reverses the result.
          // This ensures that later cases are scheduled when earlier cases
          // are traversed, matching fallthrough semantics.
          const reactiveCases = pinned(new Records<ReactiveSwitchCase>());
          const cases2 = cases.all();
          for (let i = cases2.length - 1; i >= 0; i--) {
            const case_ = cases2[i];
            const caseBlockId = case_.block;
            if (this.cx.isScheduled(caseBlockId)) {
              // TS: asserts case.block === fallthrough, then skips (return)
              if (caseBlockId !== fallthrough)
                throw new ThrownCompilerDiagnostic(
                  CompilerDiagnostic.from(
                    coldInvariant("Unexpected 'switch' where a case is already scheduled and block is not the fallthrough", null, null),
                  ),
                );
              continue;
            }
            const consequent = pinned(this.traverseBlock(caseBlockId));
            const caseScheduleId = this.cx.schedule(caseBlockId, "case");
            scheduleIds.push(caseScheduleId);
            const test = case_.test;
            reactiveCases.push(new ReactiveSwitchCase(test !== null ? test.clone() : null, consequent, case_.loc));
          }
          reverseRecords(reactiveCases.room, 0, reactiveCases.length);
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.Switch, test: pinned(test.clone()), cases: reactiveCases, id, loc },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.DoWhile: {
          const { loopBlock, test, fallthrough, id, loc } = terminal;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          const loopId = !this.cx.isScheduled(loopBlock) && loopBlock !== fallthrough ? loopBlock : null;
          scheduleIds.push(this.cx.scheduleLoop(fallthrough, test, loopBlock));
          if (loopId === null) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'do-while' where the loop is already scheduled", null, null)),
            );
          }
          const loopBody = this.traverseBlock(loopId);
          const testResult = pinned(this.visitValueBlock(test, loc, null));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.DoWhile, loopBlock: loopBody, test: testResult.value, id, loc },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.While: {
          const { test, loopBlock, fallthrough, id, loc } = terminal;
          // TS: reachable(fallthrough) && !isScheduled(fallthrough)
          const fallthroughId = this.cx.reachable(fallthrough) && !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          const loopId = !this.cx.isScheduled(loopBlock) && loopBlock !== fallthrough ? loopBlock : null;
          scheduleIds.push(this.cx.scheduleLoop(fallthrough, test, loopBlock));
          const testResult = pinned(this.visitValueBlock(test, loc, null));
          if (loopId === null) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'while' where the loop is already scheduled", null, null)),
            );
          }
          const loopBody = this.traverseBlock(loopId);
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.While, test: testResult.value, loopBlock: loopBody, id, loc },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.For: {
          const { init, test, update, loopBlock, fallthrough, id, loc } = terminal;
          const loopId = !this.cx.isScheduled(loopBlock) && loopBlock !== fallthrough ? loopBlock : null;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          // Continue block is update (if present) or test
          const continueBlock = update ?? test;
          scheduleIds.push(this.cx.scheduleLoop(fallthrough, continueBlock, loopBlock));
          const initResult = pinned(this.visitValueBlock(init, loc, null));
          const initValue = this.valueBlockResultToSequence(initResult, loc);
          const testResult = pinned(this.visitValueBlock(test, loc, null));
          const updateResult: Pinned<ValueBlockResult> | null = update !== null ? this.visitValueBlock(update, loc, null) : null;
          if (loopId === null) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'for' where the loop is already scheduled", null, null)),
            );
          }
          const loopBody = this.traverseBlock(loopId);
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                {
                  kind: ReactiveTerminalKind.For,
                  init: initValue,
                  test: testResult.value,
                  update: updateResult !== null ? updateResult.value : null,
                  loopBlock: loopBody,
                  id,
                  loc,
                },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.ForOf: {
          const { init, test, loopBlock, fallthrough, id, loc } = terminal;
          const loopId = !this.cx.isScheduled(loopBlock) && loopBlock !== fallthrough ? loopBlock : null;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          // TS: scheduleLoop(fallthrough, init, loop)
          scheduleIds.push(this.cx.scheduleLoop(fallthrough, init, loopBlock));
          const initResult = pinned(this.visitValueBlock(init, loc, null));
          const initValue = this.valueBlockResultToSequence(initResult, loc);
          const testResult = pinned(this.visitValueBlock(test, loc, null));
          const testValue = this.valueBlockResultToSequence(testResult, loc);
          if (loopId === null) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'for-of' where the loop is already scheduled", null, null)),
            );
          }
          const loopBody = this.traverseBlock(loopId);
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.ForOf, init: initValue, test: testValue, loopBlock: loopBody, id, loc },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.ForIn: {
          const { init, loopBlock, fallthrough, id, loc } = terminal;
          const loopId = !this.cx.isScheduled(loopBlock) && loopBlock !== fallthrough ? loopBlock : null;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          scheduleIds.push(this.cx.scheduleLoop(fallthrough, init, loopBlock));
          const initResult = pinned(this.visitValueBlock(init, loc, null));
          const initValue = this.valueBlockResultToSequence(initResult, loc);
          if (loopId === null) {
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'for-in' where the loop is already scheduled", null, null)),
            );
          }
          const loopBody = this.traverseBlock(loopId);
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.ForIn, init: initValue, loopBlock: loopBody, id, loc },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Label: {
          const { block: labelBlock, fallthrough, id } = terminal;
          // TS: reachable(fallthrough) && !isScheduled(fallthrough)
          const fallthroughId = this.cx.reachable(fallthrough) && !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
          if (this.cx.isScheduled(labelBlock))
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'label' where the block is already scheduled", null, null)),
            );
          const labelBody = pinned(this.traverseBlock(labelBlock));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                { kind: ReactiveTerminalKind.Label, block: labelBody, id },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Sequence:
        case TerminalKind.Optional:
        case TerminalKind.Ternary:
        case TerminalKind.Logical: {
          if (!(
            terminal.kind === TerminalKind.Sequence ||
            terminal.kind === TerminalKind.Optional ||
            terminal.kind === TerminalKind.Ternary ||
            terminal.kind === TerminalKind.Logical
          )) {
            unreachable();
          }
          const fallthrough = terminal.fallthrough;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
          const result = pinned(this.visitValueBlockTerminal(terminal));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Instruction,
            value: new ReactiveInstruction(result.id, /* lvalue */ result.place.moved(), result.value, terminalLoc(terminal)),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Goto: {
          const { block: gotoBlock, variant, id, loc } = terminal;
          switch (variant) {
            case GotoVariant.Break: {
              const stmt = this.visitBreak(gotoBlock, id, loc);
              if (stmt !== null) blockValue.push(stmt);
              break;
            }
            case GotoVariant.Continue: {
              const stmt = this.visitContinue(gotoBlock, id, loc);
              blockValue.push(stmt);
              break;
            }
            default:
              // The `try` terminal visits the target. This check isn't in upstream. It catches
              // a pass that removed the terminal without merging the target, which drops code.
              if (!this.cx.isScheduled(gotoBlock)) {
                throw new ThrownCompilerDiagnostic(
                  CompilerDiagnostic.from(
                    coldInvariant("Expected the fallthrough of a try to be scheduled", `bb${gotoBlock} is not scheduled`, null),
                  ),
                );
              }
              break;
          }
          break;
        }
        case TerminalKind.MaybeThrow: {
          const continuation = terminal.continuation;
          if (!this.cx.isScheduled(continuation)) nextBlock = continuation;
          break;
        }
        case TerminalKind.Try: {
          const { block: tryBlock, handlerBinding, handler, handlerLoc, handlerBodyLoc, fallthrough, id, loc } = terminal;
          const fallthroughId = this.cx.reachable(fallthrough) && !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
          this.cx.scheduleCatchHandler(handler);
          const tryBody = pinned(this.traverseBlock(tryBlock));
          const handlerBody = pinned(this.traverseBlock(handler));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: pinned(
              new ReactiveTerminalStatement(
                {
                  kind: ReactiveTerminalKind.Try,
                  block: tryBody,
                  handlerBinding: handlerBinding !== null ? pinned(handlerBinding.clone()) : null,
                  handler: handlerBody,
                  handlerLoc,
                  handlerBodyLoc,
                  id,
                  loc,
                },
                fallthroughId !== null ? new ReactiveLabel(fallthroughId, false) : null,
              ),
            ),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Scope: {
          const { fallthrough, block: scopeBlock, scope } = terminal;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) {
            scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
            this.cx.scopeFallthroughs.insert(fallthroughId);
          }
          if (this.cx.isScheduled(scopeBlock))
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'scope' where the block is already scheduled", null, null)),
            );
          const scopeBody = pinned(this.traverseBlock(scopeBlock));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({ kind: ReactiveStatementKind.Scope, value: new ReactiveScopeBlock(scope, scopeBody.moved()) });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.PrunedScope: {
          const { fallthrough, block: scopeBlock, scope } = terminal;
          const fallthroughId = !this.cx.isScheduled(fallthrough) ? fallthrough : null;
          if (fallthroughId !== null) {
            scheduleIds.push(this.cx.schedule(fallthroughId, "if"));
            this.cx.scopeFallthroughs.insert(fallthroughId);
          }
          if (this.cx.isScheduled(scopeBlock))
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'scope' where the block is already scheduled", null, null)),
            );
          const scopeBody = pinned(this.traverseBlock(scopeBlock));
          this.cx.unscheduleAll(scheduleIds.all());
          blockValue.push({
            kind: ReactiveStatementKind.PrunedScope,
            value: new PrunedReactiveScopeBlock(scope, scopeBody.moved()),
          });
          nextBlock = fallthroughId;
          break;
        }
        case TerminalKind.Return: {
          const { value, id, loc } = terminal;
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: new ReactiveTerminalStatement({ kind: ReactiveTerminalKind.Return, value: pinned(value.clone()), id, loc }, null),
          });
          break;
        }
        case TerminalKind.Throw: {
          const { value, id, loc } = terminal;
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: new ReactiveTerminalStatement({ kind: ReactiveTerminalKind.Throw, value: pinned(value.clone()), id, loc }, null),
          });
          break;
        }
        case TerminalKind.Unreachable:
          break;
        case TerminalKind.Unsupported:
          // noop
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant("Unexpected unsupported terminal", null, null)));
        case TerminalKind.Branch: {
          const { test, consequent, alternate, id, loc } = terminal;
          let consequentBlock: Pinned<Vec<ReactiveStatement>>;
          if (this.cx.isScheduled(consequent)) {
            const stmt = this.visitBreak(consequent, id, loc);
            if (stmt !== null) consequentBlock = vecOf([stmt]);
            else consequentBlock = new Vec<ReactiveStatement>();
          } else {
            consequentBlock = this.traverseBlock(consequent);
          }
          if (this.cx.isScheduled(alternate))
            throw new ThrownCompilerDiagnostic(
              CompilerDiagnostic.from(coldInvariant("Unexpected 'branch' where the alternate is already scheduled", null, null)),
            );
          const alternateBlock = pinned(this.traverseBlock(alternate));
          blockValue.push({
            kind: ReactiveStatementKind.Terminal,
            value: new ReactiveTerminalStatement(
              {
                kind: ReactiveTerminalKind.If,
                test: pinned(test.clone()),
                consequent: consequentBlock,
                alternate: alternateBlock,
                id,
                loc,
              },
              null,
            ),
          });
          break;
        }
      }
      if (nextBlock !== null) blockId = nextBlock;
      else return;
    }
  }

  visitValueBlock(this: Pinned<Driver>, blockId: BlockId, loc: SourceLocation | null, fallthrough: BlockId | null): ValueBlockResult {
    // As in `visitBlock`, for a value in a value.
    if (!this.env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      this.hir.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    const blockIdVal = block.id;
    const terminal = cloneTerminal(block.terminal);
    const instructions = pinned(block.instructions.clone());
    // If we've reached the fallthrough, stop
    if (fallthrough !== null) {
      if (blockId === fallthrough) {
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.new(ErrorCategory.Invariant, `Did not expect to reach the fallthrough of a value block (bb${blockId})`, null),
        );
      }
    }
    switch (terminal.kind) {
      case TerminalKind.Branch: {
        const { test, id: termId } = terminal;
        if (instructions.length === 0) {
          return new ValueBlockResult(
            blockIdVal,
            /* place */ test.clone(),
            {
              kind: ReactiveValueKind.Instruction,
              value: { kind: InstructionValueKind.LoadLocal, place: pinned(test.clone()), loc: test.loc },
            },
            termId,
          );
        }
        return this.extractValueBlockResult(instructions.all(), blockIdVal, loc);
      }
      case TerminalKind.Goto:
        if (instructions.length === 0) throw new ThrownCompilerDiagnostic(emptyGotoInvariant(blockId, loc));
        return this.extractValueBlockResult(instructions.all(), blockIdVal, loc);
      case TerminalKind.MaybeThrow: {
        const continuation = terminal.continuation;
        const continuationBlock = this.cx.block(continuation);
        const contInstructionsEmpty = continuationBlock.instructions.length === 0;
        const contIsGoto = continuationBlock.terminal.kind === TerminalKind.Goto;
        const contBlockId = continuationBlock.id;
        if (contInstructionsEmpty && contIsGoto) return this.extractValueBlockResult(instructions.all(), contBlockId, loc);
        const continuation2 = pinned(this.visitValueBlock(continuation, loc, fallthrough));
        return this.wrapWithSequence(instructions.all(), continuation2, loc);
      }
      default: {
        // Value block ended in a value terminal, recurse to get the value
        // of that terminal and stitch them together in a sequence.
        // TS: visitValueBlock(init.fallthrough, loc) — does NOT propagate fallthrough
        const init = pinned(this.visitValueBlockTerminal(terminal));
        const initFallthrough = init.fallthrough;
        const initInstr = pinned(new ReactiveInstruction(init.id, /* lvalue */ init.place.moved(), init.value, loc));
        const finalResult = pinned(this.visitValueBlock(initFallthrough, loc, null));
        // Combine block instructions + init instruction, then wrap
        const all = instructions.all();
        const allInstrs = pinned(new Records<ReactiveInstruction>());
        allInstrs.reserve(all.length);
        for (const item of all) {
          const instr = this.hir.instructions.room[item];
          const id = instr.id;
          const lvalue = pinned(instr.lvalue.clone());
          const reactiveValue: ReactiveValue = {
            kind: ReactiveValueKind.Instruction,
            value: cloneInstructionValue(instr.value),
          };
          const effects = instr.effects;
          effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null;
          allInstrs.push(new ReactiveInstruction(id, lvalue, reactiveValue, instr.loc));
        }
        allInstrs.push(initInstr);
        if (allInstrs.length === 0) return finalResult.moved();
        return new ValueBlockResult(
          finalResult.block,
          finalResult.place.clone(),
          {
            kind: ReactiveValueKind.SequenceExpression,
            instructions: allInstrs,
            id: finalResult.id,
            value: boxed<ReactiveValue>(finalResult.value),
          },
          finalResult.id,
        );
      }
    }
  }

  visitTestBlock(this: Pinned<Driver>, testBlockId: BlockId, loc: SourceLocation | null, terminalKind: string): TestBlockResult {
    const test = pinned(this.visitValueBlock(testBlockId, loc, null));
    const testBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      this.hir.body.blocks,
      test.block,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    const other = testBlock.terminal;
    if (other.kind === TerminalKind.Branch) {
      const { consequent, alternate, loc: branchLoc } = other;
      return new TestBlockResult(test, consequent, alternate, branchLoc);
    }
    throw new ThrownCompilerDiagnostic(
      CompilerDiagnostic.new(ErrorCategory.Invariant, `Expected a branch terminal for ${terminalKind} test block, got ${other.kind}`, null),
    );
  }

  visitValueBlockTerminal(this: Pinned<Driver>, terminal: Terminal): ValueTerminalResult {
    switch (terminal.kind) {
      case TerminalKind.Sequence: {
        const { block, fallthrough, id } = terminal;
        const blockResult = pinned(this.visitValueBlock(block, terminal.loc, fallthrough));
        return new ValueTerminalResult(blockResult.value, blockResult.place.moved(), fallthrough, id);
      }
      case TerminalKind.Optional: {
        const { optional, test, fallthrough, id, loc } = terminal;
        const testResult = this.visitTestBlock(test, loc, "optional");
        const consequent = pinned(this.visitValueBlock(testResult.consequent, loc, fallthrough));
        const call: ReactiveValue = {
          kind: ReactiveValueKind.SequenceExpression,
          instructions: pinned(
            recordsOver(
              recordsOf([
                new ReactiveInstruction(
                  testResult.test.id,
                  /* lvalue */ testResult.test.place.clone(),
                  testResult.test.value,
                  testResult.branchLoc,
                ),
              ]),
            ),
          ),
          id: consequent.id,
          value: boxed<ReactiveValue>(consequent.value),
        };
        return new ValueTerminalResult(
          { kind: ReactiveValueKind.OptionalExpression, value: boxed<ReactiveValue>(call), optional },
          consequent.place.moved(),
          fallthrough,
          id,
        );
      }
      case TerminalKind.Logical: {
        const { operator, test, fallthrough, id, loc } = terminal;
        const testResult = this.visitTestBlock(test, loc, "logical");
        const leftFinal = pinned(this.visitValueBlock(testResult.consequent, loc, fallthrough));
        const left: ReactiveValue = {
          kind: ReactiveValueKind.SequenceExpression,
          instructions: pinned(
            recordsOver(
              recordsOf([
                new ReactiveInstruction(testResult.test.id, /* lvalue */ testResult.test.place.clone(), testResult.test.value, loc),
              ]),
            ),
          ),
          id: leftFinal.id,
          value: boxed<ReactiveValue>(leftFinal.value),
        };
        const right = pinned(this.visitValueBlock(testResult.alternate, loc, fallthrough));
        return new ValueTerminalResult(
          {
            kind: ReactiveValueKind.LogicalExpression,
            operator,
            left: boxed<ReactiveValue>(left),
            right: boxed<ReactiveValue>(right.value),
          },
          leftFinal.place.moved(),
          fallthrough,
          id,
        );
      }
      case TerminalKind.Ternary: {
        const { test, fallthrough, id, loc } = terminal;
        const testResult = this.visitTestBlock(test, loc, "ternary");
        const consequent = pinned(this.visitValueBlock(testResult.consequent, loc, fallthrough));
        const alternate = pinned(this.visitValueBlock(testResult.alternate, loc, fallthrough));
        return new ValueTerminalResult(
          {
            kind: ReactiveValueKind.ConditionalExpression,
            test: boxed<ReactiveValue>(testResult.test.value),
            consequent: boxed<ReactiveValue>(consequent.value),
            alternate: boxed<ReactiveValue>(alternate.value),
          },
          consequent.place.moved(),
          fallthrough,
          id,
        );
      }
      case TerminalKind.MaybeThrow:
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(coldInvariant("Unexpected maybe-throw in visit_value_block_terminal", null, null)),
        );
      case TerminalKind.Label:
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(coldTodo("Support labeled statements combined with value blocks is not yet implemented", null)),
        );
      default:
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant("Unsupported terminal kind in value block", null, null)));
    }
  }

  extractValueBlockResult(
    this: Pinned<Driver>,
    instructions: Lasting<InstructionId[]>,
    blockId: BlockId,
    loc: SourceLocation | null,
  ): ValueBlockResult {
    let lastId: InstructionId;
    try {
      if (instructions.length === 0) throw new ThrownCompilerError(coldInvariant("Expected non-empty instructions", null, loc));
      lastId = instructions[instructions.length - 1];
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    const lastInstr = this.hir.instructions.room[lastId];
    const to = instructions.length - 1;
    const remaining = pinned(new Records<ReactiveInstruction>());
    remaining.reserve(to);
    for (let i = 0; i < to; i++) {
      const iid = instructions[i];
      const instr = this.hir.instructions.room[iid];
      const id = instr.id;
      const lvalue = pinned(instr.lvalue.clone());
      const reactiveValue: ReactiveValue = {
        kind: ReactiveValueKind.Instruction,
        value: cloneInstructionValue(instr.value),
      };
      const effects = instr.effects;
      effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null;
      remaining.push(new ReactiveInstruction(id, lvalue, reactiveValue, instr.loc));
    }
    // If the last instruction is a StoreLocal to a temporary (unnamed identifier),
    // convert it to a LoadLocal of the value being stored, matching the TS behavior.
    let value: ReactiveValue;
    const x = lastInstr.value;
    let place: Pinned<Place>;
    if (x.kind === InstructionValueKind.StoreLocal) {
      const { lvalue, value: storeValue } = x;
      const ident = this.env.identifiers.room[lvalue.place.identifier];
      if (ident.name === null) {
        value = {
          kind: ReactiveValueKind.Instruction,
          value: { kind: InstructionValueKind.LoadLocal, place: pinned(storeValue.clone()), loc: storeValue.loc },
        };
        place = lvalue.place.clone();
      } else {
        value = { kind: ReactiveValueKind.Instruction, value: cloneInstructionValue(lastInstr.value) };
        place = lastInstr.lvalue.clone();
      }
    } else {
      value = { kind: ReactiveValueKind.Instruction, value: cloneInstructionValue(lastInstr.value) };
      place = lastInstr.lvalue.clone();
    }
    const id = lastInstr.id;
    return remaining.length === 0
      ? new ValueBlockResult(blockId, place.moved(), value, id)
      : new ValueBlockResult(
          blockId,
          place.clone(),
          { kind: ReactiveValueKind.SequenceExpression, instructions: remaining, id, value: boxed<ReactiveValue>(value) },
          id,
        );
  }

  wrapWithSequence(
    this: Pinned<Driver>,
    instructions: Lasting<InstructionId[]>,
    continuation: Pinned<ValueBlockResult>,
    loc: SourceLocation | null,
  ): ValueBlockResult {
    if (instructions.length === 0) return continuation.moved();
    const reactiveInstrs = pinned(new Records<ReactiveInstruction>());
    reactiveInstrs.reserve(instructions.length);
    for (const instruction of instructions) {
      const instr = this.hir.instructions.room[instruction];
      const id = instr.id;
      const lvalue = pinned(instr.lvalue.clone());
      const reactiveValue: ReactiveValue = {
        kind: ReactiveValueKind.Instruction,
        value: cloneInstructionValue(instr.value),
      };
      const effects = instr.effects;
      effects !== null ? pinned(vecOf(effects.all().map(x => cloneAliasingEffect(x)))) : null;
      reactiveInstrs.push(new ReactiveInstruction(id, lvalue, reactiveValue, instr.loc));
    }
    return new ValueBlockResult(
      continuation.block,
      continuation.place.clone(),
      {
        kind: ReactiveValueKind.SequenceExpression,
        instructions: reactiveInstrs,
        id: continuation.id,
        value: boxed<ReactiveValue>(continuation.value),
      },
      continuation.id,
    );
  }

  /**
   * Converts the result of visit_value_block into a SequenceExpression that includes
   * the instruction with its lvalue. This is needed for for/for-of/for-in init/test
   * blocks where the instruction's lvalue assignment must be preserved.
   *
   * This also flattens nested SequenceExpressions that can occur from MaybeThrow
   * handling in try-catch blocks.
   *
   * TS: valueBlockResultToSequence()
   */
  valueBlockResultToSequence(this: Pinned<Driver>, result: Pinned<ValueBlockResult>, loc: SourceLocation | null): ReactiveValue {
    // Collect all instructions from potentially nested SequenceExpressions
    const instructions = pinned(new Records<ReactiveInstruction>());
    let innerValue = result.value;
    // Flatten nested SequenceExpressions
    for (;;) {
      const reactiveValue = innerValue;
      if (reactiveValue.kind === ReactiveValueKind.SequenceExpression) {
        const seqInstrs = reactiveValue.instructions;
        const value = reactiveValue.value;
        instructions.add(seqInstrs.all());
        innerValue = value.value;
      } else {
        break;
      }
    }
    // Only add the final instruction if the innermost value is not just a LoadLocal
    // of the same place we're storing to (which would be a no-op).
    const reactiveValue = innerValue;
    const isLoadOfSamePlace =
      reactiveValue.kind === ReactiveValueKind.Instruction &&
      reactiveValue.value.kind === InstructionValueKind.LoadLocal &&
      reactiveValue.value.place.identifier === result.place.identifier;
    if (!isLoadOfSamePlace) instructions.push(new ReactiveInstruction(result.id, /* lvalue */ result.place.moved(), innerValue, loc));
    return {
      kind: ReactiveValueKind.SequenceExpression,
      instructions,
      id: result.id,
      value: boxed<ReactiveValue>({
        kind: ReactiveValueKind.Instruction,
        value: { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Undefined }, loc },
      }),
    };
  }

  visitBreak(this: Pinned<Driver>, block: BlockId, id: EvaluationOrder, loc: SourceLocation | null): ReactiveStatement | null {
    const [targetBlock, targetKind]: [BlockId, ReactiveTerminalTargetKind] = this.cx.getBreakTarget(block);
    if (this.cx.scopeFallthroughs.has(targetBlock)) {
      if (targetKind !== ReactiveTerminalTargetKind.Implicit)
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(coldInvariant("Expected reactive scope to implicitly break to fallthrough", null, null)),
        );
      return null;
    }
    return {
      kind: ReactiveStatementKind.Terminal,
      value: new ReactiveTerminalStatement({ kind: ReactiveTerminalKind.Break, target: targetBlock, id, targetKind, loc }, null),
    };
  }

  visitContinue(this: Pinned<Driver>, block: BlockId, id: EvaluationOrder, loc: SourceLocation | null): ReactiveStatement {
    const result = this.cx.getContinueTarget(block);
    if (result === null) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, `Expected continue target to be scheduled for bb${block}`, null),
      );
    }
    const [targetBlock, targetKind] = result;
    return {
      kind: ReactiveStatementKind.Terminal,
      value: new ReactiveTerminalStatement({ kind: ReactiveTerminalKind.Continue, target: targetBlock, id, targetKind, loc }, null),
    };
  }
}

class ValueBlockResult implements Value {
  constructor(
    readonly block: BlockId,
    readonly place: Inline<Pinned<Place>>,
    readonly value: ReactiveValue,
    readonly id: EvaluationOrder,
  ) {}

  moved(): ValueBlockResult {
    return new ValueBlockResult(this.block, this.place.moved(), this.value, this.id);
  }
}

class TestBlockResult implements Value {
  constructor(
    readonly test: Pinned<ValueBlockResult>,
    readonly consequent: BlockId,
    readonly alternate: BlockId,
    readonly branchLoc: SourceLocation | null,
  ) {}
}

class ValueTerminalResult implements Value {
  constructor(
    readonly value: ReactiveValue,
    readonly place: Inline<Pinned<Place>>,
    readonly fallthrough: BlockId,
    readonly id: EvaluationOrder,
  ) {}
}

function emptyGotoInvariant(blockId: BlockId, loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.Invariant,
    "Unexpected empty block with `goto` terminal",
    `Block bb${blockId} is empty`,
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: "Unexpected empty block with `goto` terminal" });
}

/** Helper to get loc from a terminal */
function terminalLoc(terminal: Terminal): SourceLocation | null {
  switch (terminal.kind) {
    case TerminalKind.If:
      return terminal.loc;
    case TerminalKind.Branch:
      return terminal.loc;
    case TerminalKind.Logical:
      return terminal.loc;
    case TerminalKind.Ternary:
      return terminal.loc;
    case TerminalKind.Optional:
      return terminal.loc;
    case TerminalKind.Throw:
      return terminal.loc;
    case TerminalKind.Return:
      return terminal.loc;
    case TerminalKind.Goto:
      return terminal.loc;
    case TerminalKind.Switch:
      return terminal.loc;
    case TerminalKind.DoWhile:
      return terminal.loc;
    case TerminalKind.While:
      return terminal.loc;
    case TerminalKind.For:
      return terminal.loc;
    case TerminalKind.ForOf:
      return terminal.loc;
    case TerminalKind.ForIn:
      return terminal.loc;
    case TerminalKind.Label:
      return terminal.loc;
    case TerminalKind.Sequence:
      return terminal.loc;
    case TerminalKind.Unreachable:
      return terminal.loc;
    case TerminalKind.Unsupported:
      return terminal.loc;
    case TerminalKind.MaybeThrow:
      return terminal.loc;
    case TerminalKind.Scope:
      return terminal.loc;
    case TerminalKind.PrunedScope:
      return terminal.loc;
    case TerminalKind.Try:
      return terminal.loc;
  }
}

// From src/react_compiler/reactive_scopes/build_reactive_function.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
