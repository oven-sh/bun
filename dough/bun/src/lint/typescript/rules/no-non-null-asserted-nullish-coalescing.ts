"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { isConfiguredGlobal } from "../../utils/ast-utils.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow non-null assertions in the left operand of a nullish coalescing operator. */
export class NoNonNullAssertedNullishCoalescing implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-non-null-asserted-nullish-coalescing", Kind.Problem).getHasSuggestions().withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.NonNull]);
  }

  static new(given: Lasting<Json[]>): NoNonNullAssertedNullishCoalescing {
    return new NoNonNullAssertedNullishCoalescing();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNonNullAssertedNullishCoalescing, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) return;
    const operand = kind.value;
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) return;
    const parent = parent2.value;
    const parentKind = parent.kind();
    const isLeftOfNullish = parentKind.kind === ExprKindTag.Binary && parentKind.op === BinOp.Nullish && parentKind.left.eq2(e);
    // `a?.b! ?? c`: the left operand is the `ChainExpression`.
    if (!isLeftOfNullish || e.isInOptionalChain()) return;
    const end = e.span().end;
    const operandKind = operand.kind();
    if (operandKind.kind === ExprKindTag.Ident) {
      const name = operandKind.value;
      const variable = operand.symbol();
      if (variable !== null) {
        if (!hasAssignmentBefore(variable, end, cx.state)) return;
      } else if (variable === null && isConfiguredGlobal(cx.base.file, name.bytes())) {
        // For ESLint it's a variable without definitions.
        const file = cx.base.file;
        if (cx.state.globalFirstWrites === null) {
          const firstWrites = pinned(HashMap.default2<Name, u32, typeof OfNameName>(OfNameName));
          const all = referenceList(file).unresolved();
          const list = referenceList(file).all.all();
          for (const item of all) {
            const reference = new Reference(file, list[item]);
            if (!reference.isWrite()) continue;
            const x = firstWrites.findOrInsert(reference.getName(), 0xffffffff);
            const next = Math.min(reference.span().end, firstWrites.rows.values.room[x]);
            firstWrites.rows.values.room[x] = next;
          }
          cx.state.globalFirstWrites = firstWrites;
        }
        const firstWrites = cx.state.globalFirstWrites;
        const eq2 = firstWrites.find(name);
        if (!(eq2 !== null && firstWrites.rows.values.room[eq2] < end)) return;
      }
    }
    const gone = pinned(
      cx
        .report(e, NO_NON_NULL_ASSERTED_NULLISH_COALESCING)
        .suggest(SUGGEST_REMOVING_NON_NULL, fixer => pinned(fixerRemove(fixer, Span.new((end - 1) >>> 0, end)))),
    );
    gone.drop();
  }
}

const NO_NON_NULL_ASSERTED_NULLISH_COALESCING: Message = Message.new(
  "noNonNullAssertedNullishCoalescing",
  "The nullish coalescing operator is designed to handle undefined and null - using a non-null assertion is not needed.",
);

const SUGGEST_REMOVING_NON_NULL: Message = Message.new("suggestRemovingNonNull", "Remove the non-null assertion.");

/** Caches the end of the first thing that assigns a value to each variable. */
export class State implements Value {
  constructor(
    readonly variableFirstWrites: Inline<Pinned<IdMap<SemanticSymbol, u32 | null>>>,
    /** Keyed by name, for names the file doesn't declare. `null` until first use. */
    public globalFirstWrites: Pinned<HashMap<Name, u32, typeof OfNameName>> | null,
  ) {}

  moved(): State {
    return new State(this.variableFirstWrites.moved(), this.globalFirstWrites);
  }

  static default(): State {
    return new State(
      IdMap.default(() => HashMap.default2<u32, u32 | null, typeof ManualsOfU32>(ManualsOfU32)),
      null,
    );
  }
}

/** True if something that ends before `end` assigns a value to `variable`. */
function hasAssignmentBefore(variable: SemanticSymbol, end: u32, state: Pinned<State>): boolean {
  const to = state.variableFirstWrites.ids.getOrInsertWith_2(variable.index, () => {
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const ofVariable = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      const declaration = newDeclaration(file, item);
      const declarationNode = lintSemanticDeclarationNode(declaration);
      const x =
        declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl
          ? declarationNode.value.isDefinite() || declarationNode.value.init() !== null
            ? declarationNode.value.span().end
            : null
          : null;
      if (x === null) continue;
      if (top === null || orderOf(x, top) < 0) {
        best = x;
        top = x;
      }
    }
    for (const item of ofVariable) {
      const reference = new Reference(variable.file, list[item]);
      if (!reference.isWrite()) continue;
      const end = reference.span().end;
      if (top === null || orderOf(end, top) < 0) {
        best = end;
        top = end;
      }
    }
    return best;
  });
  const toAimed: u32 | null = aimed(to);
  return toAimed !== null && toAimed < end;
}
