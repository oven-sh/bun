"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { vecU8CmpOrd } from "../../../common/answers.ts";
import { ThrownUsizeAndUsize } from "../../../common/records.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter as AstIter, type List, body, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeParent, nodeSpan } from "../../ast/node.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertFirstStatement, fixerReplace } from "../../fix.ts";
import {
  JestFnKindTag,
  JestGeneralFnKind,
  OxlintOrder,
  ParsedJestFnCallKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  mayHavePossibleJestCallNode,
  parentExpression,
  parseJestFnCall,
  parsedJestFnCallKind,
  possibleJestNodes,
} from "../jest.ts";
import { SourceType } from "../../language.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { sourceType } from "../../utils/oxlint.ts";
import { mapAfter, placeOf_VecU8U8s } from "../../../model/alloc/collections/btree/map.ts";
import { BTreeSet, type Iter as SetIter } from "../../../model/alloc/collections/btree/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer importing Jest globals from `@jest/globals` rather than relying on ambient globals. */
export class PreferImportingJestGlobals implements Value {
  constructor(
    /** One flag each for `hook`, `describe`, `test`, `expect`, `jest` and `unknown`. */
    readonly types: Inline<Lasting<boolean[]>, 6>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "prefer-importing-jest-globals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): PreferImportingJestGlobals {
    const config = optionsObject(options, 0);
    const types = pinned(objectStrings(config, "types"));
    return new PreferImportingJestGlobals([
      !objectHas(config, "types") || types.all().includes("hook"),
      !objectHas(config, "types") || types.all().includes("describe"),
      !objectHas(config, "types") || types.all().includes("test"),
      !objectHas(config, "types") || types.all().includes("expect"),
      !objectHas(config, "types") || types.all().includes("jest"),
      !objectHas(config, "types") || types.all().includes("unknown"),
    ]);
  }

  start(this: Pinned<PreferImportingJestGlobals>, file: File): true | null {
    return mayHavePossibleJestCallNode(file) || null;
  }

  finish(this: Pinned<PreferImportingJestGlobals>, cx: Pinned<Cx<Pinned<PreferImportingJestGlobals>>>): void {
    this.runOnce(cx);
  }

  runOnce(this: Pinned<PreferImportingJestGlobals>, cx: Pinned<Cx<Pinned<PreferImportingJestGlobals>>>): void {
    const file = cx.base.file;
    const functionsToImport = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
    const found = pinned(new Vec<Pinned<PossibleJestNode>>());
    const it = possibleJestNodes(file, Runner.Jest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const jestNode = PossibleJestNode.of(file, Runner.Jest, originals, call);
      if (jestNode.original !== null) continue;
      const jestFnCall = parseJestFnCall(file, jestNode);
      if (jestFnCall === null) continue;
      const jestFnKind = parsedJestFnCallKind(jestFnCall);
      let fnType: usize;
      matched: {
        switch (jestFnKind.kind) {
          case JestFnKindTag.General:
            switch (jestFnKind.value) {
              case JestGeneralFnKind.Hook:
                fnType = 0;
                break matched;
              case JestGeneralFnKind.Describe:
                fnType = 1;
                break matched;
              case JestGeneralFnKind.Test:
                fnType = 2;
                break matched;
              case JestGeneralFnKind.Jest:
              case JestGeneralFnKind.Vitest:
                fnType = 4;
                break matched;
            }
            break;
          case JestFnKindTag.Expect:
          case JestFnKindTag.ExpectTypeOf:
            fnType = 3;
            break matched;
          case JestFnKindTag.Unknown:
            fnType = 5;
            break matched;
        }
        continue;
      }
      if (!(fnType < 6 && this.types[fnType] === true)) continue;
      const name: Bytes =
        jestFnCall.kind === ParsedJestFnCallKind.GeneralJest || jestFnCall.kind === ParsedJestFnCallKind.Fixture
          ? jestFnCall.value.name
          : jestFnCall.value.name;
      if (!!(placeOf_VecU8U8s(functionsToImport.all.all(), name) instanceof ThrownUsizeAndUsize))
        functionsToImport.insert(Buf.of(name), vecU8CmpOrd);
      found.push(jestNode);
    }
    // Report the first one in oxlint's order.
    const possibleJestNode = OxlintOrder.first(file, found.all());
    const expr: Expr | null = possibleJestNode !== null ? possibleJestNode.node.callee() : null;
    const span: Span | null = expr !== null ? expr.outerSpan() : null;
    if (span === null) return;
    const gone = pinned(
      cx
        .report(span, PREFER_IMPORTING_JEST_GLOBALS)
        .data<Pinned<Buf>>("globals", join(functionsToImport))
        .fix((fixer: File): Pinned<Fix> => buildFix(file, fixer, functionsToImport)),
    );
    gone.drop();
  }
}

const PREFER_IMPORTING_JEST_GLOBALS: Message = Message.new("", "Import the following Jest functions from `@jest/globals`: {{globals}}");
const IMPORT_SOURCE: string = "@jest/globals";

function join(names: Pinned<BTreeSet<Pinned<Buf>>>): Buf {
  const iterator: Pinned<SetIter<Pinned<Buf>>> = names.iter();
  const all = pinned(new Vec<Bytes>());
  for (;;) {
    const x = iterator.value.from[0];
    const iteratorX = iterator.value.to[0];
    const x2 = iterator.value.from[1];
    const x3 = iterator.value.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.value.from;
    iterator.value.from = mapAfter(iterator.value.all, iterator.value.from);
    const buf: Pinned<Buf> | null = iterator.value.all[part].room[at];
    if (buf === null) break;
    all.push(buf.bytes());
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.addShort(0x202cn, 2);
    isFirst = false;
    buf.add(item);
  }
  return buf.moved();
}

/** oxlint's `ctx.sourceType().isModule()`. */
function isModule(file: File): boolean {
  return sourceType(file) === SourceType.Module;
}

function createImportText(isModule: boolean, functions: Pinned<BTreeSet<Pinned<Buf>>>): Buf {
  let start: string;
  let end: string;
  if (isModule) {
    start = "import { ";
    end = " } from '@jest/globals';";
  } else {
    start = "const { ";
    end = " } = require('@jest/globals');";
  }
  return concat(bytesNear(start), join(functions).bytes(), bytesNear(end));
}

function buildFix(file: File, fixer: File, functionsToImport: Pinned<BTreeSet<Pinned<Buf>>>): Fix {
  const module = isModule(file);
  // Merge into the first `import .. from "@jest/globals"`.
  let first: ImportEntry | null = null;
  outer: for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<AstIter<ImportSpec>> = declaration.named().iter();
    for (const item of all) {
      const it = new ImportEntry(declaration, item);
      if (it.declaration.spec().is(IMPORT_SOURCE) && !it.isType()) {
        first = it;
        break outer;
      }
    }
    for (const importImportName of importImportNames) {
      const it = new ImportEntry(declaration, importImportName);
      if (it.declaration.spec().is(IMPORT_SOURCE) && !it.isType()) {
        first = it;
        break outer;
      }
    }
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      const it = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
      if (it.declaration.spec().is(IMPORT_SOURCE) && !it.isType()) {
        first = it;
        break outer;
      }
    }
  }
  if (first !== null) {
    const declaration = first.declaration;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<AstIter<ImportSpec>> = declaration.named().iter();
    const vec = pinned(new Vec<ImportImportName>());
    vec.add(all);
    vec.add(importImportNames);
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      vec.push({ kind: ImportImportNameKind.Name, value: next });
    }
    for (const entry of vec.all()) {
      const entry2 = new ImportEntry(declaration, entry);
      if (entry2.isType()) continue;
      const local = entry2.localName().bytes();
      const importName = entry2.importName;
      switch (importName.kind) {
        case ImportImportNameKind.Name: {
          const specifier = importName.value;
          const imported = slice(file, specifier.imported().span());
          functionsToImport.insert(isSame(imported, local) ? Buf.of(local) : concat(imported, letters(" as "), local), vecU8CmpOrd);
          break;
        }
        case ImportImportNameKind.Default:
          functionsToImport.insert(Buf.of(local), vecU8CmpOrd);
          break;
        case ImportImportNameKind.NamespaceObject:
          break;
      }
    }
    return fixerReplace<Stmt, Pinned<Buf>>(fixer, first.declaration.stmt(), createImportText(true, functionsToImport));
  }
  // Merge into the first `const { .. } = require("@jest/globals")`.
  const all = referenceList(file).unresolvedNamed(file.atoms.intern(letters("require")));
  const list = referenceList(file).all.all();
  for (const item of all) {
    const reference: Expr | null = new Reference(file, list[item]).expr();
    if (reference === null) continue;
    const callNode = parentExpression(reference);
    if (callNode === null) continue;
    const call = callNode.asCall();
    const arguments_: List<Expr> | null = call !== null ? call.args() : null;
    const list2: List<Expr> | null = arguments_ !== null && arguments_.getLen(Expr) === 1 ? arguments_ : null;
    const it: Expr | null = list2 !== null ? list2.first(Expr) : null;
    let isJestRequire: boolean;
    if (it !== null) {
      isJestRequire = !it.isParenthesized();
      if (isJestRequire) {
        const kind = it.kind();
        const holds: boolean =
          kind.kind === ExprKindTag.String
            ? kind.value.is(IMPORT_SOURCE)
            : kind.kind === ExprKindTag.Template
              ? kind.value.getExprs().isEmpty(Expr) && isText(kind.value.raw(0), IMPORT_SOURCE)
              : false;
        isJestRequire = holds;
      }
    } else {
      isJestRequire = false;
    }
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: callNode }));
    let varDecl: VarDecl | null = null;
    for (let it: Node | null = iterator.next(); it !== null; it = iterator.next()) {
      const varDecl2: VarDecl | null = it.kind === NodeKind.VarDecl ? it.value : null;
      if (varDecl2 !== null) {
        varDecl = varDecl2;
        break;
      }
    }
    if (!(varDecl !== null && isJestRequire)) continue;
    const kind = varDecl.pat().kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const it of properties.each(PatProp)) {
        if (!(!it.isRest() && it.default() === null)) continue;
        const key = it.key();
        const keyName: Name | null = key !== null && !key.isComputed() ? key.getName() : null;
        if (keyName !== null) {
          const valueName = it.value().asIdent();
          if (valueName !== null) {
            const aliasSep = module ? " as " : ": ";
            functionsToImport.insert(
              keyName.eq2(valueName) ? Buf.of(keyName.bytes()) : concat(keyName.bytes(), bytesNear(aliasSep), valueName.bytes()),
              vecU8CmpOrd,
            );
          }
        }
      }
    }
    const parent = nodeParent({ kind: NodeKind.VarDecl, value: varDecl });
    const declaration: Span = parent.kind === NodeKind.Stmt ? parent.value.spanWithoutExport() : nodeSpan(parent);
    return fixerReplace<Span, Pinned<Buf>>(fixer, declaration, createImportText(module, functionsToImport));
  }
  // oxlint only skips the `#!` line and the directives, so it inserts the import above `// @ts-nocheck`.
  return fixerInsertFirstStatement(fixer, createImportText(module, functionsToImport).bytes());
}
