"use on demand";
"use among threads";
import { type Bytes, isAsciiLower, isAsciiUpper, isText } from "../../../rust/bytes.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { latin1 } from "dough";
import { CompilerErrorDetail, ErrorCategory } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import { type BasicBlock, type HirFunction, InstructionValueKind, PropertyLiteralKind } from "../hir/index.ts";

/**
 * Validates that capitalized functions are not called directly (they should be rendered as JSX).
 *
 * Port of ValidateNoCapitalizedCalls.ts.
 */
export function validateNoCapitalizedCalls(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const capitalLoadGlobals = pinned(IdMap.new<Bytes>());
  const capitalizedProperties = pinned(IdMap.new<Bytes>());
  const reason =
    "Capitalized functions are reserved for components, which must be invoked with JSX. If this is a component, render it with JSX. Otherwise, ensure that it has no hook calls and rename it to begin with a lowercase letter. Alternatively, if you know for a fact that this function is not a component, you can allowlist it via the compiler config";
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const value = instr.value;
      switch (value.kind) {
        case InstructionValueKind.LoadGlobal: {
          const name = value.binding.getName();
          // We don't want to flag CONSTANTS()
          if (name.length > 0 && isAsciiUpper(name[0]) && name.some(x => isAsciiLower(x)) && !isAllowed(env, name))
            capitalLoadGlobals.insert(lvalueId, name);
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee, loc } = value;
          const calleeId = callee.identifier;
          const calleeName = capitalLoadGlobals.get(calleeId);
          if (calleeName !== null) {
            env.recordError(
              new CompilerErrorDetail(
                ErrorCategory.CapitalizedCalls,
                reason,
                /* description */ `${asUtf8(calleeName)} may be a component`,
                loc,
                /* suggestions */ null,
              ),
            );
            continue;
          }
          break;
        }
        case InstructionValueKind.PropertyLoad: {
          const property = value.property;
          if (property.kind === PropertyLiteralKind.String) {
            const propName = property.value;
            if (propName.length > 0 && isAsciiUpper(propName[0])) capitalizedProperties.insert(lvalueId, propName);
          }
          break;
        }
        case InstructionValueKind.MethodCall: {
          const { property, loc } = value;
          const propertyId = property.identifier;
          const propName = capitalizedProperties.get(propertyId);
          if (propName !== null) {
            env.recordError(
              new CompilerErrorDetail(
                ErrorCategory.CapitalizedCalls,
                reason,
                /* description */ `${asUtf8(propName)} may be a component`,
                loc,
                /* suggestions */ null,
              ),
            );
          }
          break;
        }
      }
    }
  }
}

/** The allow list is the keys of the global registry and the entries of the config. */
function isAllowed(env: Pinned<Environment>, name: Bytes): boolean {
  if (isUtf8(name) && env.globals.containsKey(latin1(name))) return true;
  const validateNoCapitalizedCalls = env.config.validateNoCapitalizedCalls;
  const all: Lasting<Pinned<Vec<string>>[]> = validateNoCapitalizedCalls !== null ? [validateNoCapitalizedCalls] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    for (const item of part.all()) {
      if (isText(name, item)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}
