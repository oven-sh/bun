"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { either } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, body, settings, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  Arguments,
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleJestNode,
  Runner,
  equalsJestFnKind,
  isTest,
  mentionsDescribe,
  metaWithRiskyFix,
  parseGeneralJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsBool, jsonGet } from "../../../sema/json.ts";

/**
 * When testing a specific function, this rule aims to enforce passing a named function to `describe()` instead of an equivalent
 * hardcoded string.
 */
export class PreferDescribeFunctionTitle<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-describe-function-title", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferDescribeFunctionTitle<RUNNER> {
    return new PreferDescribeFunctionTitle<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsDescribe(file) && isTest(file, this.runner) && file.hasStmts([StmtTag.Import])) || null;
  }

  finish(cx: Pinned<Cx<PreferDescribeFunctionTitle<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    const importedNames: Gc<Ref<Pinned<HashMap<Name, boolean, typeof OfNameName>> | null>> = new Ref<Pinned<
      HashMap<Name, boolean, typeof OfNameName>
    > | null>(null);
    runOnJestNodes(ctx, (node, ctx2) => {
      run(node, importedNames, ctx2);
    });
  }
}

const PREFER_DESCRIBE_FUNCTION_TITLE: Message = Message.new(
  "",
  "Title description can not have the same content as a imported function name.",
);

/** Maps each imported name to whether it's imported as a value, not only as a type. */
function importedNames(file: File): HashMap<Name, boolean, typeof OfNameName> {
  const importedNames2 = pinned(HashMap.default2<Name, boolean, typeof OfNameName>(OfNameName));
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
    for (const entry of all) {
      const entry2 = new ImportEntry(declaration, entry);
      const x = importedNames2.findOrInsert(entry2.localName().name, false);
      importedNames2.rows.values.room[x] = either(importedNames2.rows.values.room[x], !entry2.isType());
    }
    for (const entry of importImportNames) {
      const entry2 = new ImportEntry(declaration, entry);
      const x = importedNames2.findOrInsert(entry2.localName().name, false);
      importedNames2.rows.values.room[x] = either(importedNames2.rows.values.room[x], !entry2.isType());
    }
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      const entry = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
      const x = importedNames2.findOrInsert(entry.localName().name, false);
      importedNames2.rows.values.room[x] = either(importedNames2.rows.values.room[x], !entry.isType());
    }
  }
  return importedNames2.moved();
}

function run(
  possibleJestNode: Pinned<PossibleJestNode>,
  imported: Gc<Ref<Pinned<HashMap<Name, boolean, typeof OfNameName>> | null>>,
  ctx: Ctx,
): void {
  const file = ctx.file;
  const call = possibleJestNode.node.asCall();
  const arguments_ = call !== null ? call.args() : null;
  if (!(arguments_ !== null && arguments_.getLen(Expr) >= 2)) return;
  const it = Arguments.of(arguments_, ctx.runner).title;
  if (!(it !== null && !it.isParenthesized() && !it.isChainRoot())) return;
  // The tested function's name, and its source text.
  let name: Name;
  const kind = it.kind();
  let variable: Bytes;
  if (kind.kind === ExprKindTag.Dot && isText(kind.name.bytes(), "name") && !kind.obj.isParenthesized()) {
    const identifier = kind.obj.asIdent();
    if (identifier !== null) {
      name = identifier;
      variable = identifier.bytes();
    } else {
      return;
    }
  } else if (kind.kind === ExprKindTag.String) {
    name = kind.value;
    variable = slice(file, it.span().shrink(1, 1));
  } else {
    return;
  }
  const name2 = name;
  const generalJestFnCall = parseGeneralJestFnCall(file, possibleJestNode);
  if (!(
    generalJestFnCall !== null &&
    equalsJestFnKind(generalJestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe })
  ))
    return;
  imported.value ??= importedNames(file);
  const state = fxBuildHasherBuildHasher();
  name2.hash2(state);
  const eq2 = imported.value.rows.places.find(state.finish(), i => imported.value!.rows.keys.room[i].eq2(name2));
  if (eq2 === null) return;
  const isValue = imported.value.rows.values.room[eq2];
  switch (ctx.runner) {
    case Runner.Bun:
      if (!isValue) return;
      break;
    default: {
      const json = jsonGet(settings(file), letters("vitest"));
      const json2 = json !== null ? jsonGet(json, letters("typecheck")) : null;
      const typecheck = json2 !== null ? jsonAsBool(json2) : null;
      if (it.tag() === ExprTag.String && typecheck === true) return;
      break;
    }
  }
  const report = pinned(ctx.withReport(it, PREFER_DESCRIBE_FUNCTION_TITLE));
  let reportLives = true;
  try {
    if (isValue) {
      // The import might not be a function or a class, and `describe` otherwise only accepts a string or a number.
      reportLives = false;
      ctx.riskyFixWith(report, PREFER_DESCRIBE_FUNCTION_TITLE, (fixer): Pinned<Fix> => fixerReplace(fixer, it, variable));
      // A type-only import has no value to pass to `describe`.
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
