"use on demand";
"use among threads";
import { NOTHING } from "../../../rust/bytes.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  type CompilerError,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  InstructionValueKind,
  type LValue,
  type LoweredFunction,
  type Place,
  effectFmt,
  identifierNameValue,
} from "../hir/index.ts";
import { patternOperands } from "../hir/visitors.ts";
import { nestedTooDeeply, threadHasStack } from "../lowering/index.ts";

/** Variable reference kind: local, context, or destructure. */
const enum VarRefKind {
  Local,
  Context,
  Destructure,
}

function varRefKindFmt(self: VarRefKind, f: Formatter): true | null {
  "use inline";
  switch (self) {
    case VarRefKind.Local:
      f.add("local");
      return true;
    case VarRefKind.Context:
      f.add("context");
      return true;
    default:
      f.add("destructure");
      return true;
  }
}

class IdentifierKinds implements Value {
  constructor(
    /** Where each identifier was referenced last, and as what. */
    readonly last: Inline<Pinned<IdMap<IdentifierId, [SourceLocation | null, VarRefKind]>>>,
    /**
     * The identifiers that are referenced as context variables anywhere. Only these can be
     * referenced inconsistently.
     */
    readonly context: Inline<Pinned<IdBitSet<IdentifierId>>>,
    /** Whether `context` has them all. */
    readonly isContextComplete: boolean,
  ) {}
}

/** Returns whether all of the function was seen. */
function collectContextIdentifiers(
  func: Pinned<HirFunction>,
  functions: Lasting<Pinned<HirFunction>[]>,
  context: Pinned<IdBitSet<IdentifierId>>,
): boolean {
  if (!threadHasStack()) return false;
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const x = func.instructions.room[instrId].value;
      let lvalue: Pinned<LValue>;
      let loweredFunc: LoweredFunction;
      arm2: {
        switch (x.kind) {
          case InstructionValueKind.DeclareContext:
            lvalue = x.lvalue;
            break;
          case InstructionValueKind.StoreContext:
            lvalue = x.lvalue;
            break;
          case InstructionValueKind.LoadContext:
            context.insert(x.place.identifier);
            continue;
          case InstructionValueKind.FunctionExpression:
            loweredFunc = x.loweredFunc;
            break arm2;
          case InstructionValueKind.ObjectMethod:
            loweredFunc = x.loweredFunc;
            break arm2;
          default:
            continue;
        }
        context.insert(lvalue.place.identifier);
        continue;
      }
      const inner = functions[loweredFunc.func];
      if (!collectContextIdentifiers(inner, functions, context)) return false;
    }
  }
  return true;
}

/**
 * Validates that context variable lvalues are used consistently.
 *
 * Port of ValidateContextVariableLValues.ts
 */
export function validateContextVariableLvalues(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  "use inline";
  validateContextVariableLvaluesWithErrors(func, env.functions.all(), env.identifiers.all(), env.errors);
}

/**
 * Like `validateContextVariableLvalues`, but writes diagnostics into the
 * provided `errors` instead of `env.errors`. Useful when the caller wants to
 * discard the diagnostics (e.g. when lowering is incomplete).
 */
function validateContextVariableLvaluesWithErrors(
  func: Pinned<HirFunction>,
  functions: Lasting<Pinned<HirFunction>[]>,
  identifiers: Lasting<Identifier[]>,
  errors: Pinned<CompilerError>,
): void {
  const context = pinned(IdBitSet.default<IdentifierId>());
  const isContextComplete = collectContextIdentifiers(func, functions, context);
  if (isContextComplete && context.isEmpty()) return;
  const identifierKinds = pinned(new IdentifierKinds(IdMap.new(), context.moved(), isContextComplete));
  validateContextVariableLvaluesImpl(func, identifierKinds, functions, identifiers, errors);
}

function validateContextVariableLvaluesImpl(
  func: Pinned<HirFunction>,
  identifierKinds: Pinned<IdentifierKinds>,
  functions: Lasting<Pinned<HirFunction>[]>,
  identifiers: Lasting<Identifier[]>,
  errors: Pinned<CompilerError>,
): void {
  if (!threadHasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const innerFunctionIds = pinned(new Vec<u32>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const value = instr.value;
      // Upstream has a Todo for an lvalue in any other value. There is none.
      let lvalue: Pinned<LValue>;
      let lvalue2: Pinned<LValue>;
      let lvalue3: Pinned<Place>;
      arm3: {
        arm2: {
          switch (value.kind) {
            case InstructionValueKind.DeclareContext:
              lvalue = value.lvalue;
              break;
            case InstructionValueKind.StoreContext:
              lvalue = value.lvalue;
              break;
            case InstructionValueKind.LoadContext:
              visit(identifierKinds, value.place, VarRefKind.Context, identifiers, errors);
              continue;
            case InstructionValueKind.StoreLocal:
              lvalue2 = value.lvalue;
              break arm2;
            case InstructionValueKind.DeclareLocal:
              lvalue2 = value.lvalue;
              break arm2;
            case InstructionValueKind.LoadLocal:
              visit(identifierKinds, value.place, VarRefKind.Local, identifiers, errors);
              continue;
            case InstructionValueKind.PostfixUpdate:
              lvalue3 = value.lvalue;
              break arm3;
            case InstructionValueKind.PrefixUpdate:
              lvalue3 = value.lvalue;
              break arm3;
            case InstructionValueKind.Destructure: {
              const iterator = pinned(patternOperands(value.lvalue.pattern));
              for (let place = iterator.next(); place !== null; place = iterator.next()) {
                visit(identifierKinds, place, VarRefKind.Destructure, identifiers, errors);
              }
              continue;
            }
            case InstructionValueKind.FunctionExpression:
              innerFunctionIds.push(value.loweredFunc.func);
              continue;
            case InstructionValueKind.ObjectMethod:
              innerFunctionIds.push(value.loweredFunc.func);
              continue;
            default:
              continue;
          }
          visit(identifierKinds, lvalue.place, VarRefKind.Context, identifiers, errors);
          continue;
        }
        visit(identifierKinds, lvalue2.place, VarRefKind.Local, identifiers, errors);
        continue;
      }
      visit(identifierKinds, lvalue3, VarRefKind.Local, identifiers, errors);
    }
  }
  // Process inner functions after the block loop to avoid borrow conflicts
  for (const funcId of innerFunctionIds.all()) {
    const innerFunc = functions[funcId];
    validateContextVariableLvaluesImpl(innerFunc, identifierKinds, functions, identifiers, errors);
  }
}

/** Format a place like TS `printPlace()`: `<effect> <name>$<id>` */
function formatPlace(place: Pinned<Place>, identifiers: Lasting<Identifier[]>): string {
  const id = place.identifier;
  const ident = identifiers[id];
  const n = ident.name;
  const name = n !== null ? identifierNameValue(n) : NOTHING;
  return `${formatted(f => effectFmt(place.effect, f))} ${asUtf8(name)}$${id}`;
}

function visit(
  identifiers: Pinned<IdentifierKinds>,
  place: Pinned<Place>,
  kind: VarRefKind,
  envIdentifiers: Lasting<Identifier[]>,
  errors: Pinned<CompilerError>,
): void {
  const isEverContext = identifiers.context.contains(place.identifier);
  if (identifiers.isContextComplete && !isEverContext) return;
  const at = identifiers.last.index.position(place.identifier);
  if (at !== null) {
    const wasContext = identifiers.last.values.room[at][1] === VarRefKind.Context;
    const isContext = kind === VarRefKind.Context;
    if (wasContext !== isContext) {
      if (identifiers.last.values.room[at][1] === VarRefKind.Destructure || kind === VarRefKind.Destructure) {
        const loc = kind === VarRefKind.Destructure ? place.loc : identifiers.last.values.room[at][0];
        errors.pushDiagnostic(
          CompilerDiagnostic.new(ErrorCategory.Todo, "Support destructuring of context variables", null).withDetail({
            kind: CompilerDiagnosticDetailKind.Error,
            loc,
            message: null,
          }),
        );
        return;
      }
      throw new ThrownCompilerDiagnostic(inconsistentRefError(place, envIdentifiers, kind, identifiers.last.values.room[at][1]));
    }
    identifiers.last.values.room[at] = [place.loc, identifiers.last.values.room[at][1]];
    identifiers.last.values.room[at] = [identifiers.last.values.room[at][0], kind];
    return;
  }
  identifiers.last.insert(place.identifier, [place.loc, kind]);
}

function inconsistentRefError(
  place: Pinned<Place>,
  envIdentifiers: Lasting<Identifier[]>,
  kind: VarRefKind,
  prevKind: VarRefKind,
): CompilerDiagnostic {
  "use cold";
  const placeStr = formatPlace(place, envIdentifiers);
  const formatted2 = pinned(
    CompilerDiagnostic.new(
      ErrorCategory.Invariant,
      "Expected all references to a variable to be consistently local or context references",
      `Identifier ${placeStr} is referenced as a ${formatted(f => varRefKindFmt(kind, f))} variable, but was previously referenced as a ${formatted(f => varRefKindFmt(prevKind, f))} variable`,
    ),
  );
  return formatted2.withDetail({
    kind: CompilerDiagnosticDetailKind.Error,
    loc: place.loc,
    message: `this is ${formatted(f => varRefKindFmt(prevKind, f))}`,
  });
}
