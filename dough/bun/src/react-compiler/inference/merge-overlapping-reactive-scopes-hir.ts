"use on demand";
"use among threads";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, sortRecords } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type EvaluationOrder,
  type HirFunction,
  type IdentifierId,
  InstructionValueKind,
  type Place,
  type ScopeId,
  TypeCase,
  evaluationOrderCmp,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import { lvalues, operands, terminalOperands } from "../hir/visitors.ts";
import { DisjointSet } from "../index.ts";

class ScopeStartEntry implements Value {
  constructor(
    public id: EvaluationOrder,
    readonly scopes: Inline<Pinned<Vec<ScopeId>>>,
  ) {}

  moved(): ScopeStartEntry {
    return new ScopeStartEntry(this.id, this.scopes.moved());
  }

  become(this: Pinned<ScopeStartEntry>, other: ScopeStartEntry): void {
    this.id = other.id;
    this.scopes.become(other.scopes);
  }
}

class ScopeEndEntry implements Value {
  constructor(
    public id: EvaluationOrder,
    readonly scopes: Inline<Pinned<Vec<ScopeId>>>,
  ) {}

  moved(): ScopeEndEntry {
    return new ScopeEndEntry(this.id, this.scopes.moved());
  }

  become(this: Pinned<ScopeEndEntry>, other: ScopeEndEntry): void {
    this.id = other.id;
    this.scopes.become(other.scopes);
  }
}

class ScopeInfo implements Value {
  constructor(
    /** Sorted descending by id (so we can pop from the end for smallest) */
    readonly scopeStarts: Inline<Pinned<Records<ScopeStartEntry>>>,
    /** Sorted descending by id (so we can pop from the end for smallest) */
    readonly scopeEnds: Inline<Pinned<Records<ScopeEndEntry>>>,
    /** Maps IdentifierId -> ScopeId for all places that have a scope */
    readonly placeScopes: Inline<Pinned<IdMap<IdentifierId, ScopeId>>>,
  ) {}
}

class TraversalState implements Value {
  constructor(
    readonly joined: Inline<Pinned<DisjointSet<ScopeId>>>,
    readonly activeScopes: Inline<Pinned<Vec<ScopeId>>>,
  ) {}
}

/**
 * Check if a scope is active at the given instruction id.
 * Corresponds to TS `isScopeActive(scope, id)`.
 */
function isScopeActive(env: Pinned<Environment>, scopeId: ScopeId, id: EvaluationOrder): boolean {
  return env.scopes.room[scopeId].range.contains(id);
}

/**
 * Get the scope for a place if it's active at the given instruction.
 * Corresponds to TS `getPlaceScope(id, place)`.
 */
function getPlaceScope(env: Pinned<Environment>, id: EvaluationOrder, identifierId: IdentifierId): ScopeId | null {
  const scopeId = env.identifiers.room[identifierId].scope;
  if (scopeId === null) return null;
  if (isScopeActive(env, scopeId, id)) return scopeId;
  return null;
}

/**
 * Check if a place is mutable at the given instruction.
 * Corresponds to TS `isMutable({id}, place)`.
 */
function isMutable(env: Pinned<Environment>, id: EvaluationOrder, identifierId: IdentifierId): boolean {
  const range = env.identifiers.room[identifierId].mutableRange;
  return range.contains(id);
}

function collectScopeInfo(func: Pinned<HirFunction>, env: Pinned<Environment>): ScopeInfo {
  const scopeStartsMap = pinned(IdMap.new<Pinned<Vec<ScopeId>>>());
  const scopeEndsMap = pinned(IdMap.new<Pinned<Vec<ScopeId>>>());
  const placeScopes = pinned(IdMap.new<u32>());
  // The TS uses Set<ReactiveScope> which preserves insertion order and deduplicates.
  // We must NOT sort by ScopeId here — the insertion order determines which scope
  // becomes the root in the disjoint set union.
  const seenScopes = pinned(IdBitSet.new<ScopeId>());
  const collectPlaceScope = (place: Pinned<Place>): void => {
    const s = env.identifiers.room[place.identifier].scope;
    if (s === null) return;
    placeScopes.insert(place.identifier, s);
    const range = env.scopes.room[s].range;
    if (range.start !== range.end && seenScopes.insert(s)) {
      scopeStartsMap.entry(range.start).orDefault().push(s);
      scopeEndsMap.entry(range.end).orDefault().push(s);
      return;
    }
  };
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const iterator = pinned(lvalues(instr));
      for (let next = iterator.next(); next !== null; next = iterator.next()) collectPlaceScope(next);
      const iterator2 = pinned(operands(instr.value, env.functions.all()));
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) collectPlaceScope(next);
    }
    const iterator = pinned(terminalOperands(block.terminal));
    for (let next = iterator.next(); next !== null; next = iterator.next()) collectPlaceScope(next);
  }
  // Convert to sorted vecs (descending by id for pop-from-end)
  const scopeStartsMapAll = scopeStartsMap.index.keys.all();
  const all2 = scopeStartsMap.values.all();
  const count2 = Math.min(scopeStartsMapAll.length, all2.length);
  const scopeStarts = pinned(new Records<ScopeStartEntry>());
  scopeStarts.reserve(count2);
  for (let i = 0; i < count2; i++) scopeStarts.push(new ScopeStartEntry(scopeStartsMapAll[i], all2[i].moved()));
  sortRecords(scopeStarts.room, 0, scopeStarts.length, (x, y) => evaluationOrderCmp(y.id, x.id));
  const scopeEndsMapAll = scopeEndsMap.index.keys.all();
  const all3 = scopeEndsMap.values.all();
  const count3 = Math.min(scopeEndsMapAll.length, all3.length);
  const scopeEnds = pinned(new Records<ScopeEndEntry>());
  scopeEnds.reserve(count3);
  for (let i = 0; i < count3; i++) scopeEnds.push(new ScopeEndEntry(scopeEndsMapAll[i], all3[i].moved()));
  sortRecords(scopeEnds.room, 0, scopeEnds.length, (x, y) => evaluationOrderCmp(y.id, x.id));
  return new ScopeInfo(scopeStarts.moved(), scopeEnds.moved(), placeScopes.moved());
}

function visitInstructionId(
  id: EvaluationOrder,
  scopeInfo: Pinned<ScopeInfo>,
  state: Pinned<TraversalState>,
  env: Pinned<Environment>,
): void {
  // Handle all scopes that end at this instruction
  if (scopeInfo.scopeEnds.length > 0) {
    const top = scopeInfo.scopeEnds.room[scopeInfo.scopeEnds.length - 1];
    if (evaluationOrderCmp(top.id, id) <= 0) {
      const scopeEndEntry = (scopeInfo.scopeEnds.length > 0 ? pinned(scopeInfo.scopeEnds.pop()) : null)!;
      // Sort scopes by start descending (matching active_scopes order)
      const scopesSorted = scopeEndEntry.scopes;
      mergeSortSliceBy<ScopeId>(scopesSorted.all(), (a, b) => {
        const aStart = env.scopes.room[a].range.start;
        const bStart = env.scopes.room[b].range.start;
        return evaluationOrderCmp(bStart, aStart);
      });
      for (const scope of scopesSorted.all()) {
        const all = state.activeScopes.all();
        const idx = positionFrom(0, all.length, i => all[i] === scope);
        if (idx !== null) {
          // Detect and merge all overlapping scopes
          if (idx !== state.activeScopes.length - 1) {
            const toUnion = pinned(vecOf<u32>([scope]));
            toUnion.add(subarray(state.activeScopes.room, idx + 1, state.activeScopes.length));
            state.joined.union(toUnion.all());
          }
          state.activeScopes.remove(idx);
        }
      }
    }
  }
  // Handle all scopes that begin at this instruction
  if (scopeInfo.scopeStarts.length > 0) {
    const top = scopeInfo.scopeStarts.room[scopeInfo.scopeStarts.length - 1];
    if (evaluationOrderCmp(top.id, id) <= 0) {
      const scopeStartEntry = (scopeInfo.scopeStarts.length > 0 ? pinned(scopeInfo.scopeStarts.pop()) : null)!;
      // Sort by end descending
      const scopesSorted = scopeStartEntry.scopes;
      mergeSortSliceBy<ScopeId>(scopesSorted.all(), (a, b) => {
        const aEnd = env.scopes.room[a].range.end;
        const bEnd = env.scopes.room[b].range.end;
        return evaluationOrderCmp(bEnd, aEnd);
      });
      state.activeScopes.add(scopesSorted.all());
      // Merge all identical scopes (same start and end)
      const end = scopesSorted.length;
      for (let i = 1; i < end; i++) {
        const prev = scopesSorted.room[i - 1];
        const curr = scopesSorted.room[i];
        if (env.scopes.room[prev].range.end === env.scopes.room[curr].range.end) state.joined.union([prev, curr]);
      }
    }
  }
}

function visitPlace(id: EvaluationOrder, identifierId: IdentifierId, state: Pinned<TraversalState>, env: Pinned<Environment>): void {
  // If an instruction mutates an outer scope, flatten all scopes from top
  // of the stack to the mutated outer scope
  const placeScope = getPlaceScope(env, id, identifierId);
  if (placeScope !== null && isMutable(env, id, identifierId)) {
    const all = state.activeScopes.all();
    const placeScopeIdx = positionFrom(0, all.length, i => all[i] === placeScope);
    if (placeScopeIdx !== null && placeScopeIdx !== state.activeScopes.length - 1) {
      const toUnion = pinned(vecOf<u32>([placeScope]));
      toUnion.add(subarray(state.activeScopes.room, placeScopeIdx + 1, state.activeScopes.length));
      state.joined.union(toUnion.all());
    }
  }
}

function getOverlappingReactiveScopes(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  scopeInfo: Pinned<ScopeInfo>,
): DisjointSet<ScopeId> {
  const state = pinned(new TraversalState(DisjointSet.new(), new Vec<u32>()));
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      visitInstructionId(instr.id, scopeInfo, state, env);
      const x = instr.value;
      const isFuncOrMethod = x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod;
      // Visit operands
      const iterator = pinned(operands(instr.value, env.functions.all()));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        const type_ = env.identifiers.room[operand.identifier].type_;
        if (isFuncOrMethod && env.types.room[type_].kind === TypeCase.Primitive) continue;
        visitPlace(instr.id, operand.identifier, state, env);
      }
      // Visit lvalues
      const iterator2 = pinned(lvalues(instr));
      for (let lvalue = iterator2.next(); lvalue !== null; lvalue = iterator2.next()) visitPlace(instr.id, lvalue.identifier, state, env);
    }
    const terminalId = terminalEvaluationOrder(block.terminal);
    visitInstructionId(terminalId, scopeInfo, state, env);
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) visitPlace(terminalId, operand.identifier, state, env);
  }
  return state.joined.moved();
}

/**
 * Merges reactive scopes that have overlapping ranges.
 *
 * Corresponds to TS `mergeOverlappingReactiveScopesHIR(fn: HIRFunction): void`.
 */
export function mergeOverlappingReactiveScopesHir(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Collect scope info
  const scopeInfo = pinned(collectScopeInfo(func, env));
  // Save place_scopes before moving scope_info
  const placeScopes = pinned(scopeInfo.placeScopes.moved());
  scopeInfo.placeScopes.become(IdMap.default2<ScopeId>());
  // Find overlapping scopes
  const joinedScopes = pinned(getOverlappingReactiveScopes(func, env, scopeInfo));
  // Merge scope ranges: collect all (scope, root) pairs, then update root ranges
  // by accumulating min start / max end from all members of each group.
  // This matches TS behavior where groupScope.range is updated in-place during iteration.
  const scopeGroups = pinned(new Vec<[u32, u32]>());
  joinedScopes.forEach((scopeId, rootId) => {
    if (scopeId !== rootId) {
      scopeGroups.push([scopeId, rootId]);
      return;
    }
  });
  // Collect root scopes' ORIGINAL range IDs BEFORE updating them.
  // In TS, identifier.mutableRange shares the same object reference as scope.range.
  // When scope.range is updated, ALL identifiers referencing that range object
  // automatically see the new values. We use MutableRangeId to identify which
  // identifiers share the same logical range as a root scope.
  const rootsByOriginalRange = pinned(IdMap.new<u32>());
  const all = scopeGroups.all();
  for (const [, rootId] of all) {
    const rangeId = env.scopes.room[rootId].range.id;
    const self = rootsByOriginalRange.entry(rangeId);
    const at = self.at;
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      self.map.values.push(rootId);
      at2 = self.map.index.push(self.key);
    }
  }
  // Update root scope ranges
  const scopeGroupsAll = scopeGroups.all();
  for (const [scopeId, rootId] of scopeGroupsAll) {
    const scopeStart = env.scopes.room[scopeId].range.start;
    const scopeEnd = env.scopes.room[scopeId].range.end;
    const rootRange = env.scopes.room[rootId].range;
    rootRange.start = Math.min(rootRange.start, scopeStart);
    rootRange.end = Math.max(rootRange.end, scopeEnd);
  }
  // Sync mutable_range for ALL identifiers whose mutable_range has the same
  // identity as a root scope's original range. In TS, identifier.mutableRange
  // shares the same object reference as scope.range, so when scope.range is
  // updated, all identifiers referencing that range object automatically see
  // the new values. We use MutableRangeId for exact identity matching.
  if (!rootsByOriginalRange.isEmpty()) {
    for (const identifier of env.identifiers.all()) {
      const rootId = rootsByOriginalRange.get(identifier.mutableRange.id);
      if (rootId !== null) {
        const newRange = env.scopes.room[rootId].range;
        identifier.mutableRange.start = newRange.start;
        identifier.mutableRange.end = newRange.end;
      }
    }
  }
  // Rewrite all references: for each place that had a scope, point to the merged root.
  // Note: we intentionally do NOT update mutable_range for repointed identifiers,
  // matching TS behavior where identifier.mutableRange still references the old scope's
  // range object after scope repointing.
  const placeScopesAll = placeScopes.index.keys.all();
  const all2 = placeScopes.values.all();
  const count = Math.min(placeScopesAll.length, all2.length);
  for (let i = 0; i < count; i++) {
    const identifierId = placeScopesAll[i];
    const originalScope = all2[i];
    const nextScope = joinedScopes.find(originalScope);
    if (nextScope !== originalScope) env.identifiers.room[identifierId].scope = nextScope;
  }
}

// From src/react_compiler/inference/merge_overlapping_reactive_scopes_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
