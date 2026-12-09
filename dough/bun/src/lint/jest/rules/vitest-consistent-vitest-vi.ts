"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  JestFnKindTag,
  JestGeneralFnKind,
  PossibleJestNode,
  Runner,
  equalsJestFnKind,
  firstIdentifierOfChain,
  isVitestImportSource,
  parseGeneralJestFnCall,
} from "../jest.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { asMemberExpression } from "../../oxlint/ast-util.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule triggers an error when an unexpected Vitest accessor is used. */
export class ConsistentVitestVi implements Value {
  constructor(
    readonly function_: string,
    readonly opposite: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "consistent-vitest-vi", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).withStmts([StmtTag.Import]);
  }

  static new(options: Lasting<Json[]>): ConsistentVitestVi {
    "use inline";
    const str2 = objectStr(optionsObject(options, 0), "fn");
    if (str2 !== null && str2 === "vitest") return new ConsistentVitestVi("vitest", "vi");
    return new ConsistentVitestVi("vi", "vitest");
  }

  start(file: File): Name | null {
    return findName(file, this.opposite);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ConsistentVitestVi, Name>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      if (isVitestImportSource(import_.spec().bytes())) this.checkImport(import_, cx);
    }
  }

  onExpr(node: Expr, cx: Pinned<Cx<ConsistentVitestVi, Name>>): void {
    const callee = node.callee();
    const memberExpression = callee !== null ? asMemberExpression(callee) : null;
    if (memberExpression !== null && firstIdentifierOfChain(memberExpression)?.eq2(cx.state) === true) {
      const vitestFn = parseGeneralJestFnCall(cx.base.file, PossibleJestNode.new(node, Runner.Vitest));
      if (
        vitestFn !== null &&
        equalsJestFnKind(vitestFn.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Vitest }) &&
        isText(vitestFn.name, this.opposite)
      ) {
        const object = memberExpression.object();
        if (object !== null) {
          const function_ = this.function_;
          const gone = pinned(
            cx
              .report(object.outerSpan(), CONSISTENT_VITEST_VI)
              .data("function", function_)
              .data("opposite", this.opposite)
              .fix(fixer => pinned(fixerReplace(fixer, object.outerSpan(), function_))),
          );
          gone.drop();
        }
      }
    }
  }

  checkImport(import_: Import, cx: Pinned<Cx<ConsistentVitestVi, Name>>): void {
    const self = this;
    const ident = import_.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = import_.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
    let found: ImportEntry | null = null;
    outer: {
      for (const item of all) {
        const importEntry = new ImportEntry(import_, item);
        if (isText(importEntry.localName().bytes(), self.opposite)) {
          found = importEntry;
          break outer;
        }
      }
      for (const importImportName of importImportNames) {
        const importEntry = new ImportEntry(import_, importImportName);
        if (isText(importEntry.localName().bytes(), self.opposite)) {
          found = importEntry;
          break outer;
        }
      }
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        const importEntry = new ImportEntry(import_, { kind: ImportImportNameKind.Name, value: next });
        if (isText(importEntry.localName().bytes(), self.opposite)) {
          found = importEntry;
          break outer;
        }
      }
    }
    const vitestImport = found;
    if (vitestImport === null) return;
    const report = pinned(cx.report(spanOf(vitestImport), CONSISTENT_VITEST_VI));
    const gone = pinned(
      report
        .data("function", self.function_)
        .data("opposite", self.opposite)
        .fix((fixer: File): Pinned<Fix> | null => {
          const ident = import_.default();
          const importImportNames: Lasting<ImportImportName[]> =
            ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
          const namespace = import_.namespace();
          const importImportNames2: Lasting<ImportImportName[]> =
            namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
          const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
          const specifiers = pinned(new Vec<ImportEntry>(256));
          for (const importImportName of importImportNames) specifiers.push(new ImportEntry(import_, importImportName));
          for (const item of importImportNames2) specifiers.push(new ImportEntry(import_, item));
          for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
            specifiers.push(new ImportEntry(import_, { kind: ImportImportNameKind.Name, value: next }));
          }
          const importText = pinned(new Buf());
          for (const specifier of specifiers.all()) {
            if (isText(specifier.localName().bytes(), self.opposite)) continue;
            importText.addText(importText.length === 0 ? "" : ", ");
            importText.add(slice(fixer, spanOf(specifier)));
          }
          if (importText.length === 0) return pinned(fixerReplace(fixer, vitestImport.localName().span(), self.function_));
          if (
            !specifiers.all().some(x => {
              return isText(x.localName().bytes(), self.function_);
            })
          ) {
            importText.addShort(0x202cn, 2);
            importText.addText(self.function_);
          }
          if (specifiers.length === 0) return null;
          const start = spanOf(specifiers.room[0]).start;
          if (specifiers.length === 0) return null;
          return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(start, spanOf(specifiers.room[specifiers.length - 1]).end), importText);
        }),
    );
    gone.drop();
  }
}

const CONSISTENT_VITEST_VI: Message = Message.new("", "The vitest function accessor used is not allowed");

function spanOf(specifier: ImportEntry): Span {
  const importName = specifier.importName;
  switch (importName.kind) {
    case ImportImportNameKind.Name:
      return importName.value.span();
    case ImportImportNameKind.Default:
      return importName.value.span();
    case ImportImportNameKind.NamespaceObject: {
      const local = importName.value;
      return specifier.declaration.namespaceSpan() ?? local.span();
    }
  }
}
