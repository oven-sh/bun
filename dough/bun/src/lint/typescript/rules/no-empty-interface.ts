"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Interface, Member } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag, ScopeKind, type SemanticSymbol, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { isDefinitionFile } from "../../utils/ts-utils/misc.ts";
import { isDeclaredAgain, isOnlyDeclaration } from "../../utils/visible.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FLAGS_AMBIENT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow the declaration of empty interfaces. */
export class NoEmptyInterface implements Value {
  constructor(readonly allowSingleExtends: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-empty-interface", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions().deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface]);
  }

  check(statement: Stmt, cx: Pinned<Cx<NoEmptyInterface, Pinned<IdMap<SemanticSymbol, boolean>>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Interface) return;
    const interface_ = kind.value;
    if (!interface_.members().isEmpty(Member)) return;
    const extends_ = interface_.extends();
    // oxlint points at the declaration.
    const reportSpan = cx.base.file.language.isOxlint ? statement.spanWithoutExport() : interface_.getName().span();
    const extended = extends_.first(TypeNode);
    if (extended === null) {
      cx.report(reportSpan, NO_EMPTY).drop();
      return;
    }
    if (extends_.getLen(TypeNode) !== 1 || this.allowSingleExtends) return;
    const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
    const scopeSymbol = scope.getName(interface_.getName().name);
    let isMergedWithClassDeclaration: boolean;
    if (scopeSymbol !== null) {
      const to = cx.state.ids.getOrInsertWithVec(scopeSymbol.index, (): boolean => {
        const file = scopeSymbol.file;
        const variable = scopeSymbol.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const found = all.some(item => {
          const it = newDeclaration(file, item);
          return it.kind === DeclarationTag.Class && it.value.owner().kind === NodeKind.Stmt;
        });
        return found;
      });
      isMergedWithClassDeclaration = aimed(to);
    } else {
      isMergedWithClassDeclaration = false;
    }
    const report = pinned(cx.report(reportSpan, NO_EMPTY_WITH_SUPER));
    let reportLives = true;
    try {
      if (isMergedWithClassDeclaration) return;
      let isInAmbientDeclaration: boolean = isDefinitionFile(cx.base.file.path) && scope.kind() === ScopeKind.TsModule;
      if (isInAmbientDeclaration) {
        const node = scope.node();
        isInAmbientDeclaration = node.kind === NodeKind.Stmt && (node.value.flags() & FLAGS_AMBIENT) !== 0;
      }
      if (isInAmbientDeclaration) {
        reportLives = false;
        report.suggest(NO_EMPTY_WITH_SUPER, (fixer: File): Pinned<Fix> => fix(fixer, interface_, extended)).drop();
        return;
      }
      reportLives = false;
      const gone = pinned(
        report.fixWhereSafe(
          (): boolean => isOnlyDeclaration(interface_),
          (fixer: File): Pinned<Fix> | null => (!isDeclaredAgain(interface_) ? fix(fixer, interface_, extended) : null),
        ),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): NoEmptyInterface {
    "use inline";
    return new NoEmptyInterface(objectBoolOr(optionsObject(options, 0), "allowSingleExtends", false));
  }

  start(given: File): Pinned<IdMap<SemanticSymbol, boolean>> | null {
    return IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32));
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoEmptyInterface, Pinned<IdMap<SemanticSymbol, boolean>>>>): void {
    this.check(statement, cx);
  }
}

const NO_EMPTY: Message = Message.new("noEmpty", "An empty interface is equivalent to `{}`.");

const NO_EMPTY_WITH_SUPER: Message = Message.new("noEmptyWithSuper", "An interface declaring no members is equivalent to its supertype.");

/** Replaces `interface I<T> extends Super {}` with `type I<T> = Super`. */
function fix(fixer: File, interface_: Interface, extended: TypeNode): Fix {
  const typeParams = interface_.typeParams().angleBracketsSpan2();
  const text = pinned(
    concat(
      letters("type "),
      slice(fixer, interface_.getName().span()),
      typeParams !== null ? slice(fixer, typeParams) : NOTHING,
      letters(" = "),
      extended.text(),
    ),
  );
  return fixerReplace<Span, Pinned<Buf>>(fixer, interface_.stmt().spanWithoutExport(), text);
}
