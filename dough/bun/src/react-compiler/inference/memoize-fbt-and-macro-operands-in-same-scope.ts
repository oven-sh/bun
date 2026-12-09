"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { OfBuf, OfBytes4 } from "../../common/manuals.ts";
import { ownPosition } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { jsStringAsBytes } from "../diagnostics/js-string.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  type HirFunction,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  JsxTagKind,
  OfIdentifierId,
  type Place,
  PrimitiveValueKind,
  PropertyLiteralKind,
  type ScopeId,
} from "../hir/index.ts";
import { eachInstructionValueOperandIds } from "../hir/visitors.ts";
import { indexMapGet } from "../index.ts";

/**
 * Whether a macro requires its arguments to be transitively inlined (e.g., fbt)
 * or just avoids having the top-level values be converted to variables (e.g., fbt.param).
 */
const enum InlineLevel {
  Transitive,
  Shallow,
}

/** Defines how a macro and its properties should be handled. */
export class MacroDefinition implements Value {
  constructor(
    readonly level: InlineLevel,
    /** Maps property names to their own MacroDefinition. `"*"` is a wildcard. */
    readonly properties: Pinned<HashMap<Bytes, MacroDefinition, typeof OfBytes4>> | null,
  ) {}

  clone(): MacroDefinition {
    const properties = this.properties;
    return new MacroDefinition(this.level, properties !== null ? properties.cloneBytes() : null);
  }
}

function shallowMacro(): MacroDefinition {
  return new MacroDefinition(InlineLevel.Shallow, null);
}

function transitiveMacro(): MacroDefinition {
  return new MacroDefinition(InlineLevel.Transitive, null);
}

function fbtMacro(): MacroDefinition {
  const props = pinned(HashMap.default2<Bytes, MacroDefinition, typeof OfBytes4>(OfBytes4));
  props.insert(letters("*"), shallowMacro());
  // fbt.enum gets FBT_MACRO (recursive/transitive)
  // We'll fill this in after construction since it's self-referential.
  // Instead, we use a special marker and handle it in property lookup.
  const fbt: MacroDefinition = new MacroDefinition(InlineLevel.Transitive, props);
  // Add "enum" as a recursive reference (same as FBT_MACRO)
  // Since we can't do self-referential structs, we clone the structure.
  const p = pinned(HashMap.default2<Bytes, MacroDefinition, typeof OfBytes4>(OfBytes4));
  // enum's enum is also recursive, but in practice the depth is bounded
  p.insert(letters("*"), shallowMacro());
  p.insert(letters("enum"), transitiveMacro());
  const enumMacro = new MacroDefinition(InlineLevel.Transitive, p);
  fbt.properties!.insert(letters("enum"), enumMacro);
  return fbt;
}

/** Built-in FBT tags and their macro definitions. */
function fbtTags(): HashMap<Pinned<Buf>, MacroDefinition, typeof OfBuf> {
  const tags = pinned(HashMap.default2<Pinned<Buf>, MacroDefinition, typeof OfBuf>(OfBuf));
  tags.insert(Buf.ofText("fbt"), fbtMacro());
  tags.insert(Buf.ofText("fbt:param"), shallowMacro());
  tags.insert(Buf.ofText("fbt:enum"), fbtMacro());
  tags.insert(Buf.ofText("fbt:plural"), shallowMacro());
  tags.insert(Buf.ofText("fbs"), fbtMacro());
  tags.insert(Buf.ofText("fbs:param"), shallowMacro());
  tags.insert(Buf.ofText("fbs:enum"), fbtMacro());
  tags.insert(Buf.ofText("fbs:plural"), shallowMacro());
  return tags.moved();
}

class MacroOperands implements Value {
  constructor(
    /** The identifier IDs that are fbt/macro operands. TS: the returned `macroValues`. */
    readonly values: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
    /** Not in upstream: operands that must print inside the macro call, not `fbt.param()` values. */
    readonly inline: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
  ) {}
}

/** Main entry point. */
export function memoizeFbtAndMacroOperandsInSameScope(func: Pinned<HirFunction>, env: Pinned<Environment>): MacroOperands {
  // Phase 1: Build macro kinds map from built-in FBT tags + custom macros
  const macroKinds = pinned(fbtTags());
  const customMacros = env.config.customMacros;
  if (customMacros !== null) {
    for (const name of customMacros.all()) macroKinds.insert(Buf.ofText(name), transitiveMacro());
  }
  // Phase 2: Forward data-flow to identify all macro tags
  const macroTags = pinned(populateMacroTags(func, macroKinds));
  // Phase 3: Reverse data-flow to merge arguments of macro invocations
  const macroValues = pinned(mergeMacroArguments(func, env, macroTags, macroKinds));
  const all = macroTags.index.keys.all();
  const macroDefinitions = macroTags.values.all();
  const count = Math.min(all.length, macroDefinitions.length);
  const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  for (let i = 0; i < count; i++) set.insert(all[i]);
  return new MacroOperands(macroValues, set);
}

/**
 * Forward data-flow analysis to identify all macro tags, including
 * things like `fbt.foo.bar(...)`.
 */
function populateMacroTags(
  func: Pinned<HirFunction>,
  macroKinds: Pinned<HashMap<Pinned<Buf>, MacroDefinition, typeof OfBuf>>,
): IdMap<IdentifierId, MacroDefinition> {
  const macroTags = pinned(IdMap.new<MacroDefinition>());
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.Primitive:
          if (x.value.kind === PrimitiveValueKind.String) {
            const bytes = jsStringAsBytes(x.value.value);
            if (bytes !== null) {
              const macroDefinition = macroKinds.getBytes(bytes);
              if (macroDefinition !== null) {
                // We don't distinguish between tag names and strings, so record
                // all `fbt` string literals in case they are used as a jsx tag.
                macroTags.insert(lvalueId, macroDefinition.clone());
              }
            }
            continue;
          }
          break;
        case InstructionValueKind.LoadGlobal: {
          const name = x.binding.getName();
          const macroDef = macroKinds.lookUpBytes(name);
          if (macroDef !== undefined) {
            macroTags.insert(lvalueId, macroDef.clone());
          }
          continue;
        }
        case InstructionValueKind.PropertyLoad: {
          const { object, property } = x;
          if (property.kind === PropertyLiteralKind.String) {
            const propName = property.value;
            const macroDefinition = macroTags.get(object.identifier);
            if (macroDefinition !== null) {
              const macroDef = macroDefinition.clone();
              const props = macroDef.properties;
              let propertyMacro: MacroDefinition;
              if (props !== null) {
                const propsIsSame = props.lookUp(propName);
                const propDef: MacroDefinition | null = propsIsSame !== undefined ? propsIsSame : props.get(bytesNear("*"));
                if (propDef !== null) propertyMacro = propDef.clone();
                else propertyMacro = macroDef.clone();
              } else {
                propertyMacro = macroDef.clone();
              }
              macroTags.insert(lvalueId, propertyMacro);
            }
          }
          continue;
        }
      }
    }
  }
  return macroTags.moved();
}

/**
 * Reverse data-flow analysis to merge arguments to macro *invocations*
 * based on the kind of the macro.
 */
function mergeMacroArguments(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  macroTags: Pinned<IdMap<IdentifierId, MacroDefinition>>,
  macroKinds: Pinned<HashMap<Pinned<Buf>, MacroDefinition, typeof OfBuf>>,
): HashSet<IdentifierId, typeof OfIdentifierId> {
  const all = macroTags.index.keys.all();
  const macroDefinitions = macroTags.values.all();
  const count = Math.min(all.length, macroDefinitions.length);
  const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  for (let i = 0; i < count; i++) set.insert(all[i]);
  // Iterate blocks in reverse order
  const blockIds = pinned(vecOf(func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>().slice()));
  const blockIdsAll = blockIds.all();
  for (let i = blockIdsAll.length - 1; i >= 0; i--) {
    const blockId = blockIdsAll[i];
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    // Iterate instructions in reverse order
    const all = block.instructions.all();
    for (let i2 = all.length - 1; i2 >= 0; i2--) {
      const instrId = all[i2];
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      let callee: Pinned<Place>;
      switch (x.kind) {
        case InstructionValueKind.DeclareContext:
        case InstructionValueKind.DeclareLocal:
        case InstructionValueKind.Destructure:
        case InstructionValueKind.LoadContext:
        case InstructionValueKind.LoadLocal:
        case InstructionValueKind.PostfixUpdate:
        case InstructionValueKind.PrefixUpdate:
        case InstructionValueKind.StoreContext:
        case InstructionValueKind.StoreLocal:
          continue;
        case InstructionValueKind.CallExpression:
          callee = x.callee;
          break;
        case InstructionValueKind.MethodCall:
          callee = x.property;
          break;
        case InstructionValueKind.JsxExpression: {
          const tag = x.tag;
          // Instructions that never need to be merged
          // Skip these
          const s = env.identifiers.room[lvalueId].scope;
          if (s === null) continue;
          let macroDef: MacroDefinition | null;
          if (tag.kind === JsxTagKind.Place) {
            const place = tag.value;
            const macroDefinition = macroTags.get(place.identifier);
            macroDef = macroDefinition !== null ? macroDefinition.clone() : null;
          } else {
            const builtin = tag.value;
            const macroKindsIsSame = macroKinds.lookUpBytes(builtin.name);
            macroDef = macroKindsIsSame !== undefined ? macroKindsIsSame.clone() : null;
          }
          let macroDef2: MacroDefinition | null;
          if (macroDef !== null) {
            macroDef2 = macroDef;
          } else {
            const macroDefinition = macroTags.get(lvalueId);
            macroDef2 = macroDefinition !== null ? macroDefinition.clone() : null;
          }
          if (macroDef2 !== null) visitOperands(macroDef2, s, lvalueId, instr.value, env, set, macroTags);
          continue;
        }
        default: {
          // Default case: check if lvalue is a macro tag
          const s = env.identifiers.room[lvalueId].scope;
          if (s === null) continue;
          const macroDefinition = macroTags.get(lvalueId);
          const macroDef = macroDefinition !== null ? macroDefinition.clone() : null;
          if (macroDef !== null) visitOperands(macroDef, s, lvalueId, instr.value, env, set, macroTags);
          continue;
        }
      }
      const s = env.identifiers.room[lvalueId].scope;
      if (s === null) continue;
      const macroDefinition = macroTags.get(callee.identifier) ?? macroTags.get(lvalueId);
      const macroDef = macroDefinition !== null ? macroDefinition.clone() : null;
      if (macroDef !== null) visitOperands(macroDef, s, lvalueId, instr.value, env, set, macroTags);
    }
    // Handle phis
    const block2 = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    for (const phi of block2.phis.all()) {
      const s = env.identifiers.room[phi.place.identifier].scope;
      if (s === null) continue;
      const macroDefinition = macroTags.get(phi.place.identifier);
      if (macroDefinition === null) continue;
      const def = macroDefinition.clone();
      const macroDef = def;
      if (macroDef.level === InlineLevel.Shallow) continue;
      set.insert(phi.place.identifier);
      // Collect operand updates to avoid borrow issues
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const operandUpdates = pinned(new Vec<[u32, MacroDefinition]>());
      operandUpdates.reserve(entriesValues.length);
      for (const entriesValue of entriesValues) operandUpdates.push([entriesValue.identifier, macroDef.clone()]);
      const macroDefinitions = operandUpdates.all();
      for (const [operandId, def] of macroDefinitions) {
        env.identifiers.room[operandId].scope = s;
        expandFbtScopeRange(env, s, operandId);
        macroTags.insert(operandId, def);
        set.insert(operandId);
      }
    }
  }
  return set.moved();
}

/**
 * Expand the scope range on the environment, reading from identifier's mutable_range.
 * Also syncs mutable_range for all identifiers in this scope whose range matched
 * the old scope range. In TS, identifier.mutableRange shares the same object as
 * scope.range, so mutations are automatically visible; in Rust we must propagate.
 * Equivalent to TS `expandFbtScopeRange`.
 */
function expandFbtScopeRange(env: Pinned<Environment>, scopeId: ScopeId, operandId: IdentifierId): void {
  const extendStart = env.identifiers.room[operandId].mutableRange.start;
  if (extendStart === 0) return;
  const oldRangeId = env.scopes.room[scopeId].range.id;
  const oldStart = env.scopes.room[scopeId].range.start;
  const newStart = Math.min(oldStart, extendStart);
  if (newStart === oldStart) return;
  env.scopes.room[scopeId].range.start = newStart;
  const newRange = pinned(env.scopes.room[scopeId].range.clone());
  for (const identifier of env.identifiers.all()) {
    if (identifier.scope === scopeId && identifier.mutableRange.id === oldRangeId) identifier.mutableRange.become(newRange.clone());
  }
}

/**
 * Visit operands for an instruction value, merging them into the same scope
 * if the macro definition requires transitive inlining.
 */
function visitOperands(
  macroDef: MacroDefinition,
  scopeId: ScopeId,
  lvalueId: IdentifierId,
  value: InstructionValue,
  env: Pinned<Environment>,
  macroValues: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
  macroTags: Pinned<IdMap<IdentifierId, MacroDefinition>>,
): void {
  macroValues.insert(lvalueId);
  for (const operandId of eachInstructionValueOperandIds(value, env).all()) {
    if (macroDef.level === InlineLevel.Transitive) {
      env.identifiers.room[operandId].scope = scopeId;
      expandFbtScopeRange(env, scopeId, operandId);
      macroTags.insert(operandId, macroDef.clone());
    }
    macroValues.insert(operandId);
  }
}

// From src/react_compiler/inference/memoize_fbt_and_macro_operands_in_same_scope.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
