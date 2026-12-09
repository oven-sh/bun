"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { CompilerError, type SourceLocation, ThrownCompilerDiagnostic, ThrownCompilerError, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  IdBitSet,
  IdMap,
  idMapDeclarationIdUnitAstAllocDefault_Default,
  idMapEntriesInsert_DeclarationIdUnit,
  idMapEntriesInsert_ScopeIdUnit,
  idMapScopeIdUnitAstAllocDefault_Default,
} from "../hir/id-map.ts";
import {
  ArrayPatternElementKind,
  type DeclarationId,
  Effect,
  type EvaluationOrder,
  type IdentifierId,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  JsxAttributeKind,
  JsxTagKind,
  ObjectPropertyOrSpreadKind,
  type OfIdentifierId,
  OfScopeId,
  type Pattern,
  PatternKind,
  Place,
  type ScopeId,
  effectIsMutable,
  isArrayType,
  isPrimitiveType,
  paramPatternPlace,
  placeOrSpreadPlace,
  withPrunedOfInstructionValue,
} from "../hir/index.ts";
import type { HookKind } from "../hir/object-shape.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  ReactiveValueKind,
  getValueOfReactiveValue,
} from "../hir/reactive.ts";
import { operands } from "../hir/visitors.ts";
import { indexSetDefault, indexSetInsert, newIndexSet } from "../index.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import {
  ReactiveFunctionTransformTraverseInstruction,
  ReactiveFunctionTransformVisitScope,
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorTraverseScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitValue,
  type Transformed,
  TransformedKind,
  reactiveFunctionVisitorTraverseValue_CollectDependenciesVisitor2,
  reactiveFunctionVisitorVisitBlock_CollectDependenciesVisitor2,
  transformReactiveFunction,
  traverseTerminal2,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Prunes reactive scopes whose outputs don't escape.
 * TS: `pruneNonEscapingScopes`
 */
export function pruneNonEscapingScopes(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  // First build up a map of which instructions are involved in creating which values,
  // and which values are returned.
  const state = pinned(CollectState.new());
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const identifier = env.identifiers.room[place.identifier];
    state.declare(identifier.declarationId);
  }
  const visitor = CollectDependenciesVisitor.new(env);
  let visitorState: [Pinned<CollectState>, Pinned<Vec<ScopeId>>] = [state, pinned(new Vec<u32>())];
  const ref = new Ref<[Pinned<CollectState>, Pinned<Vec<u32>>]>(visitorState);
  visitReactiveFunction<CollectDependenciesVisitor, Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>>(
    func,
    visitor,
    ref,
    reactiveFunctionVisitorVisitBlock_CollectDependenciesVisitor2,
  );
  visitorState = ref.value;
  const visitorStateState = visitorState[0];
  const err = visitorStateState.error;
  visitorStateState.error = null;
  if (err !== null) throw new ThrownCompilerError(err);
  // Then walk outward from the returned values and find all captured operands.
  const memoized = pinned(computeMemoizedIdentifiers(visitorStateState, env));
  // Prune scopes that do not declare/reassign any escaping values
  const transform = pinned(new PruneScopesTransform(env, HashSet.default2(OfScopeId), IdMap.new()));
  transformReactiveFunction(func, transform, memoized);
}

const enum MemoizationLevel {
  /** The value should be memoized if it escapes */
  Memoized,
  /** Values that are memoized if their dependencies are memoized */
  Conditional,
  /** Values that cannot be compared with Object.is, but which by default don't need to be memoized */
  Unmemoized,
  /** The value will never be memoized: used for values that can be cheaply compared w Object.is */
  Never,
}

/**
 * Given an identifier that appears as an lvalue multiple times with different memoization levels,
 * determines the final memoization level.
 */
function joinAliases(kind: MemoizationLevel, kind2: MemoizationLevel): MemoizationLevel {
  if (kind === MemoizationLevel.Memoized || kind2 === MemoizationLevel.Memoized) return MemoizationLevel.Memoized;
  if ((kind as MemoizationLevel) === MemoizationLevel.Conditional || (kind2 as MemoizationLevel) === MemoizationLevel.Conditional)
    return MemoizationLevel.Conditional;
  if ((kind as MemoizationLevel) === MemoizationLevel.Unmemoized || (kind2 as MemoizationLevel) === MemoizationLevel.Unmemoized)
    return MemoizationLevel.Unmemoized;
  return MemoizationLevel.Never;
}

/**
 * A node in the graph describing the memoization level of a given identifier
 * as well as its dependencies and scopes.
 */
class IdentifierNode implements Value {
  constructor(
    public level: MemoizationLevel,
    public memoized: boolean,
    readonly dependencies: Inline<Pinned<IdMap<DeclarationId, true>>>,
    readonly scopes: Inline<Pinned<IdMap<ScopeId, true>>>,
    public seen: boolean,
  ) {}

  moved(): IdentifierNode {
    return new IdentifierNode(this.level, this.memoized, this.dependencies.moved(), this.scopes.moved(), this.seen);
  }

  become(this: Pinned<IdentifierNode>, other: IdentifierNode): void {
    this.level = other.level;
    this.memoized = other.memoized;
    this.dependencies.become(other.dependencies);
    this.scopes.become(other.scopes);
    this.seen = other.seen;
  }

  swapWith(this: Pinned<IdentifierNode>, other: Pinned<IdentifierNode>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

/** A scope node describing its dependencies. */
class ScopeNode implements Value {
  constructor(
    readonly dependencies: Inline<Pinned<Vec<DeclarationId>>>,
    public seen: boolean,
  ) {}

  moved(): ScopeNode {
    return new ScopeNode(this.dependencies.moved(), this.seen);
  }

  become(this: Pinned<ScopeNode>, other: ScopeNode): void {
    this.dependencies.become(other.dependencies);
    this.seen = other.seen;
  }
}

export class CollectState implements Value {
  constructor(
    /** Maps lvalues for LoadLocal to the identifier being loaded, to resolve indirections. */
    readonly definitions: Inline<Pinned<IdMap<DeclarationId, DeclarationId>>>,
    readonly identifiers: Inline<Pinned<IdMap<DeclarationId, Pinned<IdentifierNode>, Records<IdentifierNode>>>>,
    readonly scopes: Inline<Pinned<IdMap<ScopeId, Pinned<ScopeNode>, Records<ScopeNode>>>>,
    readonly escapingValues: Inline<Pinned<IdMap<DeclarationId, true>>>,
    /** First invariant violation. The `()` visitor callbacks cannot return it. */
    public error: Pinned<CompilerError> | null,
  ) {}

  static new(): CollectState {
    "use inline";
    return new CollectState(
      /* definitions */ IdMap.new(),
      /* identifiers */ IdMap.new_2(),
      /* scopes */ IdMap.new_2(),
      /* escapingValues */ newIndexSet<IdMap<DeclarationId, true>>(idMapDeclarationIdUnitAstAllocDefault_Default),
      /* error */ null,
    );
  }

  /** TS: `CompilerError.invariant(identifierNode !== undefined, ...)` */
  identifierNotInitialized(this: Pinned<CollectState>, loc: SourceLocation | null): void {
    "use inline";
    if (this.error === null) this.error = coldInvariant("Expected identifier to be initialized", null, loc);
  }

  /** Declare a new identifier, used for function id and params. */
  declare(this: Pinned<CollectState>, id: DeclarationId): void {
    this.identifiers.insert_2<Pinned<IdentifierNode>>(
      id,
      new IdentifierNode(
        MemoizationLevel.Never,
        /* memoized */ false,
        /* dependencies */ newIndexSet<IdMap<DeclarationId, true>>(idMapDeclarationIdUnitAstAllocDefault_Default),
        /* scopes */ newIndexSet<IdMap<ScopeId, true>>(idMapScopeIdUnitAstAllocDefault_Default),
        /* seen */ false,
      ),
    );
  }

  /**
   * Associates the identifier with its scope, if there is one and it is active for
   * the given instruction id.
   */
  visitOperand(
    this: Pinned<CollectState>,
    env: Pinned<Environment>,
    id: EvaluationOrder,
    place: Pinned<Place>,
    identifier: DeclarationId,
  ): void {
    const scopeId = getPlaceScope(env, id, place.identifier);
    if (scopeId !== null) {
      const node = this.scopes.entry(scopeId).orInsertWith(() => {
        const scopeData = env.scopes.room[scopeId];
        const all = scopeData.dependencies.all();
        const dependencies = pinned(new Vec<u32>());
        dependencies.reserve(all.length);
        for (const item of all) dependencies.push(env.identifiers.room[item.identifier].declarationId);
        return new ScopeNode(dependencies.moved(), false);
      });
      // Avoid unused variable warning — we needed the entry to exist
      const identifierNode = this.identifiers.getMut(identifier);
      if (identifierNode === null) {
        this.identifierNotInitialized(place.loc);
        return;
      }
      indexSetInsert<ScopeId, IdMap<ScopeId, true>>(identifierNode.scopes, scopeId, idMapEntriesInsert_ScopeIdUnit);
    }
  }

  /** Resolve an identifier through definitions (LoadLocal indirections). */
  resolve(this: Pinned<CollectState>, id: DeclarationId): DeclarationId {
    return this.definitions.get(id) ?? id;
  }
}

class MemoizationOptions implements Value {
  constructor(
    readonly memoizeJsxElements: boolean,
    readonly forceMemoizePrimitives: boolean,
  ) {}
}

class LValueMemoization implements Value {
  constructor(
    readonly placeIdentifier: IdentifierId,
    readonly level: MemoizationLevel,
  ) {}
}

function getPlaceScope(env: Pinned<Environment>, id: EvaluationOrder, identifierId: IdentifierId): ScopeId | null {
  const scopeId = env.identifiers.room[identifierId].scope;
  if (scopeId === null) return null;
  if (env.scopes.room[scopeId].range.contains(id)) return scopeId;
  return null;
}

function computePatternLvalues(pattern: Pattern): Vec<LValueMemoization> {
  const lvalues = pinned(new Vec<LValueMemoization>(64));
  if (pattern.kind === PatternKind.Array) {
    const arrayPattern = pattern.value;
    for (const item of arrayPattern.items.all()) {
      switch (item.kind) {
        case ArrayPatternElementKind.Place: {
          const place = item.value;
          lvalues.push(new LValueMemoization(place.identifier, MemoizationLevel.Conditional));
          break;
        }
        case ArrayPatternElementKind.Spread: {
          const spread = item.value;
          lvalues.push(new LValueMemoization(spread.place.identifier, MemoizationLevel.Memoized));
          break;
        }
        case ArrayPatternElementKind.Hole:
          break;
      }
    }
  } else {
    const objectPattern = pattern.value;
    for (const property of objectPattern.properties.all()) {
      if (property.kind === ObjectPropertyOrSpreadKind.Property) {
        const prop = property.value;
        lvalues.push(new LValueMemoization(prop.place.identifier, MemoizationLevel.Conditional));
      } else {
        const spread = property.value;
        lvalues.push(new LValueMemoization(spread.place.identifier, MemoizationLevel.Memoized));
      }
    }
  }
  return lvalues.moved();
}

export class CollectDependenciesVisitor implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    readonly options: MemoizationOptions,
  ) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  static new(env: Pinned<Environment>): CollectDependenciesVisitor {
    "use inline";
    return new CollectDependenciesVisitor(
      env,
      new MemoizationOptions(!env.config.enableForest, env.config.enableForest || env.enablePreserveExistingMemoizationGuarantees),
    );
  }

  /**
   * Memoization level for an instruction lvalue that would normally be `Memoized`
   * (calls, new-expressions, etc). When the lvalue's inferred type is a primitive
   * the value is cheaply comparable with Object.is and the producing scope does
   * not need to be retained for it.
   */
  allocatingLvalueLevel(lvalue: IdentifierId): MemoizationLevel {
    const typeId = this.env.identifiers.room[lvalue].type_;
    const ty = this.env.types.room[typeId];
    if (isPrimitiveType(ty)) {
      if (this.options.forceMemoizePrimitives) return MemoizationLevel.Conditional;
      return MemoizationLevel.Never;
    }
    return MemoizationLevel.Memoized;
  }

  /** Given a value, returns a description of how it should be memoized. */
  computeMemoizationInputs(
    id: EvaluationOrder,
    value: ReactiveValue,
    lvalue: IdentifierId | null,
    state: Pinned<CollectState>,
  ): [Pinned<Vec<LValueMemoization>>, Pinned<Vec<[IdentifierId, EvaluationOrder]>>] {
    if (!this.env.hasStack()) return [new Vec<LValueMemoization>(64), new Vec<[u32, u32]>(64)];
    switch (value.kind) {
      case ReactiveValueKind.ConditionalExpression: {
        const { consequent, alternate } = value;
        const consRvalues = this.computeMemoizationInputs(id, consequent.value, null, state)[1];
        const altRvalues = this.computeMemoizationInputs(id, alternate.value, null, state)[1];
        consRvalues.add(altRvalues.all());
        let lvalues: Pinned<Vec<LValueMemoization>>;
        if (lvalue !== null) {
          const vec = pinned(new Vec<LValueMemoization>(64));
          vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
          lvalues = vec;
        } else {
          lvalues = new Vec<LValueMemoization>(64);
        }
        return [lvalues, consRvalues];
      }
      case ReactiveValueKind.LogicalExpression: {
        const { left, right } = value;
        const leftRvalues = this.computeMemoizationInputs(id, left.value, null, state)[1];
        const rightRvalues = this.computeMemoizationInputs(id, right.value, null, state)[1];
        leftRvalues.add(rightRvalues.all());
        let lvalues: Pinned<Vec<LValueMemoization>>;
        if (lvalue !== null) {
          const vec = pinned(new Vec<LValueMemoization>(64));
          vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
          lvalues = vec;
        } else {
          lvalues = new Vec<LValueMemoization>(64);
        }
        return [lvalues, leftRvalues];
      }
      case ReactiveValueKind.SequenceExpression: {
        const { instructions, value: inner } = value;
        for (const instruction of instructions.all()) {
          const lvalue = instruction.lvalue;
          this.visitValueForMemoization(instruction.id, instruction.value, lvalue !== null ? lvalue.identifier : null, state);
        }
        const rvalues = this.computeMemoizationInputs(id, inner.value, null, state)[1];
        let lvalues: Pinned<Vec<LValueMemoization>>;
        if (lvalue !== null) {
          const vec = pinned(new Vec<LValueMemoization>(64));
          vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
          lvalues = vec;
        } else {
          lvalues = new Vec<LValueMemoization>(64);
        }
        return [lvalues, rvalues];
      }
      case ReactiveValueKind.OptionalExpression: {
        const inner = value.value;
        const rvalues = this.computeMemoizationInputs(id, inner.value, null, state)[1];
        let lvalues: Pinned<Vec<LValueMemoization>>;
        if (lvalue !== null) {
          const vec = pinned(new Vec<LValueMemoization>(64));
          vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
          lvalues = vec;
        } else {
          lvalues = new Vec<LValueMemoization>(64);
        }
        return [lvalues, rvalues];
      }
      case ReactiveValueKind.Instruction: {
        const instrValue = value.value;
        return this.computeInstructionMemoizationInputs(id, instrValue, lvalue);
      }
    }
  }

  /** Compute memoization inputs for an InstructionValue. */
  computeInstructionMemoizationInputs(
    id: EvaluationOrder,
    value: InstructionValue,
    lvalue: IdentifierId | null,
  ): [Pinned<Vec<LValueMemoization>>, Pinned<Vec<[IdentifierId, EvaluationOrder]>>] {
    const { env, options } = this;
    let inner: Pinned<Place>;
    let updLvalue: Pinned<Place>;
    let updValue: Pinned<Place>;
    let object: Pinned<Place>;
    arm3: {
      arm2: {
        switch (value.kind) {
          case InstructionValueKind.JsxExpression: {
            const { tag, props, children } = value;
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            if (tag.kind === JsxTagKind.Place) {
              const place = tag.value;
              rvalues.push([place.identifier, id]);
            }
            for (const prop of props.all()) {
              if (prop.kind === JsxAttributeKind.Attribute) rvalues.push([prop.place.identifier, id]);
              else rvalues.push([prop.argument.identifier, id]);
            }
            if (children !== null) {
              for (const item of children.all()) rvalues.push([item.identifier, id]);
            }
            const level = options.memoizeJsxElements ? MemoizationLevel.Memoized : MemoizationLevel.Unmemoized;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, level));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            return [lvalues, rvalues];
          }
          case InstructionValueKind.JsxFragment: {
            const children = value.children;
            const level = options.memoizeJsxElements ? MemoizationLevel.Memoized : MemoizationLevel.Unmemoized;
            const all = children.all();
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            rvalues.reserve(all.length);
            for (const item of all) rvalues.push([item.identifier, id]);
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, level));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            return [lvalues, rvalues];
          }
          case InstructionValueKind.NextPropertyOf:
          case InstructionValueKind.StartMemoize:
          case InstructionValueKind.FinishMemoize:
          case InstructionValueKind.Debugger:
          case InstructionValueKind.ComputedDelete:
          case InstructionValueKind.PropertyDelete:
          case InstructionValueKind.LoadGlobal:
          case InstructionValueKind.MetaProperty:
          case InstructionValueKind.TemplateLiteral:
          case InstructionValueKind.Primitive:
          case InstructionValueKind.JSXText:
          case InstructionValueKind.BinaryExpression:
          case InstructionValueKind.UnaryExpression: {
            if (options.forceMemoizePrimitives) {
              const iterator = pinned(operands(value, env.functions.all()));
              const rvalues = pinned(new Vec<[u32, u32]>(64));
              for (let op = iterator.next(); op !== null; op = iterator.next()) rvalues.push([op.identifier, id]);
              let lvalues: Pinned<Vec<LValueMemoization>>;
              if (lvalue !== null) {
                const vec = pinned(new Vec<LValueMemoization>(64));
                vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
                lvalues = vec;
              } else {
                lvalues = new Vec<LValueMemoization>(64);
              }
              return [lvalues, rvalues];
            }
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Never));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            return [lvalues, new Vec<[u32, u32]>(64)];
          }
          case InstructionValueKind.Await:
            inner = value.value;
            break;
          case InstructionValueKind.TypeCastExpression:
            inner = value.value;
            break;
          case InstructionValueKind.IteratorNext: {
            const { iterator, collection } = value;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([iterator.identifier, id]);
            identifierIds.push([collection.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.GetIterator: {
            const collection = value.collection;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([collection.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.LoadLocal: {
            const place = value.place;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([place.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.LoadContext: {
            const place = value.place;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([place.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.DeclareContext: {
            const declLvalue = value.lvalue;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            lvalues.push(new LValueMemoization(declLvalue.place.identifier, MemoizationLevel.Memoized));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Unmemoized));
            return [lvalues, new Vec<[u32, u32]>(64)];
          }
          case InstructionValueKind.DeclareLocal: {
            const declLvalue = value.lvalue;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            lvalues.push(new LValueMemoization(declLvalue.place.identifier, MemoizationLevel.Unmemoized));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Unmemoized));
            return [lvalues, new Vec<[u32, u32]>(64)];
          }
          case InstructionValueKind.PrefixUpdate: {
            const { lvalue: updLvalue2, value: updValue2 } = value;
            updLvalue = updLvalue2;
            updValue = updValue2;
            break arm2;
          }
          case InstructionValueKind.PostfixUpdate: {
            const { lvalue: updLvalue2, value: updValue2 } = value;
            updLvalue = updLvalue2;
            updValue = updValue2;
            break arm2;
          }
          case InstructionValueKind.StoreLocal: {
            const { lvalue: storeLvalue, value: storeValue } = value;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            lvalues.push(new LValueMemoization(storeLvalue.place.identifier, MemoizationLevel.Conditional));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([storeValue.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.StoreContext: {
            const { lvalue: storeLvalue, value: storeValue } = value;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            lvalues.push(new LValueMemoization(storeLvalue.place.identifier, MemoizationLevel.Memoized));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([storeValue.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.StoreGlobal: {
            const storeValue = value.value;
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Unmemoized));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([storeValue.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.Destructure: {
            const { lvalue: destLvalue, value: destValue } = value;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
            lvalues.add(computePatternLvalues(destLvalue.pattern).all());
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([destValue.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.ComputedLoad:
            object = value.object;
            break arm3;
          case InstructionValueKind.PropertyLoad:
            object = value.object;
            break arm3;
          case InstructionValueKind.ComputedStore: {
            const { object: object2, value: storeValue } = value;
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            lvalues.push(new LValueMemoization(object2.identifier, MemoizationLevel.Conditional));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
            const identifierIds = pinned(new Vec<[u32, u32]>(64));
            identifierIds.push([storeValue.identifier, id]);
            return [lvalues, identifierIds];
          }
          case InstructionValueKind.TaggedTemplateExpression: {
            const noAlias = env.hasNoAliasSignature(value.tag.identifier);
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, this.allocatingLvalueLevel(lvalue)));
            if (noAlias) return [lvalues, new Vec<[u32, u32]>(64)];
            const iterator = pinned(operands(value, env.functions.all()));
            for (let op = iterator.next(); op !== null; op = iterator.next()) {
              if (effectIsMutable(op.effect)) lvalues.push(new LValueMemoization(op.identifier, MemoizationLevel.Memoized));
            }
            const iterator2 = pinned(operands(value, env.functions.all()));
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) rvalues.push([next.identifier, id]);
            return [lvalues, rvalues];
          }
          case InstructionValueKind.CallExpression: {
            const noAlias = env.hasNoAliasSignature(value.callee.identifier);
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, this.allocatingLvalueLevel(lvalue)));
            if (noAlias) return [lvalues, new Vec<[u32, u32]>(64)];
            const iterator = pinned(operands(value, env.functions.all()));
            for (let op = iterator.next(); op !== null; op = iterator.next()) {
              if (effectIsMutable(op.effect)) lvalues.push(new LValueMemoization(op.identifier, MemoizationLevel.Memoized));
            }
            const iterator2 = pinned(operands(value, env.functions.all()));
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) rvalues.push([next.identifier, id]);
            return [lvalues, rvalues];
          }
          case InstructionValueKind.MethodCall: {
            const noAlias = env.hasNoAliasSignature(value.property.identifier);
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, this.allocatingLvalueLevel(lvalue)));
            if (noAlias) return [lvalues, new Vec<[u32, u32]>(64)];
            const iterator = pinned(operands(value, env.functions.all()));
            for (let op = iterator.next(); op !== null; op = iterator.next()) {
              if (effectIsMutable(op.effect)) lvalues.push(new LValueMemoization(op.identifier, MemoizationLevel.Memoized));
            }
            const iterator2 = pinned(operands(value, env.functions.all()));
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) rvalues.push([next.identifier, id]);
            return [lvalues, rvalues];
          }
          case InstructionValueKind.RegExpLiteral:
          case InstructionValueKind.ArrayExpression:
          case InstructionValueKind.NewExpression:
          case InstructionValueKind.ObjectExpression:
          case InstructionValueKind.PropertyStore: {
            const iterator = pinned(operands(value, env.functions.all()));
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            for (let op = iterator.next(); op !== null; op = iterator.next()) {
              if (!effectIsMutable(op.effect)) continue;
              lvalues.push(new LValueMemoization(op.identifier, MemoizationLevel.Memoized));
            }
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Memoized));
            const iterator2 = pinned(operands(value, env.functions.all()));
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) rvalues.push([next.identifier, id]);
            return [lvalues, rvalues];
          }
          case InstructionValueKind.ObjectMethod:
          case InstructionValueKind.FunctionExpression: {
            // The canonical `operands` already includes context
            // (captured variables) for FunctionExpression/ObjectMethod.
            const iterator = pinned(operands(value, env.functions.all()));
            const lvalues = pinned(new Vec<LValueMemoization>(64));
            for (let op = iterator.next(); op !== null; op = iterator.next()) {
              if (!effectIsMutable(op.effect)) continue;
              lvalues.push(new LValueMemoization(op.identifier, MemoizationLevel.Memoized));
            }
            if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Memoized));
            const iterator2 = pinned(operands(value, env.functions.all()));
            const rvalues = pinned(new Vec<[u32, u32]>(64));
            for (let next = iterator2.next(); next !== null; next = iterator2.next()) rvalues.push([next.identifier, id]);
            return [lvalues, rvalues];
          }
          case InstructionValueKind.UnsupportedNode: {
            let lvalues: Pinned<Vec<LValueMemoization>>;
            if (lvalue !== null) {
              const vec = pinned(new Vec<LValueMemoization>(64));
              vec.push(new LValueMemoization(lvalue, MemoizationLevel.Never));
              lvalues = vec;
            } else {
              lvalues = new Vec<LValueMemoization>(64);
            }
            return [lvalues, new Vec<[u32, u32]>(64)];
          }
        }
        let lvalues: Pinned<Vec<LValueMemoization>>;
        if (lvalue !== null) {
          const vec = pinned(new Vec<LValueMemoization>(64));
          vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
          lvalues = vec;
        } else {
          lvalues = new Vec<LValueMemoization>(64);
        }
        const identifierIds = pinned(new Vec<[u32, u32]>(64));
        identifierIds.push([inner.identifier, id]);
        return [lvalues, identifierIds];
      }
      const lvalues = pinned(new Vec<LValueMemoization>(64));
      lvalues.push(new LValueMemoization(updLvalue.identifier, MemoizationLevel.Conditional));
      if (lvalue !== null) lvalues.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
      const identifierIds = pinned(new Vec<[u32, u32]>(64));
      identifierIds.push([updValue.identifier, id]);
      return [lvalues, identifierIds];
    }
    let lvalues: Pinned<Vec<LValueMemoization>>;
    if (lvalue !== null) {
      const vec = pinned(new Vec<LValueMemoization>(64));
      vec.push(new LValueMemoization(lvalue, MemoizationLevel.Conditional));
      lvalues = vec;
    } else {
      lvalues = new Vec<LValueMemoization>(64);
    }
    const identifierIds = pinned(new Vec<[u32, u32]>(64));
    identifierIds.push([object.identifier, id]);
    return [lvalues, identifierIds];
  }

  visitValueForMemoization(id: EvaluationOrder, value: ReactiveValue, lvalue: IdentifierId | null, state: Pinned<CollectState>): void {
    const env = this.env;
    // Determine the level of memoization for this value and the lvalues/rvalues
    const [aliasingLvalues, aliasingRvalues]: [Pinned<Vec<LValueMemoization>>, Pinned<Vec<[IdentifierId, EvaluationOrder]>>] =
      this.computeMemoizationInputs(id, value, lvalue, state);
    // Associate all the rvalues with the instruction's scope if it has one
    // We need to collect rvalue data first to avoid borrow issues
    const all = aliasingRvalues.all();
    const rvalueData = pinned(new Vec<[u32, u32]>(64));
    rvalueData.reserve(all.length);
    for (const [identifierId] of all) {
      const declId = env.identifiers.room[identifierId].declarationId;
      const operandId = state.resolve(declId);
      rvalueData.push([identifierId, operandId]);
    }
    const rvalueDataAll = rvalueData.all();
    for (const [identifierId, operandId] of rvalueDataAll) {
      // Build the Place data needed for get_place_scope
      state.visitOperand(env, id, new Place(identifierId, Effect.Read, /* reactive */ false, /* loc */ null), operandId);
    }
    // Add the operands as dependencies of all lvalues
    for (const lv of aliasingLvalues.all()) {
      const lvalueDeclId = env.identifiers.room[lv.placeIdentifier].declarationId;
      const lvalueId = state.resolve(lvalueDeclId);
      const node = state.identifiers
        .entry(lvalueId)
        .orInsertWith(
          () =>
            new IdentifierNode(
              MemoizationLevel.Never,
              /* memoized */ false,
              /* dependencies */ newIndexSet<IdMap<DeclarationId, true>>(idMapDeclarationIdUnitAstAllocDefault_Default),
              /* scopes */ newIndexSet<IdMap<ScopeId, true>>(idMapScopeIdUnitAstAllocDefault_Default),
              /* seen */ false,
            ),
        );
      node.level = joinAliases(node.level, lv.level);
      const all = rvalueData.all();
      for (const [, operandId] of all) {
        if (operandId === lvalueId) continue;
        indexSetInsert<DeclarationId, IdMap<DeclarationId, true>>(node.dependencies, operandId, idMapEntriesInsert_DeclarationIdUnit);
      }
      state.visitOperand(env, id, new Place(lv.placeIdentifier, Effect.Read, /* reactive */ false, /* loc */ null), lvalueId);
    }
    // Handle LoadLocal definitions and hook calls
    if (value.kind === ReactiveValueKind.Instruction) {
      const instrValue = value.value;
      if (instrValue.kind === InstructionValueKind.LoadLocal) {
        const place = instrValue.place;
        if (lvalue !== null) {
          const lvDecl = env.identifiers.room[lvalue].declarationId;
          const placeDecl = env.identifiers.room[place.identifier].declarationId;
          state.definitions.insert(lvDecl, placeDecl);
          return;
        }
        return;
      }
      const instructionValue = instrValue as InstructionValue;
      if (instructionValue.kind === InstructionValueKind.CallExpression) {
        const { callee, args } = instructionValue;
        let result: HookKind | null | undefined;
        try {
          result = env.getHookKindForId(callee.identifier);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        if ((result !== undefined ? result : null) !== null) {
          const noAlias = env.hasNoAliasSignature(callee.identifier);
          if (!noAlias) {
            for (const arg of args.all()) {
              const place = placeOrSpreadPlace(arg);
              const decl = env.identifiers.room[place.identifier].declarationId;
              indexSetInsert<DeclarationId, IdMap<DeclarationId, true>>(state.escapingValues, decl, idMapEntriesInsert_DeclarationIdUnit);
            }
            return;
          }
          return;
        }
        return;
      }
      const instructionValue2 = instrValue as InstructionValue;
      if (instructionValue2.kind === InstructionValueKind.MethodCall) {
        const { receiver, property, args } = instructionValue2;
        let result: HookKind | null | undefined;
        try {
          result = env.getHookKindForId(property.identifier);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        if ((result !== undefined ? result : null) !== null) {
          const noAlias = env.hasNoAliasSignature(property.identifier);
          if (!noAlias) {
            for (const arg of args.all()) {
              const place = placeOrSpreadPlace(arg);
              const decl = env.identifiers.room[place.identifier].declarationId;
              indexSetInsert<DeclarationId, IdMap<DeclarationId, true>>(state.escapingValues, decl, idMapEntriesInsert_DeclarationIdUnit);
            }
            return;
          }
          return;
        }
        if (
          effectIsMutable(receiver.effect) &&
          (env.config.argumentsOfNoAliasMethodsEscape || !env.hasNoAliasSignature(property.identifier))
        ) {
          // Args of a mutable-array method call escape via the receiver.
          const typeId = env.identifiers.room[receiver.identifier].type_;
          if (isArrayType(env.types.room[typeId])) {
            for (const arg of args.all()) {
              const place = placeOrSpreadPlace(arg);
              const decl = env.identifiers.room[place.identifier].declarationId;
              indexSetInsert<DeclarationId, IdMap<DeclarationId, true>>(state.escapingValues, decl, idMapEntriesInsert_DeclarationIdUnit);
            }
          }
        }
      }
    }
  }

  visitInstruction(instruction: Pinned<ReactiveInstruction>, state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>): void {
    "use inline";
    const lvalue = instruction.lvalue;
    this.visitValueForMemoization(instruction.id, instruction.value, lvalue !== null ? lvalue.identifier : null, state.value[0]);
  }

  visitTerminal(stmt: Pinned<ReactiveTerminalStatement>, state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>): void {
    // Traverse terminal blocks first (TS: this.traverseTerminal(stmt, scopes))
    traverseTerminal2(this, stmt, state, OfCollectDependenciesVisitor);
    // Handle return terminals
    const terminal = stmt.terminal;
    if (terminal.kind === ReactiveTerminalKind.Return) {
      const { value, loc } = terminal;
      const decl = this.env.identifiers.room[value.identifier].declarationId;
      indexSetInsert<DeclarationId, IdMap<DeclarationId, true>>(state.value[0].escapingValues, decl, idMapEntriesInsert_DeclarationIdUnit);
      // If the return is within a scope, associate those scopes with the returned value
      const identifierNode = state.value[0].identifiers.getMut(decl);
      if (identifierNode === null) {
        state.value[0].identifierNotInitialized(loc);
        return;
      }
      for (const scopeId of state.value[1].all()) {
        indexSetInsert<ScopeId, IdMap<ScopeId, true>>(identifierNode.scopes, scopeId, idMapEntriesInsert_ScopeIdUnit);
      }
    }
  }

  visitScope(scope: Pinned<ReactiveScopeBlock>, state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>): void {
    const env = this.env;
    const scopeId = scope.scope;
    const scopeData = env.scopes.room[scopeId];
    // If a scope reassigns any variables, set the chain of active scopes as a dependency
    // of those variables.
    for (const reassignmentId of scopeData.reassignments.all()) {
      const reassignment = env.identifiers.room[reassignmentId];
      const identifierNode = state.value[0].identifiers.getMut(reassignment.declarationId);
      if (identifierNode === null) {
        state.value[0].identifierNotInitialized(reassignment.loc);
        return;
      }
      for (const s of state.value[1].all()) {
        indexSetInsert<ScopeId, IdMap<ScopeId, true>>(identifierNode.scopes, s, idMapEntriesInsert_ScopeIdUnit);
      }
      indexSetInsert<ScopeId, IdMap<ScopeId, true>>(identifierNode.scopes, scopeId, idMapEntriesInsert_ScopeIdUnit);
    }
    // TS: this.traverseScope(scope, [...scopes, scope.scope])
    state.value[1].push(scopeId);
    ReactiveFunctionVisitorTraverseScope<CollectDependenciesVisitor, Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>>(
      this,
      scope,
      state,
      reactiveFunctionVisitorVisitBlock_CollectDependenciesVisitor2,
    );
    const list = state.value[1];
    if (list.length > 0) list.pop();
  }
}

function computeMemoizedIdentifiers(state: Pinned<CollectState>, env: Pinned<Environment>): IdBitSet<DeclarationId> {
  const memoized = pinned(IdBitSet.new<DeclarationId>());
  // Walk from the "roots" aka returned/escaping identifiers
  const old = pinned(state.escapingValues.moved());
  state.escapingValues.become(indexSetDefault());
  for (const value of old.entriesIntoEntries()[0].all()) visit(value, false, state, memoized, env);
  return memoized.moved();
}

function visit(
  id: DeclarationId,
  forceMemoize: boolean,
  state: Pinned<CollectState>,
  memoized: Pinned<IdBitSet<DeclarationId>>,
  env: Pinned<Environment>,
): boolean {
  // TS: CompilerError.invariant(node !== undefined, ...)
  const node = state.identifiers.getMut(id);
  if (node === null) {
    throw new ThrownCompilerError(coldInvariant("Expected a node for all identifiers", `none found for \`${id}\``, null));
  }
  if (node.seen) return node.memoized;
  if (!env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  // Mark as seen, temporarily mark as non-memoized
  node.seen = true;
  node.memoized = false;
  const level = node.level;
  // Nothing reads these of a node that is seen.
  const dependencies = pinned(node.dependencies.moved());
  node.dependencies.become(indexSetDefault());
  const scopes = pinned(node.scopes.moved());
  node.scopes.become(indexSetDefault());
  // Visit dependencies
  let hasMemoizedDependency: boolean = false;
  for (const dep of dependencies.entriesIntoEntries()[0].all()) {
    const isDepMemoized = visit(dep, false, state, memoized, env);
    hasMemoizedDependency ||= isDepMemoized;
  }
  if (
    level === MemoizationLevel.Memoized ||
    ((level as MemoizationLevel) === MemoizationLevel.Conditional && (hasMemoizedDependency || forceMemoize)) ||
    ((level as MemoizationLevel) === MemoizationLevel.Unmemoized && forceMemoize)
  ) {
    state.identifiers.getMut(id)!.memoized = true;
    memoized.insert(id);
    for (const scopeId of scopes.entriesIntoEntries()[0].all()) forceMemoizeScopeDependencies(scopeId, state, memoized, env);
  }
  return state.identifiers.get(id)!.memoized;
}

function forceMemoizeScopeDependencies(
  id: ScopeId,
  state: Pinned<CollectState>,
  memoized: Pinned<IdBitSet<DeclarationId>>,
  env: Pinned<Environment>,
): void {
  // TS: CompilerError.invariant(node !== undefined, ...)
  const node = state.scopes.getMut(id);
  if (node === null) throw new ThrownCompilerError(coldInvariant("Expected a node for all scopes", null, null));
  if (node.seen) return;
  node.seen = true;
  for (const dep of node.dependencies.taken().all()) visit(dep, true, state, memoized, env);
}

class PruneScopesTransform implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    readonly prunedScopes: Inline<Pinned<HashSet<ScopeId, typeof OfScopeId>>>,
    readonly reassignments: Inline<Pinned<IdMap<DeclarationId, Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>>>,
  ) {}

  reactiveFunctionTransformEnv(this: Pinned<PruneScopesTransform>): Pinned<Environment> {
    return this.env;
  }

  transformScope(
    this: Pinned<PruneScopesTransform>,
    scope: Pinned<ReactiveScopeBlock>,
    state: Pinned<IdBitSet<DeclarationId>>,
  ): Transformed {
    ReactiveFunctionTransformVisitScope(this, scope, state);
    const scopeId = scope.scope;
    const scopeData = this.env.scopes.room[scopeId];
    // Keep scopes that appear empty (value being memoized may be early-returned)
    // or have early return values
    if ((scopeData.declarations.length === 0 && scopeData.reassignments.length === 0) || scopeData.earlyReturnValue !== null) {
      return { kind: TransformedKind.Keep };
    }
    let hasMemoizedOutput = scopeData.declarations.all().some(([, decl]) => {
      const declId = this.env.identifiers.room[decl.identifier].declarationId;
      return state.contains(declId);
    });
    if (!hasMemoizedOutput) {
      hasMemoizedOutput = scopeData.reassignments.all().some(x => {
        const declId = this.env.identifiers.room[x].declarationId;
        return state.contains(declId);
      });
    }
    if (hasMemoizedOutput) return { kind: TransformedKind.Keep };
    this.prunedScopes.insert(scopeId);
    return { kind: TransformedKind.ReplaceMany, value: pinned(scope.instructions.taken()) };
  }

  transformInstruction(
    this: Pinned<PruneScopesTransform>,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<IdBitSet<DeclarationId>>,
  ): Transformed {
    ReactiveFunctionTransformTraverseInstruction(this, instruction, state);
    const x = instruction.value;
    matched: {
      switch (x.kind) {
        case ReactiveValueKind.Instruction: {
          const x2 = x.value;
          switch (x2.kind) {
            case InstructionValueKind.StoreLocal: {
              const { value: storeValue, lvalue: storeLvalue } = x2;
              if (storeLvalue.kind === InstructionKind.Reassign) {
                const declId = this.env.identifiers.room[storeLvalue.place.identifier].declarationId;
                const ids = this.reassignments.entry(declId).orDefaultHashSet();
                ids.insert(storeValue.identifier);
                break matched;
              }
              break;
            }
            case InstructionValueKind.LoadLocal: {
              const place = x2.place;
              const hasScope = this.env.identifiers.room[place.identifier].scope !== null;
              const lvalue = instruction.lvalue;
              const lvalueNoScope = lvalue !== null && this.env.identifiers.room[lvalue.identifier].scope === null;
              if (hasScope && lvalueNoScope) {
                const lv = instruction.lvalue;
                if (lv !== null) {
                  const declId = this.env.identifiers.room[lv.identifier].declarationId;
                  const ids = this.reassignments.entry(declId).orDefaultHashSet();
                  ids.insert(place.identifier);
                }
              }
              break matched;
            }
            case InstructionValueKind.FinishMemoize: {
              const decl = x2.decl;
              let pruned = x2.pruned;
              const declHasScope = this.env.identifiers.room[decl.identifier].scope !== null;
              if (!declHasScope) {
                // If the manual memo was a useMemo that got inlined, iterate through
                // all reassignments to the iife temporary to ensure they're memoized.
                const declId = this.env.identifiers.room[decl.identifier].declarationId;
                const hashSet = this.reassignments.get(declId);
                let identifierIds: Pinned<Vec<IdentifierId>> | null;
                if (hashSet !== null) {
                  const iterator: Pinned<Iter<IdentifierId>> = new Iter<IdentifierId>(hashSet.all.all(), 0);
                  const all = pinned(new Vec<u32>());
                  for (let next: IdentifierId | null = iterator.next(); next !== null; next = iterator.next()) all.push(next);
                  identifierIds = all;
                } else {
                  identifierIds = null;
                }
                const decls = identifierIds ?? pinned(vecOf([decl.identifier]));
                const all = decls.all();
                let found: boolean = true;
                for (const item of all) {
                  const scope = this.env.identifiers.room[item].scope;
                  if (scope !== null) {
                    if (!this.prunedScopes.has(scope)) {
                      found = false;
                      break;
                    }
                  }
                }
                if (found) {
                  pruned = true;
                  instruction.value = {
                    kind: ReactiveValueKind.Instruction,
                    value: withPrunedOfInstructionValue(getValueOfReactiveValue(instruction.value), pruned),
                  } as ReactiveValue;
                }
              } else {
                const scope = this.env.identifiers.room[decl.identifier].scope;
                if (scope !== null) {
                  if (this.prunedScopes.has(scope)) {
                    pruned = true;
                    instruction.value = {
                      kind: ReactiveValueKind.Instruction,
                      value: withPrunedOfInstructionValue(getValueOfReactiveValue(instruction.value), pruned),
                    } as ReactiveValue;
                  }
                }
              }
              break matched;
            }
          }
          break;
        }
      }
    }
    return { kind: TransformedKind.Keep };
  }
}

export class OfCollectDependenciesVisitor {
  static visitValue(
    self: CollectDependenciesVisitor,
    id: EvaluationOrder,
    value2: ReactiveValue,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitValue<CollectDependenciesVisitor, Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>>(
      self,
      id,
      value2,
      state,
      reactiveFunctionVisitorTraverseValue_CollectDependenciesVisitor2,
    );
  }

  static visitBlock(
    self: CollectDependenciesVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      CollectDependenciesVisitor,
      typeof OfCollectDependenciesVisitor,
      Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>
    >(self, block, state, OfCollectDependenciesVisitor);
  }

  static traversePrunedScope(
    self: CollectDependenciesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      CollectDependenciesVisitor,
      typeof OfCollectDependenciesVisitor,
      Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>
    >(self, scope, state, OfCollectDependenciesVisitor);
  }

  static traverseBlock(
    self: CollectDependenciesVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      CollectDependenciesVisitor,
      typeof OfCollectDependenciesVisitor,
      Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>
    >(self, block, state, OfCollectDependenciesVisitor);
  }

  static visitInstruction(
    collectDependenciesVisitor: CollectDependenciesVisitor,
    instruction: Pinned<ReactiveInstruction>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return collectDependenciesVisitor.visitInstruction(instruction, state);
  }

  static visitScope(
    collectDependenciesVisitor: CollectDependenciesVisitor,
    scope: Pinned<ReactiveScopeBlock>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return collectDependenciesVisitor.visitScope(scope, state);
  }

  static visitPrunedScope(
    self: CollectDependenciesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      CollectDependenciesVisitor,
      typeof OfCollectDependenciesVisitor,
      Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>
    >(self, scope, state, OfCollectDependenciesVisitor);
  }

  static visitTerminal(
    collectDependenciesVisitor: CollectDependenciesVisitor,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
  ): void {
    "use inline";
    return collectDependenciesVisitor.visitTerminal(stmt, state);
  }
}

// From src/react_compiler/reactive_scopes/prune_non_escaping_scopes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
