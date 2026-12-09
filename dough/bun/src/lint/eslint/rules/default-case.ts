"use on demand";
"use among threads";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { letters } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Case, type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectRegex, objectStr, optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { commentsAfter } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `default` cases in `switch` statements. */
export class DefaultCase implements Value {
  constructor(
    /** `null` means `/^no default$/iu`. */
    readonly commentPattern: Pinned<Regex> | null,
    /** Same for oxlint, which ignores case. */
    readonly oxlintCommentPattern: Pinned<Regex> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("default-case", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  static new(options: Lasting<Json[]>): DefaultCase {
    const options2 = optionsObject(options, 0);
    const flags = "u";
    const str2 = objectStr(options2, "commentPattern");
    const commentPattern = str2 === null || (str2 !== null && str2 === "") ? null : objectRegex(options2, "commentPattern", flags);
    const flags2 = "iu";
    const str3 = objectStr(options2, "commentPattern");
    return new DefaultCase(
      commentPattern,
      str3 === null || (str3 !== null && str3 === "") ? null : objectRegex(options2, "commentPattern", flags2),
    );
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<DefaultCase>>): void {
    const stmtSwitch = stmt.asSwitch();
    if (stmtSwitch === null) return;
    const cases = stmtSwitch[1];
    const lastCase = cases.last(Case);
    if (lastCase === null) return;
    if (cases.some(Case, case2 => case2.isDefault())) return;
    const comment = commentsAfter(cx.base.file, lastCase).nextBack();
    let isExcused: boolean;
    if (comment !== null) {
      const value = trimJsWhitespace(comment.commentValue());
      const pattern = cx.base.file.language.isOxlint ? this.oxlintCommentPattern : this.commentPattern;
      isExcused = pattern !== null ? pattern.test(value) : eqIgnoreAsciiCase(value, letters("no default"));
    } else {
      isExcused = false;
    }
    if (!isExcused) cx.report(stmt, MISSING_DEFAULT_CASE).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_DEFAULT_CASE: Message = Message.new("missingDefaultCase", "Expected a default case.");
