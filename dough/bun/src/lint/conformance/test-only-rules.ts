"use on demand";
"use among threads";
import { Buf, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../../common/answers.ts";
import { slice } from "../ast/index.ts";
import { Stmt, StmtTag } from "../ast/stmt.ts";
import { NodeKind } from "../ast/walk.ts";
import { Severity } from "../context.ts";
import { Fix } from "../fix.ts";
import { LintMessage, NotNumbers, RuleIdKind, type Suggestion, type Suppression } from "../linter/message.ts";
import type { File } from "../runner.ts";
import { SemanticSymbol, nodeScope, variables } from "../semantic/index.ts";
import { Variables } from "../semantic/variables.ts";
import { position } from "../source.ts";
import { Span } from "../span.ts";
import { CowKind } from "../../model/alloc/borrow.ts";

/** The rule names, as written in the comments. */
const RULES: Lasting<string[]> = [
  "custom/use-every-a",
  "@rule-tester/use-every-a",
  "custom/use-x",
  "test/use-a",
  "test/unknown-ref",
  "@rule-tester/collect-unused-vars",
  "custom/add-named-import",
  "@rule-tester/add-named-import",
];

/** True if `skip`, a case's recorded skip reason, is about a rule implemented in this file. */
export function isKnown(skip: Bytes): boolean {
  "use inline";
  return startsWithText(skip, "test-only plugin: ") || startsWithText(skip, "test-only rule: ");
}

/** ESLint's `sourceCode.markVariableAsUsed(name, node)` for each statement of the kinds `tags`. */
function markAsUsed(file: File, name: string, tags: Lasting<StmtTag[]>): void {
  for (const part of tags) {
    for (const item of file.stmtsOf(part)) {
      const statement = Stmt.fromRaw(file, item);
      const symbol = nodeScope({ kind: NodeKind.Stmt, value: statement }).resolve(name);
      if (symbol !== null) symbol.markUsed();
    }
  }
}

/** `custom/add-named-import`: reports a fix at the end of each import's named specifiers. */
function addNamedImport(file: File, id: string, into: Pinned<Vec<Pinned<LintMessage>>>): void {
  for (const item of file.stmtsOf(StmtTag.Import)) {
    const statement = Stmt.fromRaw(file, item);
    const span = statement.span();
    const text = slice(file, span);
    const brace = immutableLastIndexOfChar(text, ch("}"));
    if (brace === null) continue;
    const hasComma = endsWithText(trimAsciiEnd(cut(text, 0, brace)), ",");
    const start = position(file, span.start);
    const end = position(file, span.end);
    const at = (span.start + (brace >>> 0)) >>> 0;
    into.push(
      new LintMessage(
        { kind: RuleIdKind.Unknown, value: bytesNear(id) },
        Severity.Warn,
        /* message */ Buf.ofText("Add I18nManager."),
        /* messageId */ { kind: CowKind.Borrowed, value: "" },
        start.line,
        (start.column + 1) >>> 0,
        [end.line, (end.column + 1) >>> 0],
        /* isFatal */ false,
        /* claim */ null,
        new Fix(Span.new(at, at), hasComma ? Buf.ofText("I18nManager") : Buf.ofText(",I18nManager")),
        /* suggestions */ new Records<Suggestion>(),
        new Vec<Suppression>(),
        /* commentsApplyAt */ null,
        NotNumbers.default(),
        /* details */ null,
        /* constantHelp */ null,
        /* reported */ 0,
      ),
    );
  }
}

/** The rules from this file that a case's code enables. */
export class Enabled implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<string>>>,
    /** The messages they report. */
    readonly messages: Inline<Pinned<Vec<Pinned<LintMessage>>>>,
  ) {}

  static inCode(code: Bytes): Enabled {
    const all = pinned(new Vec<string>());
    for (const item of RULES) {
      if (!contains(code, bytesNear(item))) continue;
      all.push(item);
    }
    return new Enabled(all.moved(), new Vec<Pinned<LintMessage>>());
  }

  /** Applies their effects. Call it before the rules that look at the whole file at the end. */
  prepare(this: Pinned<Enabled>, file: File): void {
    for (const name of this.names.all()) {
      if (name === "custom/use-every-a" || name === "@rule-tester/use-every-a") {
        markAsUsed(file, "a", [StmtTag.Var, StmtTag.Return]);
      } else if (name === "custom/use-x") {
        markAsUsed(file, "x", [StmtTag.Var]);
      } else if (name === "test/use-a") {
        markAsUsed(file, "a", [StmtTag.Var]);
      } else if (name === "test/unknown-ref") {
        // It gives each variable a reference that isn't in the code, so nothing can be assumed about the
        // variable anymore.
        const fileVariables = variables(file).list.all();
        for (let item = 0; item < fileVariables.length; item++) {
          if (Variables.isImplicit(fileVariables[item])) continue;
          SemanticSymbol.at(file, item >>> 0).markUsed();
        }
      } else if (name === "custom/add-named-import" || name === "@rule-tester/add-named-import") {
        addNamedImport(file, name, this.messages);
      }
    }
  }

  /** `messages` is the linter's output. The linter doesn't know these rules. */
  finish(this: Pinned<Enabled>, messages: Pinned<Vec<Pinned<LintMessage>>>): Vec<Pinned<LintMessage>> {
    messages.retain(it => {
      const ruleId = it.ruleId;
      let holds: boolean = false;
      if (ruleId !== null && ruleId.kind === RuleIdKind.Unknown) {
        const id = ruleId.value;
        if (RULES.some(x => isText(id, x))) holds = true;
      }
      return !holds;
    });
    messages.add(this.messages.all());
    sortSliceByKey(messages.all(), (it: Pinned<LintMessage>): [u32, u32] => [it.line, it.column], u32AndU32CmpOrd2);
    return messages.moved();
  }
}
