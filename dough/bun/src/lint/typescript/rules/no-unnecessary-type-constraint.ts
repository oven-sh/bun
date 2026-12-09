"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { TypeParam } from "../../ast/decl.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { splitLastChunk } from "../../../model/core/slice.ts";
import { Keyword, keywordText } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REQUIRES_GENERIC_DECLARATION_DISAMBIGUATION_TABLE: Lasting<Bytes[]> = [letters(".cts"), letters(".mts"), letters(".tsx")];

/** Disallow unnecessary constraints on generic types. */
export class NoUnnecessaryTypeConstraint implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-type-constraint", Kind.Suggestion).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().typeParams();
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryTypeConstraint {
    return new NoUnnecessaryTypeConstraint();
  }

  onTypeParam(param: TypeParam, cx: Pinned<Cx<NoUnnecessaryTypeConstraint>>): void {
    const constraint = param.constraint();
    if (constraint === null) return;
    const kind = constraint.kind();
    if (!(kind.kind === TypeKindTag.Keyword && (kind.value === Keyword.Any || kind.value === Keyword.Unknown))) return;
    const keyword = kind.value;
    const parent = param.parent();
    // The type parameter of an `infer` or a mapped type isn't in a type parameter list.
    if (parent.kind === NodeKind.Type) return;
    const gone = pinned(
      cx
        .report(param, UNNECESSARY_CONSTRAINT)
        .data("name", param.getName())
        .data("constraint", keywordText(keyword))
        .labelsWith(labels => {
          labels.pushTypeNode(constraint, "");
        })
        .suggestWith(REMOVE_UNNECESSARY_CONSTRAINT, [["constraint", keywordText(keyword)]], fixer => {
          // Only `<T>() => {}` needs a trailing comma.
          const holds = parent.kind === NodeKind.Func && parent.value.isArrow() && parent.value.typeParams().getLen(TypeParam) === 1;
          const holds2 =
            holds &&
            requiresGenericDeclarationDisambiguation(fixer.path) &&
            holdsFor(skipTrivia(fixer.hir.text, param.span().end), at => !(at < fixer.hir.text.length && fixer.hir.text[at] === ch(",")));
          const addsTrailingComma = holds2 && param.default() === null;
          return pinned(fixerReplace(fixer, Span.new(param.getName().span().end, constraint.span().end), addsTrailingComma ? "," : ""));
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const REMOVE_UNNECESSARY_CONSTRAINT: Message = Message.new(
  "removeUnnecessaryConstraint",
  "Remove the unnecessary `{{constraint}}` constraint.",
);

const UNNECESSARY_CONSTRAINT: Message = Message.new(
  "unnecessaryConstraint",
  "Constraining the generic type `{{name}}` to `{{constraint}}` does nothing and is unnecessary.",
);

/** Upstream's `checkRequiresGenericDeclarationDisambiguation`: in such a file `<T>() => {}` isn't an arrow function. */
function requiresGenericDeclarationDisambiguation(path: Bytes): boolean {
  const parts = splitLastChunk(path);
  if (parts === null) return false;
  const [before, extension] = parts;
  return (
    !(before.length === 0 || (before.length > 0 && (before[before.length - 1] === 47 || before[before.length - 1] === 92))) &&
    REQUIRES_GENERIC_DECLARATION_DISAMBIGUATION_TABLE.some(x => eqIgnoreAsciiCase(extension, x))
  );
}
