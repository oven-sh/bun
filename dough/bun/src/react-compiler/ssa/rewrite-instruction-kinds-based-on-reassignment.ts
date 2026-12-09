"use on demand";
"use among threads";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerError,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  BlockKind,
  type HirFunction,
  type InstructionId,
  InstructionKind,
  InstructionValueKind,
  type Place,
  effectFmt,
  identifierNameValue,
  paramPatternPlace,
  withLvalueOfInstructionValue,
} from "../hir/index.ts";
import { patternOperands } from "../hir/visitors.ts";

/**
 * Create an invariant CompilerError (matches TS CompilerError.invariant).
 * When a loc is provided, creates a CompilerDiagnostic with an error detail item
 * (matching TS CompilerError.invariant which uses .withDetails()).
 */
function invariantError(reason: string, description: string | null): CompilerError {
  "use cold";
  return invariantErrorWithLoc(reason, description, null);
}

function invariantErrorWithLoc(reason: string, description: string | null, loc: SourceLocation | null): CompilerError {
  "use cold";
  const err = pinned(CompilerError.new());
  const diagnostic = pinned(
    CompilerDiagnostic.new(ErrorCategory.Invariant, reason, description).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc,
      message: reason,
    }),
  );
  err.pushDiagnostic(diagnostic);
  return err.moved();
}

/** Format an InstructionKind variant name (matches TS `${kind}` interpolation). */
function formatKind(kind: InstructionKind | null): string {
  if (kind !== null && kind === InstructionKind.Const) return "Const";
  if (kind !== null && kind === InstructionKind.Let) return "Let";
  if (kind !== null && kind === InstructionKind.Reassign) return "Reassign";
  if (kind !== null && kind === InstructionKind.Catch) return "Catch";
  if (kind !== null && kind === InstructionKind.HoistedConst) return "HoistedConst";
  if (kind !== null && kind === InstructionKind.HoistedLet) return "HoistedLet";
  if (kind !== null && kind === InstructionKind.HoistedFunction) return "HoistedFunction";
  if (kind !== null && kind === InstructionKind.Function) return "Function";
  return "null";
}

/** Format a Place like TS `printPlace()`: `<effect> <name>$<id>[<range>]{reactive}` */
function formatPlace(place: Pinned<Place>, env: Pinned<Environment>): string {
  const ident = env.identifiers.room[place.identifier];
  const n = ident.name;
  const name = n !== null ? asUtf8(identifierNameValue(n)) : "";
  const scopeId = ident.scope;
  const scope = scopeId !== null ? `_@${scopeId}` : "";
  const mutableRange =
    ident.mutableRange.end > (ident.mutableRange.start + 1) >>> 0 ? `[${ident.mutableRange.start}:${ident.mutableRange.end}]` : "";
  const reactive = place.reactive ? "{reactive}" : "";
  return `${formatted(f => effectFmt(place.effect, f))} ${name}$${place.identifier}${scope}${mutableRange}${reactive}`;
}

/**
 * Index into a collected list of declaration mutations to apply.
 *
 * We use a two-phase approach: first collect which declarations exist,
 * then apply mutations. This is because in the TS code, `declarations`
 * map stores references to LValue/LValuePattern and mutates `kind` through them.
 * In Rust, we track instruction indices and apply changes in a second pass.
 */
const enum DeclarationLocKind {
  /** An LValue from DeclareLocal or StoreLocal, or an LValuePattern from Destructure */
  Instruction,
  /** A parameter or context variable (seeded as Let, may be upgraded to Let on reassignment — already Let) */
  ParamOrContext,
}
type DeclarationLoc =
  { readonly kind: DeclarationLocKind.Instruction; readonly value: InstructionId } | { readonly kind: DeclarationLocKind.ParamOrContext };

function declarationLocInstruction(self: DeclarationLoc): InstructionId | null {
  "use inline";
  if (self.kind === DeclarationLocKind.Instruction) return self.value;
  return null;
}

export function rewriteInstructionKindsBasedOnReassignment(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Phase 1: Collect all information about which declarations need updates.
  //
  // Track: for each DeclarationId, the location of its first declaration,
  // and whether it needs to be changed to Let (because of reassignment).
  const declarations = pinned(IdMap.new<DeclarationLoc>());
  // Track which instructions should have their lvalue.kind set to Reassign
  const reassignLocs = pinned(new Vec<u32>());
  // Track which declaration locations need to be set to Let
  const letLocs = pinned(new Vec<u32>());
  // Track which instructions should have their lvalue.kind set to Const
  const constLocs = pinned(new Vec<u32>());
  // Track which Destructure instructions get a specific kind
  const destructureKindLocs = pinned(new Vec<[u32, InstructionKind]>());
  // Seed with parameters
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const ident = env.identifiers.room[place.identifier];
    if (ident.name !== null) declarations.insert(ident.declarationId, { kind: DeclarationLocKind.ParamOrContext });
  }
  // Seed with context variables
  for (const item of func.context.all()) {
    const ident = env.identifiers.room[item.identifier];
    if (ident.name !== null) declarations.insert(ident.declarationId, { kind: DeclarationLocKind.ParamOrContext });
  }
  // Process all blocks
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const blockKind = block.kind;
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      let lvalue: Pinned<Place>;
      switch (x.kind) {
        case InstructionValueKind.DeclareLocal: {
          const lvalue = x.lvalue;
          const declId = env.identifiers.room[lvalue.place.identifier].declarationId;
          if (declarations.containsKey(declId)) {
            throw new ThrownCompilerError(
              invariantErrorWithLoc(
                "Expected variable not to be defined prior to declaration",
                `${formatPlace(lvalue.place, env)} was already defined`,
                lvalue.place.loc,
              ),
            );
          }
          declarations.insert(declId, { kind: DeclarationLocKind.Instruction, value: instrId });
          continue;
        }
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const ident = env.identifiers.room[lvalue.place.identifier];
          if (ident.name !== null) {
            const declId = ident.declarationId;
            const existing = declarations.get(declId);
            if (existing !== null) {
              // Reassignment: mark existing declaration as Let, current as Reassign
              // A parameter or context variable is already Let.
              const loc = declarationLocInstruction(existing);
              if (loc !== null) letLocs.push(loc);
              reassignLocs.push(instrId);
            } else {
              // First store — mark as Const
              // Mirrors TS: CompilerError.invariant(!declarations.has(...))
              if (declarations.containsKey(declId)) {
                throw new ThrownCompilerError(
                  invariantErrorWithLoc(
                    "Expected variable not to be defined prior to declaration",
                    `${formatPlace(lvalue.place, env)} was already defined`,
                    lvalue.place.loc,
                  ),
                );
              }
              declarations.insert(declId, { kind: DeclarationLocKind.Instruction, value: instrId });
              constLocs.push(instrId);
            }
          }
          continue;
        }
        case InstructionValueKind.Destructure: {
          const lvalue = x.lvalue;
          let kind: InstructionKind | null = null;
          const iterator = pinned(patternOperands(lvalue.pattern));
          for (let iteratorPlace = iterator.next(); iteratorPlace !== null; iteratorPlace = iterator.next()) {
            const ident = env.identifiers.room[iteratorPlace.identifier];
            if (ident.name === null) {
              if (!(kind === null || kind === InstructionKind.Const)) {
                throw new ThrownCompilerError(
                  invariantErrorWithLoc(
                    "Expected consistent kind for destructuring",
                    `other places were \`${formatKind(kind)}\` but '${formatPlace(iteratorPlace, env)}' is const`,
                    iteratorPlace.loc,
                  ),
                );
              }
              kind = InstructionKind.Const;
            } else {
              const declId = ident.declarationId;
              const existing = declarations.get(declId);
              if (existing !== null) {
                // Reassignment
                if (!(kind === null || kind === InstructionKind.Reassign)) {
                  throw new ThrownCompilerError(
                    invariantErrorWithLoc(
                      "Expected consistent kind for destructuring",
                      `Other places were \`${formatKind(kind)}\` but '${formatPlace(iteratorPlace, env)}' is reassigned`,
                      iteratorPlace.loc,
                    ),
                  );
                }
                kind = InstructionKind.Reassign;
                // A parameter or context variable is already Let.
                const loc = declarationLocInstruction(existing);
                if (loc !== null) letLocs.push(loc);
              } else {
                // New declaration
                if (blockKind === BlockKind.Value)
                  throw new ThrownCompilerError(
                    invariantErrorWithLoc(
                      "TODO: Handle reassignment in a value block where the original declaration was removed by dead code elimination (DCE)",
                      null,
                      iteratorPlace.loc,
                    ),
                  );
                declarations.insert(declId, { kind: DeclarationLocKind.Instruction, value: instrId });
                if (!(kind === null || kind === InstructionKind.Const)) {
                  throw new ThrownCompilerError(
                    invariantErrorWithLoc(
                      "Expected consistent kind for destructuring",
                      `Other places were \`${formatKind(kind)}\` but '${formatPlace(iteratorPlace, env)}' is const`,
                      iteratorPlace.loc,
                    ),
                  );
                }
                kind = InstructionKind.Const;
              }
            }
          }
          if (kind === null) throw new ThrownCompilerError(invariantError("Expected at least one operand", null));
          destructureKindLocs.push([instrId, kind]);
          continue;
        }
        case InstructionValueKind.PostfixUpdate:
          lvalue = x.lvalue;
          break;
        case InstructionValueKind.PrefixUpdate:
          lvalue = x.lvalue;
          break;
        default:
          continue;
      }
      const ident = env.identifiers.room[lvalue.identifier];
      const declId = ident.declarationId;
      const existing = declarations.get(declId);
      if (existing === null) {
        throw new ThrownCompilerError(
          invariantErrorWithLoc("Expected variable to have been defined", `No declaration for ${formatPlace(lvalue, env)}`, lvalue.loc),
        );
      }
      // A parameter or context variable is already Let.
      const loc = declarationLocInstruction(existing);
      if (loc !== null) letLocs.push(loc);
    }
  }
  // Phase 2: Apply all collected mutations.
  for (const instrId of constLocs.all()) {
    const instr = func.instructions.room[instrId];
    const x = instr.value;
    if (x.kind === InstructionValueKind.StoreLocal) x.lvalue.kind = InstructionKind.Const;
  }
  for (const instrId of reassignLocs.all()) {
    const instr = func.instructions.room[instrId];
    const x = instr.value;
    if (x.kind === InstructionValueKind.StoreLocal) x.lvalue.kind = InstructionKind.Reassign;
  }
  // Apply destructure_kind_locs BEFORE let_locs: a Destructure that first
  // declares a variable gets kind=Const here, but if a later instruction
  // reassigns that variable the Destructure must become Let.  Applying
  // let_locs afterwards allows it to override the Const set here, matching
  // the TS behaviour where `declaration.kind = Let` mutates the original
  // lvalue reference after the Destructure's own `lvalue.kind = kind`.
  const instructionKinds = destructureKindLocs.all();
  for (const [instrId, kind] of instructionKinds) {
    const instr = func.instructions.room[instrId];
    const x = instr.value;
    if (x.kind === InstructionValueKind.Destructure) {
      let lvalue = x.lvalue;
      lvalue = lvalue.withKind(kind);
      instr.value = withLvalueOfInstructionValue(instr.value, lvalue);
    }
  }
  for (const instrId of letLocs.all()) {
    const instr = func.instructions.room[instrId];
    const x = instr.value;
    if (x.kind === InstructionValueKind.DeclareLocal || x.kind === InstructionValueKind.StoreLocal) {
      x.lvalue.kind = InstructionKind.Let;
    } else if (x.kind === InstructionValueKind.Destructure) {
      let lvalue = x.lvalue;
      lvalue = lvalue.withKind(InstructionKind.Let);
      instr.value = withLvalueOfInstructionValue(instr.value, lvalue);
    }
  }
}

// From src/react_compiler/ssa/rewrite_instruction_kinds_based_on_reassignment.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
