"use on demand";
"use among threads";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { bestMatch } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

const NEXTJS_DATA_FETCHING_FUNCTIONS: [string, string, string] = ["getStaticProps", "getStaticPaths", "getServerSideProps"];

const CHECK_FUNCTION_NAME_TABLE: Lasting<string[]> = [
  NEXTJS_DATA_FETCHING_FUNCTIONS[0],
  NEXTJS_DATA_FETCHING_FUNCTIONS[1],
  NEXTJS_DATA_FETCHING_FUNCTIONS[2],
];

/** Detects common typos in Next.js data fetching function names. */
export class NoTypos implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-typos", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var, StmtTag.Fn]);
  }

  static new(given: Lasting<Json[]>): NoTypos {
    return new NoTypos();
  }

  start(file: File): true | null {
    return isPage(file.path) || null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoTypos>>): void {
    if (!stmt.isExported() || stmt.isDefaultExport()) return;
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Var) {
      const declarators = kind.value;
      for (const declarator of declarators.each(VarDecl)) {
        const id = declarator.pat();
        const name = id.asIdent();
        if (name !== null) checkFunctionName(name, id.span(), cx);
      }
      return;
    }
    if (kind.kind === StmtKindTag.Fn) {
      const func = kind.value;
      const id = func.getName();
      if (id !== null) checkFunctionName(id.name, id.span(), cx);
    }
  }
}

const NO_TYPOS: Message = Message.new("", "`{{typo}}` may be a typo. Did you mean `{{suggestion}}`?");
const CHANGE: Message = Message.new("", "Change `{{typo}}` to `{{suggestion}}`");
const THRESHOLD: usize = 1;

/** True if the file is under the first `pages` directory in its path, but not in that directory's `api`. */
function isPage(filePath: Bytes): boolean {
  const left = split(filePath, letters("/"));
  let found: boolean = false;
  for (let it = left.iteratorNext(); it !== null; it = left.iteratorNext()) {
    if (!!(it.length === 0 || (it.length === 1 && it[0] === ch(".")))) continue;
    if (isText(it, "pages")) {
      found = true;
      break;
    }
  }
  if (!found) return false;
  let bytes: Bytes | null = null;
  for (let it = left.iteratorNext(); it !== null; it = left.iteratorNext()) {
    if (!!(it.length === 0 || (it.length === 1 && it[0] === ch(".")))) continue;
    bytes = it;
    break;
  }
  return bytes !== null && !isText(bytes, "api");
}

function checkFunctionName(name: Name, span: Span, cx: Pinned<Cx<NoTypos>>): void {
  const suggestion = bestMatch(name.bytes(), CHECK_FUNCTION_NAME_TABLE, THRESHOLD);
  if (suggestion !== null) {
    const data: [[string, Bytes], [string, Bytes]] = [
      ["typo", name.bytes()],
      ["suggestion", bytesNear(suggestion)],
    ];
    const report = pinned(cx.report(span, NO_TYPOS).data("typo", name).data("suggestion", suggestion));
    report.suggestWith(CHANGE, [data[0], data[1]], fixer => pinned(fixerReplace(fixer, span, suggestion))).drop();
  }
}
