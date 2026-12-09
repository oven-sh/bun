"use on demand";
"use among threads";
import { concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { type Iter, body } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import {
  AstKindTag,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  astKindAsExpr,
  astKindAsStmt,
  astKindParent,
  equalsJestFnKind,
  isTest,
  mentionBits_3,
  mentionsAny,
  noteTurns,
  parseGeneralJestFnCall,
  possibleJestNodes,
} from "../jest.ts";
import { START_TABLE_27 } from "./tables.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MOCK_OR_HOISTED_ETC_BITS: [u32, u32, u32] = mentionBits_3(["mock", "hoisted", "unmock"]);
const START_TABLE_31: Lasting<u32[]> = [MOCK_OR_HOISTED_ETC_BITS[0], MOCK_OR_HOISTED_ETC_BITS[1], MOCK_OR_HOISTED_ETC_BITS[2]];

/** Requires hoisted Vitest APIs (`vi.mock`, `vi.unmock`, and `vi.hoisted`) to appear at the top level of the file. */
export class HoistedApisOnTop implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "hoisted-apis-on-top", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): HoistedApisOnTop {
    return new HoistedApisOnTop();
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_27) && mentionsAny(file, START_TABLE_31) && isTest(file, VITEST)) || null;
  }

  finish(cx: Pinned<Cx<HoistedApisOnTop>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const originals = bytess[0];
    const calls: Lasting<PossibleCall[]> = bytess[1];
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      run(node, cx);
    }
  }
}

const HOISTED_APIS_ON_TOP: Message = Message.new("", "Hoisted API cannot be used in a runtime location in this file.");
const MOVE_TO_THE_TOP: Message = Message.new("", "Moving hoisted methods to the top of the file");
const REPLACE_WITH_DO_MOCK: Message = Message.new("", "Replace `mock` with `doMock`.");

function run(possibleJestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<HoistedApisOnTop>>): void {
  const node = possibleJestNode.node;
  const vitestFn = parseGeneralJestFnCall(cx.base.file, possibleJestNode);
  if (vitestFn === null) return;
  if (!equalsJestFnKind(vitestFn.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Vitest })) return;
  if (vitestFn.members.length === 0) return;
  const member = vitestFn.members.room[0];
  const it = member.getName();
  if (!(it !== null && (isText(it, "mock") || isText(it, "hoisted") || isText(it, "unmock")))) return;
  const parent = astKindParent({ kind: AstKindTag.Expr, value: node });
  const stmt = astKindAsStmt(parent);
  const isExpressionStatement = stmt !== null && stmt.tag() === StmtTag.Expr;
  // `vi.hoisted()` can also be awaited or used as a variable's initializer.
  let statement = parent;
  if (isText(it, "hoisted")) {
    const expr = astKindAsExpr(statement);
    if (expr !== null && expr.tag() === ExprTag.Await) statement = astKindParent(statement);
    const astKind = statement;
    if (astKind.kind === AstKindTag.Other && astKind.value.kind === NodeKind.VarDecl) statement = astKindParent(statement);
  }
  const it2 = astKindAsStmt(statement);
  if (it2 !== null) {
    const tag = it2.tag();
    if (
      (tag === StmtTag.Expr || (tag === StmtTag.Var && isText(it, "hoisted") && !it2.isExported())) &&
      astKindParent(statement).kind === AstKindTag.Program
    )
      return;
  }
  noteTurns(cx.base.file, Runner.Vitest);
  const report: Pinned<Report> = cx
    .report(node, HOISTED_APIS_ON_TOP)
    .suggest(MOVE_TO_THE_TOP, (fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
      let sum: ImportEntry | null = null;
      for (const stmt of body(fixer).each(Stmt)) {
        const kind = stmt.kind();
        const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (declaration === null) continue;
        const ident = declaration.default();
        const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
        const namespace = declaration.namespace();
        const importImportNames: Lasting<ImportImportName[]> =
          namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
        const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
        for (const item of all) sum = new ImportEntry(declaration, item);
        for (const importImportName of importImportNames) sum = new ImportEntry(declaration, importImportName);
        for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
          sum = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
        }
      }
      const lastImport: u32 | null = sum !== null ? sum.declaration.stmt().span().end : null;
      const before = lastImport !== null ? "\n" : "";
      const newCode = pinned(concat(bytesNear(before), node.text(), letters(";\n")));
      return [
        isExpressionStatement ? pinned(fixerRemove(fixer, node)) : pinned(fixerReplace(fixer, node, "undefined")),
        fixerInsertAfter(fixer, Span.empty(lastImport ?? 0), newCode),
      ];
    });
  let reportLives = true;
  try {
    if (isText(it, "mock")) {
      reportLives = false;
      report.suggest(REPLACE_WITH_DO_MOCK, (fixer: File): Pinned<Fix> => pinned(fixerReplace(fixer, member.span, "doMock"))).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
