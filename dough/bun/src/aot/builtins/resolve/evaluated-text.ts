"use on demand";
"use among threads";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { EvaluatedText, EvaluatedTextForm } from "../resolve.ts";
import { ExprStateKind, evaluatedCalls, state, valueOf } from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { ConstantKind, FoldedValueKind } from "../../../sema/fold.ts";
import { type CallId, type ExprId, ExprKindTag, exprIdFrom, fileInIsSettledEval, fileInWrittenArgs } from "../../../sema/hir.ts";

function evaluatedTextForm(id: BuiltinId): EvaluatedTextForm | null {
  "use inline";
  if (id === BuiltinId.Function) return EvaluatedTextForm.FunctionBody;
  if (id === BuiltinId.Eval) return EvaluatedTextForm.Script;
  return null;
}

export function constantText(self: Resolver, argument: ExprId): SemaAtom | null {
  const input = self.input;
  const inputConstant = input.decisions.constant(input.hir, argument);
  if (!(inputConstant.kind === FoldedValueKind.Constant || inputConstant.kind === FoldedValueKind.ConstantOutsideDeadZone)) return null;
  const inputConstantConstant = inputConstant.value;
  if (inputConstantConstant.kind === ConstantKind.String) return inputConstantConstant.value;
  return null;
}

function constantTexts(self: Resolver, form: EvaluatedTextForm, call: CallId): Pinned<Vec<SemaAtom>> | null {
  const hir = self.input.hir;
  const range = fileInWrittenArgs(hir, call).range();
  const all = hir.ids;
  const [from, to] = range;
  if (form === EvaluatedTextForm.FunctionBody) {
    const vec = pinned(new Vec<u32>(64));
    let found: boolean = true;
    for (let i = from; i < to; i++) {
      const text = constantText(self, exprIdFrom(all[i]));
      if (text !== null) vec.push(text);
      if (text === null) {
        found = false;
        break;
      }
    }
    return found ? vec : null;
  }
  if (from >= to) return null;
  const text = constantText(self, exprIdFrom(all[from]));
  if (text === null) return null;
  return vecOf<u32>([text]);
}

function findEvaluatedText(self: Resolver, expr: ExprId): EvaluatedText | null {
  const input = self.input;
  switch (state(self, expr).kind) {
    case ExprStateKind.NotEvaluated:
      return null;
    case ExprStateKind.Unvisited:
    case ExprStateKind.InProgress:
    case ExprStateKind.Unresolved:
    case ExprStateKind.Builtin:
    case ExprStateKind.Held:
    case ExprStateKind.DynamicGlobal:
    case ExprStateKind.Intrinsic:
      break;
  }
  const kind = input.hir.exprs[expr].kind;
  let call: u32;
  let isConstruct: boolean;
  if (kind.kind === ExprKindTag.Call) {
    call = kind.value;
    isConstruct = false;
  } else if (kind.kind === ExprKindTag.New) {
    call = kind.value;
    isConstruct = true;
  } else {
    return null;
  }
  const callee = valueOf(self, input.hir.calls[call].callee);
  if (callee === null) return null;
  const form = evaluatedTextForm(callee.path.id);
  if (form === null) return null;
  const isDirectEval = input.bound.evalScope(expr) !== null || fileInIsSettledEval(input.hir, call);
  if (isDirectEval || (form === EvaluatedTextForm.Script && isConstruct)) return null;
  const texts = constantTexts(self, form, call);
  if (texts === null) return null;
  return new EvaluatedText(expr, texts);
}

export function collectEvaluatedTexts(self: Resolver): void {
  const all = evaluatedCalls(self);
  const vec = pinned(new Vec<EvaluatedText>());
  for (const item of all) {
    const evaluatedText = findEvaluatedText(self, item);
    if (evaluatedText === null) continue;
    vec.push(evaluatedText);
  }
  self.output.evaluatedTexts.become(vec);
}
