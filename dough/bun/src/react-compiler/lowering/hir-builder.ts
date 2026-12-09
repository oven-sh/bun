"use on demand";
"use among threads";
import { bytesNear, isText } from "../../../rust/bytes.ts";
import { failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import type { Arrow } from "../../ast/e.ts";
import type { Arg, Fn, FnBody } from "../../ast/g.ts";
import {
  type AstRef,
  FlagsFunction,
  type Loc,
  type OfU64,
  RefTag,
  dataStoreDupeStr,
  refEq,
  refInnerIndex,
  refIsSymbol,
  refIsValid,
  refTag,
} from "../../ast/index.ts";
import { storeRefAsPtr, storeStrEq_267 } from "../../ast/nodes.ts";
import { type Scope as AstScopeScope, membersGet } from "../../ast/scope.ts";
import { type AstSymbol, Kind } from "../../ast/symbol.ts";
import { astAllocTake, astAllocVec, astAllocVec2 } from "../../bun-alloc/index.ts";
import {
  ArrayHashMap,
  AutoContext,
  arrayHashMapAstRefIdentifierIdAutoContextAstAllocDefault_Default,
  arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default,
} from "../../collections/array-hash-map.ts";
import { ownPosition } from "../../common/traits.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import "../../model/rustc-hash.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  CompilerErrorDetail,
  ErrorCategory,
  SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldInvariant,
  coldTodo,
  invariant,
} from "../diagnostics/index.ts";
import {
  markInstructionIds,
  markPredecessors,
  removeDeadDoWhileStatements,
  removeUnnecessaryTryCatch,
  removeUnreachableForUpdates,
  reversePostorderBlocks,
} from "../hir/cfg-utils.ts";
import { BindingRename, type Environment } from "../hir/environment.ts";
import { type IdMap, idMapBlockIdBasicBlockAstAllocDefault_Default, idMapBlockIdUnitAstAllocDefault_Default } from "../hir/id-map.ts";
import {
  BasicBlock,
  type BindingKind,
  type BlockId,
  BlockKind,
  Effect,
  HIR,
  type IdentifierId,
  type IdentifierName,
  IdentifierNameKind,
  type Instruction,
  type InstructionId,
  InstructionValueKind,
  type Phi,
  Place,
  type Terminal,
  TerminalKind,
  type VariableBinding,
  VariableBindingKind,
  terminalLoc,
} from "../hir/index.ts";
import {
  arrayHashMapEntriesInsert_AstRefIdentifierId2,
  arrayHashMapPosition_AstRefIdentifierId2,
  arrayHashMapPosition_AstRefVariableBinding2,
  arrayHashMapValues,
  indexMapContainsKey,
  indexMapDefault,
  indexMapGet,
  newIndexMap,
  newIndexSet,
} from "../index.ts";
import type { Host } from "../program.ts";

const CONVERT_BINDING_KIND_TABLE: Inline<Lasting<BindingKind[]>, 24> = [
  7, 0, 5, 1, 5, 7, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 4, 2, 7, 1,
];

export function isAlwaysReservedWord(s: string): boolean {
  if (
    s === "break" ||
    s === "case" ||
    s === "catch" ||
    s === "continue" ||
    s === "debugger" ||
    s === "default" ||
    s === "do" ||
    s === "else" ||
    s === "finally" ||
    s === "for" ||
    s === "function" ||
    s === "if" ||
    s === "in" ||
    s === "instanceof" ||
    s === "new" ||
    s === "return" ||
    s === "switch" ||
    s === "this" ||
    s === "throw" ||
    s === "try" ||
    s === "typeof" ||
    s === "var" ||
    s === "void" ||
    s === "while" ||
    s === "with" ||
    s === "class" ||
    s === "const" ||
    s === "enum" ||
    s === "export" ||
    s === "extends" ||
    s === "import" ||
    s === "super" ||
    s === "null" ||
    s === "true" ||
    s === "false" ||
    s === "delete"
  )
    return true;
  return false;
}

export function reservedIdentifierDiagnostic(name: string): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.Syntax,
    "Expected a non-reserved identifier name",
    `\`${name}\` is a reserved word in JavaScript and cannot be used as an identifier name`,
  ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc: null, message: "reserved word" });
}

/**
 * Bun's `Loc` is a byte offset; upstream's `SourceLocation` has `{line, column}`.
 * The compiler only uses the end position for diagnostic span width, so a
 * start-only location with the byte offset in `Position.index` is sufficient.
 */
export function convertLoc(loc: Loc): SourceLocation | null {
  "use inline";
  if (loc < 0) return null;
  const pos: u32 | null = loc >>> 0;
  return new SourceLocation(pos, pos);
}

function convertBindingKind(kind: Kind): BindingKind {
  return CONVERT_BINDING_KIND_TABLE[kind];
}

export const enum FunctionNodeKind {
  Function,
  Arrow,
}
export type FunctionNode =
  | { readonly kind: FunctionNodeKind.Function; readonly value: Pinned<Fn> }
  | { readonly kind: FunctionNodeKind.Arrow; readonly value: Pinned<Arrow> };

export function functionNodeArgs(self: FunctionNode): Lasting<Pinned<Arg>[]> {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return self.value.args;
  return self.value.args;
}

export function functionNodeBody(self: FunctionNode): FnBody {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return self.value.body;
  return self.value.body;
}

export function functionNodeIsAsync(self: FunctionNode): boolean {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return (self.value.flags & (1 << FlagsFunction.IsAsync)) !== 0;
  return self.value.isAsync;
}

export function functionNodeIsGenerator(self: FunctionNode): boolean {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return (self.value.flags & (1 << FlagsFunction.IsGenerator)) !== 0;
  return false;
}

export function functionNodeHasRestArg(self: FunctionNode): boolean {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return (self.value.flags & (1 << FlagsFunction.HasRestArg)) !== 0;
  return self.value.hasRestArg;
}

export function functionNodeHasReactHooksSuppression(self: FunctionNode): boolean {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return (self.value.flags & (1 << FlagsFunction.HasReactHooksSuppression)) !== 0;
  return self.value.hasReactHooksSuppression;
}

export function functionNodeLoc(self: FunctionNode): Loc {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return self.value.body.loc;
  return self.value.body.loc;
}

/**
 * Loc that keys the parser's `FunctionArgs` scope for this function.
 * For `G.Fn` this is `openParensLoc`; arrows have no stable field so
 * callers fall back via `HirBuilder.pushScope`'s no-op-on-miss.
 */
export function functionNodeArgsLoc(self: FunctionNode): Loc {
  "use inline";
  if (self.kind === FunctionNodeKind.Function) return self.value.openParensLoc;
  return self.value.body.loc;
}

export function functionNodeNameRef(self: FunctionNode): AstRef | null {
  if (self.kind === FunctionNodeKind.Function) {
    const name = self.value.name;
    return name !== null && refIsValid(name.ref_) ? name.ref_ : null;
  }
  return null;
}

const enum ScopeKind {
  Loop,
  Label,
  Switch,
}
type Scope =
  | { readonly kind: ScopeKind.Loop; readonly label: string | null; readonly continueBlock: BlockId; readonly breakBlock: BlockId }
  | { readonly kind: ScopeKind.Label; readonly label: string; readonly breakBlock: BlockId }
  | { readonly kind: ScopeKind.Switch; readonly label: string | null; readonly breakBlock: BlockId };

function scopeLabel_231(self: Scope): string | null {
  switch (self.kind) {
    case ScopeKind.Loop: {
      const label = self.label;
      return label !== null ? label : null;
    }
    case ScopeKind.Label:
      return self.label;
    case ScopeKind.Switch: {
      const label = self.label;
      return label !== null ? label : null;
    }
  }
}

function scopeBreakBlock(self: Scope): BlockId {
  switch (self.kind) {
    case ScopeKind.Loop:
      return self.breakBlock;
    case ScopeKind.Label:
      return self.breakBlock;
    case ScopeKind.Switch:
      return self.breakBlock;
  }
}

class WipBlock implements Value {
  constructor(
    public id: BlockId,
    readonly instructions: Inline<Pinned<Vec<InstructionId>>>,
    public kind: BlockKind,
  ) {}

  swapWith(this: Pinned<WipBlock>, other: Pinned<WipBlock>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): WipBlock {
    return new WipBlock(this.id, this.instructions.moved(), this.kind);
  }

  become(this: Pinned<WipBlock>, other: WipBlock): void {
    this.id = other.id;
    this.instructions.become(other.instructions);
    this.kind = other.kind;
  }
}

function newBlock(id: BlockId, kind: BlockKind): WipBlock {
  return new WipBlock(id, astAllocVec<InstructionId>(), kind);
}

export class HirBuilder implements Value {
  constructor(
    readonly completed: Inline<Pinned<IdMap<BlockId, Pinned<BasicBlock>>>>,
    readonly current: Inline<Pinned<WipBlock>>,
    readonly entry: BlockId,
    readonly scopes: Inline<Pinned<Vec<Scope>>>,
    /**
     * Context identifiers: variables captured from an outer scope.
     * Maps the outer scope's binding `Ref` to the source location where it was referenced.
     */
    readonly context: Inline<Pinned<ArrayHashMap<AstRef, SourceLocation | null>>>,
    /** Resolved bindings: maps a `Ref` to the HIR IdentifierId created for it. */
    readonly bindings: Inline<Pinned<ArrayHashMap<AstRef, IdentifierId>>>,
    readonly env: Pinned<Environment>,
    readonly host: Host,
    readonly typeCasts: Lasting<[Loc, Loc][]>,
    readonly targetsWithDefaults: Lasting<[Loc, Loc][]>,
    readonly parentheses: Lasting<[Loc, Loc][]>,
    readonly exceptionHandlerStack: Inline<Pinned<Vec<BlockId>>>,
    /** Flat instruction table being built up. */
    readonly instructionTable: Inline<Pinned<Vec<Pinned<Instruction>>>>,
    /** The scope of the function being compiled (for context identifier checks). */
    readonly functionScope: Pinned<AstScopeScope>,
    /** The scope of the outermost component/hook function. */
    readonly componentScope: Pinned<AstScopeScope>,
    /**
     * Current lexical scope stack (top = innermost). Used by `resolveRef` to
     * resolve `RefTag.SourceContentsSlice` identifier references — this hook
     * runs before the visit pass that would normally rewrite them to
     * `RefTag.Symbol`.
     */
    readonly scopeStack: Inline<Pinned<Vec<Pinned<AstScopeScope>>>>,
    /**
     * Set of `Ref`s for variables declared in scopes between component_scope
     * and any inner function scope, that are referenced from an inner function scope.
     * These need StoreContext/LoadContext instead of StoreLocal/LoadLocal.
     */
    public contextIdentifiers: Pinned<Rc<Pinned<HashSet<AstRef, typeof OfU64>>, Pinned<HashSet<AstRef, typeof OfU64>>>>,
    /**
     * ES-module import bindings keyed by clause-item `Ref`. Populated from the
     * module's `SImport` statements before lowering so `resolveIdentifier`
     * can return `ImportSpecifier`/`ImportDefault`/`ImportNamespace` (and thus
     * reach `Environment.resolveModuleType`) when `Symbol.namespaceAlias`
     * is absent — which it is for plain `import {x} from 'm'` outside HMR.
     */
    readonly importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  ) {}

  static new(
    env: Pinned<Environment>,
    host: Host,
    functionScope: Pinned<AstScopeScope>,
    componentScope: Pinned<AstScopeScope>,
    contextIdentifiers: Pinned<Rc<Pinned<HashSet<AstRef, typeof OfU64>>, Pinned<HashSet<AstRef, typeof OfU64>>>>,
    bindings: Pinned<ArrayHashMap<AstRef, IdentifierId>> | null,
    importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
    entryBlockKind: BlockKind | null,
  ): HirBuilder {
    const entry = env.nextBlockId();
    const kind = entryBlockKind ?? BlockKind.Block;
    return new HirBuilder(
      /* completed */ newIndexMap<IdMap<BlockId, Pinned<BasicBlock>>>(idMapBlockIdBasicBlockAstAllocDefault_Default),
      /* current */ newBlock(entry, kind),
      entry,
      /* scopes */ new Vec<Scope>(),
      newIndexMap(arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default),
      (bindings ?? pinned(ArrayHashMap.default2<AstRef, IdentifierId, AutoContext, typeof AutoContext>(AutoContext))).moved(),
      env,
      host,
      host.typeCasts(),
      host.targetsWithDefaults(),
      host.parentheses(),
      /* exceptionHandlerStack */ new Vec<u32>(),
      astAllocVec<Pinned<Instruction>>(),
      functionScope,
      componentScope,
      /* scopeStack */ vecOf<Pinned<AstScopeScope>>([functionScope]),
      contextIdentifiers,
      importBindings,
    );
  }

  getHost(this: Pinned<HirBuilder>): Host {
    return this.host;
  }

  typeCastAround(this: Pinned<HirBuilder>, operand: Loc): Loc | null {
    const casts = this.typeCasts;
    const at = searchBy(casts, x => {
      return orderOf(x[0], operand);
    });
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    if (result >= casts.length) return null;
    return casts[result][1];
  }

  parenthesesAround(this: Pinned<HirBuilder>, inner: Loc): Loc | null {
    const all = this.parentheses;
    const at = searchBy(all, x => {
      return orderOf(x[0], inner);
    });
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    if (result >= all.length) return null;
    return all[result][1];
  }

  /** The place of `x = d` for that of its `x`. What has no default has its own. */
  withDefault(this: Pinned<HirBuilder>, target: Loc): Loc {
    const all = this.targetsWithDefaults;
    const at = searchBy(all, x => {
      return orderOf(x[0], target);
    });
    const result = at instanceof ThrownUsize ? null : at;
    const loc = result !== null ? (result < all.length ? all[result] : null) : null;
    return loc !== null ? loc[1] : target;
  }

  /**
   * Push the lexical scope keyed at `loc`. If the host has no scope at that
   * loc, the current top is re-pushed so `popScope` always balances.
   */
  pushScope(this: Pinned<HirBuilder>, loc: Loc): void {
    const next = this.host.scopeForLoc(loc) ?? this.currentScope();
    this.scopeStack.push(next);
  }

  popScope(this: Pinned<HirBuilder>): void {
    if (this.scopeStack.length > 0) this.scopeStack.pop();
  }

  currentScope(this: Pinned<HirBuilder>): Pinned<AstScopeScope> {
    "use inline";
    if (this.scopeStack.length === 0) unreachable();
    return this.scopeStack.room[this.scopeStack.length - 1];
  }

  /**
   * Resolve a `Ref` to its canonical `RefTag.Symbol` form.
   *
   * This hook runs before the parser's visit pass, so identifier
   * *references* still carry `RefTag.SourceContentsSlice` (a byte-range
   * into source text) rather than the resolved symbol ref. Walk the scope
   * chain from `currentScope()` to find the declaring `Member`.
   */
  resolveRef(this: Pinned<HirBuilder>, ref_: AstRef): AstRef {
    if (refTag(ref_) === RefTag.Symbol) return ref_;
    const name = this.host.refName(ref_);
    let scope: Pinned<AstScopeScope> | null = this.currentScope();
    for (;;) {
      if (scope === null) break;
      const member = membersGet(scope.members, name);
      if (member !== null) return member.ref_;
      const parent: Pinned<AstScopeScope> | null = scope.parent;
      scope = parent !== null ? storeRefAsPtr<Pinned<AstScopeScope>>(parent)! : null;
    }
    return ref_;
  }

  setContext(this: Pinned<HirBuilder>, context: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>): void {
    this.context.become(context);
  }

  addContextIdentifier(this: Pinned<HirBuilder>, ref_: AstRef): void {
    const ref2 = this.resolveRef(ref_);
    Rc.makeMut_2(this.contextIdentifiers).insert(ref2);
  }

  hostAndEnvMut(this: Pinned<HirBuilder>): [Host, Pinned<Environment>] {
    return [this.host, this.env];
  }

  /** For the builder of a nested function, which starts with the bindings of this one. */
  takeBindings(this: Pinned<HirBuilder>): ArrayHashMap<AstRef, IdentifierId> {
    const old = pinned(this.bindings.moved());
    this.bindings.become(indexMapDefault(arrayHashMapAstRefIdentifierIdAutoContextAstAllocDefault_Default));
    return old.moved();
  }

  /** What `takeBindings` gave, and the bindings that the nested function added. */
  putBindings(this: Pinned<HirBuilder>, childBindings: Pinned<ArrayHashMap<AstRef, IdentifierId>>): void {
    this.bindings.become(childBindings);
  }

  push(this: Pinned<HirBuilder>, instruction: Pinned<Instruction>): void {
    const loc = instruction.loc;
    const instrId = this.instructionTable.length;
    this.instructionTable.push(instruction);
    this.current.instructions.push(instrId);
    if (this.exceptionHandlerStack.length > 0) {
      const handler = this.exceptionHandlerStack.room[this.exceptionHandlerStack.length - 1];
      const continuation = pinned(this.reserve(this.current.kind));
      this.terminateWithContinuation(
        { kind: TerminalKind.MaybeThrow, continuation: continuation.id, handler, id: 0, loc, effects: null },
        continuation,
      );
    }
  }

  terminate(this: Pinned<HirBuilder>, terminal: Terminal, nextBlockKind: BlockKind | null): BlockId {
    const wip = pinned(this.current.moved());
    this.current.become(newBlock(0xffffffff, BlockKind.Block));
    const blockId = wip.id;
    this.completed.insert(
      blockId,
      new BasicBlock(
        wip.kind,
        blockId,
        wip.instructions.moved(),
        terminal,
        /* preds */ newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default),
        astAllocVec2<Pinned<Phi>>(),
      ),
    );
    if (nextBlockKind !== null) {
      const nextId = this.env.nextBlockId();
      this.current.become(newBlock(nextId, nextBlockKind));
    }
    return blockId;
  }

  terminateWithContinuation(this: Pinned<HirBuilder>, terminal: Terminal, continuation: Pinned<WipBlock>): void {
    this.current.swapWith(continuation);
    const blockId = continuation.id;
    this.completed.insert(
      blockId,
      new BasicBlock(
        continuation.kind,
        blockId,
        continuation.instructions.moved(),
        terminal,
        /* preds */ newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default),
        astAllocVec2<Pinned<Phi>>(),
      ),
    );
  }

  reserve(this: Pinned<HirBuilder>, kind: BlockKind): WipBlock {
    "use inline";
    const id = this.env.nextBlockId();
    return newBlock(id, kind);
  }

  tryEnterReserved(this: Pinned<HirBuilder>, wip: Pinned<WipBlock>, f: (a: Pinned<HirBuilder>) => Terminal): void {
    this.current.swapWith(wip);
    const terminal = f(this);
    this.current.swapWith(wip);
    this.completed.insert(
      wip.id,
      new BasicBlock(
        wip.kind,
        wip.id,
        wip.instructions.moved(),
        terminal,
        /* preds */ newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default),
        astAllocVec2<Pinned<Phi>>(),
      ),
    );
  }

  tryEnter(this: Pinned<HirBuilder>, kind: BlockKind, f: (a: Pinned<HirBuilder>, b: BlockId) => Terminal): BlockId {
    const wip = pinned(this.reserve(kind));
    const wipId = wip.id;
    this.tryEnterReserved(wip, this_ => f(this_, wipId));
    return wipId;
  }

  tryEnterTryCatch(this: Pinned<HirBuilder>, handler: BlockId, f: (a: Pinned<HirBuilder>) => void): void {
    this.exceptionHandlerStack.push(handler);
    const result = failureOf(() => f(this), ThrownCompilerDiagnostic);
    if (this.exceptionHandlerStack.length > 0) this.exceptionHandlerStack.pop();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  }

  resolveThrowHandler(this: Pinned<HirBuilder>): BlockId | null {
    "use inline";
    return this.exceptionHandlerStack.length > 0 ? this.exceptionHandlerStack.room[this.exceptionHandlerStack.length - 1] : null;
  }

  loopScope(
    this: Pinned<HirBuilder>,
    label: string | null,
    continueBlock: BlockId,
    breakBlock: BlockId,
    f: (a: Pinned<HirBuilder>) => Terminal,
  ): Terminal {
    this.scopes.push({ kind: ScopeKind.Loop, label, continueBlock, breakBlock });
    const value = f(this);
    let last: Scope;
    try {
      if (this.scopes.length === 0) throw new ThrownCompilerError(coldInvariant("Mismatched loop scope: stack empty", null, null));
      const scope = this.scopes.pop();
      last = scope;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    if (last.kind === ScopeKind.Loop) {
      const { label: l, continueBlock: c, breakBlock: b } = last;
      invariant(l === label && c === continueBlock && b === breakBlock, "Mismatched loop scope");
    } else {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, "Mismatched loop scope: expected Loop, got other", null),
      );
    }
    return value;
  }

  labelScope(this: Pinned<HirBuilder>, label: string, breakBlock: BlockId, f: (a: Pinned<HirBuilder>) => void): void {
    this.scopes.push({ kind: ScopeKind.Label, label, breakBlock });
    f(this);
    let last: Scope;
    try {
      if (this.scopes.length === 0) throw new ThrownCompilerError(coldInvariant("Mismatched label scope: stack empty", null, null));
      const scope = this.scopes.pop();
      last = scope;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    if (last.kind === ScopeKind.Label) {
      const { label: l, breakBlock: b } = last;
      invariant(l === label && b === breakBlock, "Mismatched label scope");
    } else {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, "Mismatched label scope: expected Label, got other", null),
      );
    }
  }

  switchScope(this: Pinned<HirBuilder>, label: string | null, breakBlock: BlockId, f: (a: Pinned<HirBuilder>) => Terminal): Terminal {
    this.scopes.push({ kind: ScopeKind.Switch, label, breakBlock });
    const value = f(this);
    let last: Scope;
    try {
      if (this.scopes.length === 0) throw new ThrownCompilerError(coldInvariant("Mismatched switch scope: stack empty", null, null));
      const scope = this.scopes.pop();
      last = scope;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    if (last.kind === ScopeKind.Switch) {
      const { label: l, breakBlock: b } = last;
      invariant(l === label && b === breakBlock, "Mismatched switch scope");
    } else {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(ErrorCategory.Invariant, "Mismatched switch scope: expected Switch, got other", null),
      );
    }
    return value;
  }

  lookupBreak(this: Pinned<HirBuilder>, label: string | null): BlockId {
    const all = this.scopes.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const scope = all[i];
      if ((scope.kind === ScopeKind.Loop || scope.kind === ScopeKind.Switch) && label === null) return scopeBreakBlock(scope);
      if (label !== null && scopeLabel_231(scope) === label) return scopeBreakBlock(scope);
      continue;
    }
    throw new ThrownCompilerDiagnostic(
      CompilerDiagnostic.new(ErrorCategory.Invariant, "Expected a loop or switch to be in scope for break", null),
    );
  }

  lookupContinue(this: Pinned<HirBuilder>, label: string | null): BlockId {
    const all = this.scopes.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const scope = all[i];
      if (scope.kind === ScopeKind.Loop) {
        const { label: scopeLabel, continueBlock } = scope;
        if (label === null || label === (scopeLabel !== null ? scopeLabel : null)) return continueBlock;
      } else if (label !== null && scopeLabel_231(scope) === label) {
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.new(ErrorCategory.Invariant, "Continue may only refer to a labeled loop", null),
        );
      }
    }
    throw new ThrownCompilerDiagnostic(
      CompilerDiagnostic.new(ErrorCategory.Invariant, "Expected a loop to be in scope for continue", null),
    );
  }

  makeTemporary(this: Pinned<HirBuilder>, loc: SourceLocation | null): IdentifierId {
    "use inline";
    const id = this.env.nextIdentifierId();
    this.env.identifiers.room[id].loc = loc;
    return id;
  }

  recordError(this: Pinned<HirBuilder>, error: CompilerErrorDetail): void {
    this.env.recordError(error);
  }

  recordDiagnostic(this: Pinned<HirBuilder>, diagnostic: Pinned<CompilerDiagnostic>): void {
    "use inline";
    this.env.recordDiagnostic(diagnostic);
  }

  build(this: Pinned<HirBuilder>): [Pinned<HIR>, Pinned<Vec<Pinned<Instruction>>>, Pinned<ArrayHashMap<AstRef, IdentifierId>>] {
    const old = pinned(this.completed.moved());
    this.completed.become(indexMapDefault(idMapBlockIdBasicBlockAstAllocDefault_Default));
    const hir = pinned(new HIR(this.entry, old.moved()));
    const instructions = pinned(astAllocTake(this.instructionTable));
    let unordered: Pinned<IdMap<BlockId, Pinned<BasicBlock>>>;
    try {
      unordered = reversePostorderBlocks(hir);
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
    const all = unordered.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = unordered.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(all.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const id = all[i];
      const block = entriesValues[i];
      if (!indexMapContainsKey<BlockId, IdMap<BlockId, Pinned<BasicBlock>>>(hir.blocks, id, ownPosition)) {
        const functionExpr =
          block.instructions.all().find(item => instructions.room[item].value.kind === InstructionValueKind.FunctionExpression) ?? null;
        if (functionExpr !== null) {
          const at = this.env.config.unreachableCodeIsReportedAtItsFunction
            ? functionExpr
            : block.instructions.length > 0
              ? block.instructions.room[0]
              : null;
          const sourceLocation = at !== null ? instructions.room[at].loc : null;
          const loc2 = sourceLocation ?? terminalLoc(block.terminal) ?? null;
          this.env.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "Support functions with unreachable code that may contain hoisted declarations",
              /* description */ null,
              loc2,
              /* suggestions */ null,
            ),
          );
        }
      }
    }
    removeUnreachableForUpdates(hir);
    removeDeadDoWhileStatements(hir);
    removeUnnecessaryTryCatch(hir);
    markInstructionIds(hir, instructions.all());
    markPredecessors(hir);
    const bindings = pinned(this.bindings.moved());
    return [hir, instructions, bindings];
  }

  symbol(this: Pinned<HirBuilder>, ref_: AstRef): Pinned<AstSymbol> | null {
    const ref2 = this.resolveRef(ref_);
    if (!refIsSymbol(ref2)) return null;
    const all = this.host.symbols();
    const at = refInnerIndex(ref2);
    return at < all.length ? all[at] : null;
  }

  refName(this: Pinned<HirBuilder>, ref_: AstRef): string {
    "use inline";
    const bytes = this.host.refName(ref_);
    if (!isUtf8(bytes)) throw new ThrownCompilerError(coldTodo("non-utf8 identifier", null));
    return latin1(bytes);
  }

  /**
   * Map a `Ref` to an HIR IdentifierId.
   *
   * On first encounter, creates a new Identifier with the symbol's name and a
   * fresh id. On subsequent encounters, returns the cached IdentifierId.
   */
  resolveBinding(this: Pinned<HirBuilder>, ref_: AstRef): IdentifierId {
    return this.resolveBindingWithLoc(ref_, null);
  }

  resolveBindingWithLoc(this: Pinned<HirBuilder>, ref_: AstRef, loc: SourceLocation | null): IdentifierId {
    const ref2 = this.resolveRef(ref_);
    const name = this.host.refName(ref2);
    if (isText(name, "fbt")) {
      const identifierId = indexMapGet(this.bindings, ref2, arrayHashMapPosition_AstRefIdentifierId2, arrayHashMapValues);
      let shouldRecordFbtError: boolean;
      if (identifierId !== null) {
        const name = this.env.identifiers.room[identifierId].name;
        if (name !== null && name.kind === IdentifierNameKind.Named) {
          const resolvedName = name.value;
          shouldRecordFbtError = storeStrEq_267(resolvedName, letters("fbt"));
        } else {
          shouldRecordFbtError = false;
        }
      } else {
        shouldRecordFbtError = true;
      }
      if (shouldRecordFbtError)
        this.env.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ "Support local variables named `fbt`",
            /* description */ "Local variables named `fbt` may conflict with the fbt plugin and are not yet supported",
            loc,
            /* suggestions */ null,
          ),
        );
    }
    const identifierId = indexMapGet(this.bindings, ref2, arrayHashMapPosition_AstRefIdentifierId2, arrayHashMapValues);
    if (identifierId !== null) return identifierId;
    if (!isUtf8(name)) throw new ThrownCompilerError(coldTodo("non-utf8 identifier", null));
    const name2 = latin1(name);
    if (isAlwaysReservedWord(name2)) throw new ThrownCompilerError(CompilerError.from(reservedIdentifierDiagnostic(name2)));
    // The first of `name`, `name_0`, `name_1`, .. that no binding has.
    let candidate = name2;
    const firstUntried = this.env.bindingNames.lookUp(name);
    if (firstUntried !== undefined) {
      let index: u32 = firstUntried;
      for (;;) {
        candidate = `${name2}_${index}`;
        index = (index + 1) >>> 0;
        if (!this.env.bindingNames.has(bytesNear(candidate))) break;
      }
      this.env.bindingNames.insert(name, index);
    }
    const storedCandidate = candidate === name2 ? name : dataStoreDupeStr(bytesNear(candidate));
    if (candidate !== name2) {
      const start = loc !== null ? loc.start : null;
      if (start !== null) this.env.renames.push(new BindingRename());
    }
    const id = this.env.nextIdentifierId();
    this.env.identifiers.room[id].name = { kind: IdentifierNameKind.Named, value: storedCandidate } as IdentifierName | null;
    if (loc !== null) this.env.identifiers.room[id].loc = loc as SourceLocation | null;
    this.env.bindingNames.insert(storedCandidate, 0);
    arrayHashMapEntriesInsert_AstRefIdentifierId2(this.bindings, ref2, id);
    return id;
  }

  setIdentifierDeclarationLoc(this: Pinned<HirBuilder>, id: IdentifierId, loc: SourceLocation | null): void {
    "use inline";
    if (loc !== null) this.env.identifiers.room[id].loc = loc as SourceLocation | null;
  }

  /**
   * Resolve an identifier reference (`Ref`) to a VariableBinding.
   *
   * Bun's parser already resolved every reference, so the `Ref` directly
   * indexes the symbol table; this maps `symbol::Kind` to the HIR's
   * Global/Import* /ModuleLocal/Identifier classification.
   */
  resolveIdentifier(this: Pinned<HirBuilder>, ref_: AstRef, loc: SourceLocation | null): VariableBinding {
    const ref2 = this.resolveRef(ref_);
    const sym = this.symbol(ref2);
    if (sym === null) throw new ThrownCompilerError(coldTodo("Unresolved symbol reference", loc));
    const name = sym.originalName;
    switch (sym.kind) {
      case Kind.Unbound:
      case Kind.Arguments:
        return { kind: VariableBindingKind.Global, name };
      case Kind.TsEnum:
      case Kind.TsNamespace:
        return { kind: VariableBindingKind.Global, name };
      case Kind.Import: {
        const alias = sym.namespaceAlias;
        if (alias !== null) {
          const all = this.host.importRecords();
          const at = alias.value.importRecordIndex;
          if (at < all.length) {
            const record = all[at];
            const module = record.path.text;
            const imported = alias.value.alias;
            return isText(imported, "default")
              ? { kind: VariableBindingKind.ImportDefault, name, module }
              : { kind: VariableBindingKind.ImportSpecifier, name, module, imported };
          }
        }
        // `namespaceAlias` is only populated by `scanImports` (after
        // visit) or under HMR, so it is usually absent here. Consult
        // the `Ref → ImportSpecifier/Default/Namespace` map collected
        // from the module's `SImport` clauses so
        // `Environment.getGlobalDeclaration` can route through
        // `resolveModuleType` for typed modules (e.g. shared-runtime
        // `graphql` → Primitive). Falling back to `Global` keeps the
        // React-globals-by-local-name behaviour for unmapped imports;
        // `ModuleLocal` stays reserved for true module-scope
        // declarations below.
        const binding = indexMapGet(this.importBindings, ref2, arrayHashMapPosition_AstRefVariableBinding2, arrayHashMapValues);
        if (binding !== null) return binding;
        const namespace = this.host.namespaceOfImportItem(ref2);
        if (namespace !== null) {
          const variableBinding = indexMapGet(
            this.importBindings,
            namespace,
            arrayHashMapPosition_AstRefVariableBinding2,
            arrayHashMapValues,
          );
          if (variableBinding !== null && variableBinding.kind === VariableBindingKind.ImportNamespace) {
            return { kind: VariableBindingKind.ImportSpecifier, name, module: variableBinding.module, imported: name };
          }
        }
        return { kind: VariableBindingKind.Global, name };
      }
    }
    if (this.host.isModuleLevel(ref2)) return { kind: VariableBindingKind.ModuleLocal, name };
    // Module-scope generated symbols (jsx-runtime `jsx`/`jsxDEV`/`Fragment`,
    // compiler-runtime `c`, etc.) are minted by the parser's visit pass after
    // `collectImportBindings` runs, so they are absent from both `members`
    // and `importBindings`. They are module-level imports, not locals —
    // classify them as Global so inference initializes them as Frozen instead
    // of tripping the "Expected value kind to be initialized" invariant.
    if (
      this.host
        .moduleScope()
        .generated.all()
        .some(other => refEq(other, ref2))
    ) {
      return { kind: VariableBindingKind.Global, name };
    }
    const bindingKind = convertBindingKind(sym.kind);
    const identifierId = this.resolveBindingWithLoc(ref2, loc);
    return { kind: VariableBindingKind.Identifier, identifier: identifierId, bindingKind };
  }

  /**
   * Check if a `Ref` resolves to a context identifier (captured from an
   * enclosing function scope).
   */
  isContextIdentifier(this: Pinned<HirBuilder>, ref_: AstRef): boolean {
    const ref2 = this.resolveRef(ref_);
    if (refIsSymbol(ref2) && this.host.isModuleLevel(ref2)) return false;
    return this.contextIdentifiers.it.value.has(ref2);
  }

  isContextBinding(this: Pinned<HirBuilder>, ref_: AstRef): boolean {
    return this.isContextIdentifier(ref_);
  }
}

export function createTemporaryPlace(env: Pinned<Environment>, loc: SourceLocation | null): Place {
  "use inline";
  const id = env.nextIdentifierId();
  env.identifiers.room[id].loc = loc;
  return new Place(/* identifier */ id, Effect.Unknown, /* reactive */ false, /* loc */ null);
}

// From src/react_compiler/lowering/hir_builder.rs:
// Port of `react_compiler_lowering/hir_builder.rs` — see ../DESIGN.md.
