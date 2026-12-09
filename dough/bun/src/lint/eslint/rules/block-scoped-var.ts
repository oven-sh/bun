"use on demand";
"use among threads";
import { asUtf8 } from "../../../../rust/highway.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { nodeFromPatPat, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceAt,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { position } from "../../source.ts";
import type { Position, Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Enforce the use of variables within the scope they are defined. */
export class BlockScopedVar implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("block-scoped-var", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  /**
   * Returns the innermost block, loop, `switch` or static block around `statement`. `null` at the top level of the
   * file, since nothing is outside it.
   */
  static bindingContext(statement: Stmt, cx: Pinned<Cx<BlockScopedVar, Pinned<State>>>): Span | null {
    return cx.state.bindingContexts.find({ kind: NodeKind.Stmt, value: statement }, (given: Node, ancestor: Node): Span | null => {
      switch (ancestor.kind) {
        case NodeKind.Func: {
          const func = ancestor.value;
          if (func.kind() === FnKind.StaticBlock) return nodeSpan(func.owner());
          return ancestor.value.bodySpan();
        }
        case NodeKind.Stmt: {
          const it = ancestor.value;
          switch (it.kind().kind) {
            case StmtKindTag.Block:
            case StmtKindTag.For:
            case StmtKindTag.ForIn:
            case StmtKindTag.ForOf:
            case StmtKindTag.Switch:
              return it.span();
            default:
              return null;
          }
          break;
        }
        default:
          return null;
      }
    });
  }

  static new(given: Lasting<Json[]>): BlockScopedVar {
    return new BlockScopedVar();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<BlockScopedVar, Pinned<State>>>): void {
    // `const`, `let`
    const at = statement.span().start;
    if (at < cx.base.file.hir.text.length && (cx.base.file.hir.text[at] === 99 || cx.base.file.hir.text[at] === 108)) return;
    const declarations = statement.asVar();
    if (declarations === null) return;
    const first = declarations.first(VarDecl);
    if (!(first !== null && first.varKind() === VarKind.Var)) return;
    const context = BlockScopedVar.bindingContext(statement, cx);
    if (context === null) return;
    // oxlint checks every one of them.
    const isOxlint = cx.base.file.language.isOxlint;
    let holds = isOxlint;
    if (!holds) {
      let tag = first.pat().tag() === PatTag.Ident;
      if (tag) {
        let found: VarDecl | null = null;
        let count = 0;
        for (const declaration of declarations.each(VarDecl)) {
          if (!(count++ >= 1)) continue;
          found = declaration;
          break;
        }
        tag = found === null;
      }
      holds = tag;
    }
    const hasOneName = holds;
    const checkBinding = (pat: Pat): void => {
      const symbol = pat.symbol();
      if (symbol === null) return;
      // If the statement declares a name several times, only the first declaration is checked.
      if (!hasOneName && cx.state.declaredIn.insert(symbol, statement)?.eq(statement) === true) return;
      let definition: Position | null = null as Position | null;
      const isInside = (reference: Reference): boolean => {
        const referenceNode = reference.node();
        const identifier = referenceNode.kind === NodeKind.Pat ? estreeSpan(nodeFromPatPat(referenceNode.value)) : reference.span();
        if (context.contains(identifier)) return true;
        if (definition === null) definition = position(cx.base.file, pat.span().start);
        const definition2 = definition!;
        const gone = pinned(
          cx
            .report(identifier, OUT_OF_SCOPE)
            .calledWith(statement)
            .data("name", reference.getName())
            .data<u32>("definitionLine", definition2.line)
            .data<u32>("definitionColumn", (definition2.column + 1) >>> 0)
            .labelsWith(labels => {
              const name = reference.getName().bytes();
              // A declaration with an initializer.
              if (reference.node().kind === NodeKind.Pat) {
                labels.first("it is redeclared here");
                labels.push_2(patternOf(pat), `'${asUtf8(name)}' is first declared here`);
                return;
              }
              labels.first_2(`'${asUtf8(name)}' is used here`);
              labels.push(patternOf(pat), "It is declared in a different scope here");
            }),
        );
        gone.drop();
        return false;
      };
      // References are in source order, except within one pattern, and a pattern is never only partly inside a
      // block. So the references outside the block are at the two ends.
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let references = mappedList<u32, Reference>(all, item => new Reference(symbol.file, list[item])).all();
      if (isOxlint) {
        // In source order.
        for (const reference of references) isInside(reference);
      } else {
        let found: boolean = false;
        for (;;) {
          const left = references;
          if (left.length === 0) break;
          references = subarray(left, 1);
          if (isInside(left[0])) {
            found = true;
            break;
          }
        }
        if (found) {
          let reference: Reference | null = null;
          for (;;) {
            const left = references;
            if (left.length === 0) break;
            references = subarray(left, 0, left.length - 1);
            const it = left[left.length - 1];
            if (isInside(it)) {
              reference = it;
              break;
            }
          }
        }
      }
      if (!isOxlint || symbol.declarationCount() < 2) return;
      const file = symbol.file;
      const variable = symbol.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      for (const decl of decls) {
        const declaration = newDeclaration(file, decl);
        // oxlint counts another declaration as a use. One with an initializer is already a reference here.
        const name = declarationNameSpan(declaration);
        let holds: boolean;
        if (name === null) {
          holds = false;
        } else {
          // The parameters of a function are in the scope of its body.
          let isParameterThere = declaration.kind === DeclarationTag.Param;
          if (isParameterThere) {
            const declarationNode = lintSemanticDeclarationNode(declaration);
            isParameterThere =
              declarationNode !== null &&
              declarationNode.kind === NodeKind.Func &&
              declarationNode.value.bodySpan()?.equals(context) === true;
          }
          if (context.contains(name) || isParameterThere) {
            holds = true;
          } else {
            if (referenceAt(cx.base.file, name.start) === null) {
              const report = pinned(cx.report(name, OUT_OF_SCOPE).calledWith(statement));
              const gone = pinned(
                report.data("name", symbol.getName()).labelsWith(labels => {
                  labels.first("it is redeclared here");
                  const name = symbol.getName().bytes();
                  labels.push_2(patternOf(pat), `'${asUtf8(name)}' is first declared here`);
                }),
              );
              gone.drop();
            }
            holds = false;
          }
        }
      }
    };
    for (const declaration of declarations.each(VarDecl)) declaration.pat().forEachBinding(checkBinding);
  }
}

const OUT_OF_SCOPE: Message = Message.new(
  "outOfScope",
  "'{{name}}' declared on line {{definitionLine}} column {{definitionColumn}} is used outside of binding context.",
);

export class State implements Value {
  constructor(
    readonly bindingContexts: Inline<Pinned<AncestorMemo<Span>>>,
    /** The last multi-name statement that declares the symbol. */
    readonly declaredIn: Inline<Pinned<IdMap<SemanticSymbol, Stmt>>>,
  ) {}

  moved(): State {
    return new State(this.bindingContexts.moved(), this.declaredIn.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      AncestorMemo.default(),
      IdMap.default(() => HashMap.default2<u32, Stmt, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

/** The whole left side of the declarator that contains `pat`. */
function patternOf(pat: Pat): Span {
  const node2 = lintSemanticDeclarationNode({ kind: DeclarationTag.Var, value: pat });
  if (node2 !== null && node2.kind === NodeKind.VarDecl) return node2.value.pat().span();
  return pat.span();
}
