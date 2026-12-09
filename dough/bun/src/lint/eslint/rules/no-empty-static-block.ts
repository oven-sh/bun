"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { slice } from "../../../ahead.ts";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Member } from "../../ast/decl.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { commentsIn } from "../../tokens/index.ts";
import { MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty static blocks. */
export class NoEmptyStaticBlock implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-empty-static-block", Kind.Suggestion).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  static new(given: Lasting<Json[]>): NoEmptyStaticBlock {
    return new NoEmptyStaticBlock();
  }

  onMember(member: Member, cx: Pinned<Cx<NoEmptyStaticBlock>>): void {
    "use inline";
    if (member.kind() === MemberKind.StaticBlock) NoEmptyStaticBlock.check(member, cx);
  }

  static check(member: Member, cx: Pinned<Cx<NoEmptyStaticBlock>>): void {
    "use noinline";
    const func = member.func();
    if (func === null) return;
    const bodyStatements = func.bodyStatements();
    if (bodyStatements === null || !bodyStatements.isEmpty(Stmt)) return;
    const braces = func.bodySpan();
    if (braces === null) return;
    // Without statements, only whitespace and comments can be between the braces.
    const inside = braces.shrink(1, 1);
    // For oxlint a comment before the `{` also makes it non-empty.
    const isFilled = cx.base.file.language.isOxlint && commentsIn(cx.base.file, member.span()).next() !== null;
    if (!isFilled && isAllJsWhitespace(slice(cx.base.file, inside))) {
      // oxlint's report starts at the `static`, and its fix removes the block.
      if (cx.base.file.language.isOxlint) {
        cx.report(member.span(), UNEXPECTED)
          .fix(fixer => pinned(fixerRemove(fixer, member.span())))
          .drop();
      } else {
        const gone = pinned(
          cx.report(braces, UNEXPECTED).suggest(SUGGEST_COMMENT, fixer => pinned(fixerReplace(fixer, inside, " /* empty */ "))),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected empty static block.");
const SUGGEST_COMMENT: Message = Message.new("suggestComment", "Add comment inside empty static block.");
