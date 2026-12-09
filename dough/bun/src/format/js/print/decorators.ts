"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { expandParent, hardLineBreak, inGroup, softLineBreakOrSpace, writeWith } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesSpan, exprAsAstNodes, memberAsAstNodes, paramAsAstNodes } from "../ast-nodes.ts";
import { formatNode } from "../format.ts";
import { sourceTextHasLineTerminatorAfter } from "../source-text.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { type Member, Modifier, type Param } from "../../../lint/ast/decl.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import type { Span } from "../../../lint/span.ts";

/** The decorators of a class, a member or a parameter, and the space or the line break after them. */
export class FormatDecorators implements Value {
  constructor(
    readonly decorators: Lasting<Expr[]>,
    /**
     * The decorated node. For a class whose decorators come before `export`, it's the `ExportNamedDeclaration` or the
     * `ExportDefaultDeclaration`.
     */
    readonly parent: AstNodes,
  ) {}

  static fromParam(param: Param): FormatDecorators {
    const iterator: Pinned<Iter<Modifier>> = param.modifiers().iter();
    const parent = paramAsAstNodes(param);
    const decorators = pinned(new Vec<Expr>(64));
    for (let next: Modifier | null = iterator.next(Modifier); next !== null; next = iterator.next(Modifier)) {
      const decorator = next.decorator();
      if (decorator === null) continue;
      decorators.push(decorator);
    }
    return new FormatDecorators(decorators.all(), parent);
  }

  static fromMember(member: Member): FormatDecorators {
    const iterator: Pinned<Iter<Modifier>> = member.modifiers().iter();
    const parent = memberAsAstNodes(member);
    const decorators = pinned(new Vec<Expr>(64));
    for (let next: Modifier | null = iterator.next(Modifier); next !== null; next = iterator.next(Modifier)) {
      const decorator = next.decorator();
      if (decorator === null) continue;
      decorators.push(decorator);
    }
    return new FormatDecorators(decorators.all(), parent);
  }

  /** `@a export class B {}`, as opposed to `export @a class B {}`. */
  areBeforeExport(): boolean {
    "use inline";
    return this.decorators.length > 0 && this.decorators[0].spannedSpan().end <= astNodesSpan(this.parent).start;
  }

  /** True if one of them is followed by a line break in the source. */
  shouldExpand(f: Pinned<IrFormatterFormatter>): boolean {
    return this.decorators.some(x => sourceTextHasLineTerminatorAfter(f.sourceText(), x.outerSpan().end));
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.decorators.length === 0) return;
    switch (this.parent.kind) {
      case AstNodesKind.PropertyDefinition:
      case AstNodesKind.MethodDefinition:
      case AstNodesKind.AccessorProperty:
        {
          const part1 = this.shouldExpand(f);
          inGroup(
            f,
            () => {
              writeWith(f, f2 => {
                if (keepsEmptyLinesBetweenDecorators(f2)) {
                  const room = pinned(f2.joinNodesWithSoftLine());
                  for (const decorator of this.decorators) {
                    const content = new FormatDecorator(decorator);
                    room.entry(content.span(), content);
                  }
                  return;
                }
                const room = pinned(f2.joinWith(softLineBreakOrSpace()));
                for (const decorator of this.decorators) {
                  const entry = new FormatDecorator(decorator);
                  room.entry(entry);
                }
              });
              write(f, softLineBreakOrSpace());
            },
            null,
            part1,
          );
        }
        return;
      case AstNodesKind.FormalParameter:
      case AstNodesKind.FormalParameterRest:
        write(f, this.shouldExpand(f) ? expandParent() : null);
        break;
      case AstNodesKind.ExportNamedDeclaration:
      case AstNodesKind.ExportDefaultDeclaration:
        if (this.areBeforeExport()) {
          // Prettier's `printDecoratorsBeforeExport`
          expandParent().fmt(f);
          break;
        }
        hardLineBreak().fmt(f);
        break;
      default:
        expandParent().fmt(f);
    }
    const room = pinned(f.joinWith(softLineBreakOrSpace()));
    for (const decorator of this.decorators) {
      const entry = new FormatDecorator(decorator);
      room.entry(entry);
    }
    softLineBreakOrSpace().fmt(f);
  }
}

/** Only for a class member's decorators. Prettier doesn't keep them. */
function keepsEmptyLinesBetweenDecorators(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `a`, `a.b.c` */
function isIdentifierOrStaticMemberOnly(callee: Expr): boolean {
  let e = callee;
  for (;;) {
    const astNodes = exprAsAstNodes(e);
    if (astNodes.kind === AstNodesKind.IdentifierReference) return true;
    if (astNodes.kind === AstNodesKind.StaticMemberExpression) {
      const object = e.object();
      if (object !== null) e = object;
      else return false;
    } else {
      return false;
    }
  }
}

/** The `@e` around `e`. */
class FormatDecorator implements Value {
  constructor(readonly value: Expr) {}

  span(): Span {
    return astNodesSpan({ kind: AstNodesKind.Decorator, value: this.value });
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const expression = this.value;
    const node: AstNodes = { kind: AstNodesKind.Decorator, value: expression };
    formatNode(node, f, f2 => {
      // `@a`, `@a.b`, `@a.b()` are printed bare. Anything else gets parentheses.
      const astNodes = exprAsAstNodes(expression);
      let needsParentheses: boolean;
      switch (astNodes.kind) {
        case AstNodesKind.IdentifierReference:
          needsParentheses = false;
          break;
        case AstNodesKind.CallExpression: {
          const call = astNodes.value;
          const callee = call.callee();
          needsParentheses = !(callee !== null && isIdentifierOrStaticMemberOnly(callee));
          break;
        }
        case AstNodesKind.StaticMemberExpression: {
          const member = astNodes.value;
          const callee = member.object();
          needsParentheses = !(callee !== null && isIdentifierOrStaticMemberOnly(callee));
          break;
        }
        default:
          needsParentheses = true;
      }
      write(f2, "@", needsParentheses ? "(" : null, expression, needsParentheses ? ")" : null);
    });
  }
}
