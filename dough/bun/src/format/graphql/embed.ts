"use on demand";
"use among threads";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny, split } from "../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { rootNameOfTag, tagAloneDecidesTemplateLayout } from "../css/embed.ts";
import { type Attached, attach } from "./comments.ts";
import { Tree, parse as parserParse } from "./parser.ts";
import { Builder } from "./printer.ts";
import { LineMode, TagKind } from "../ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import { type AstNodes, AstNodesKind, exprAsAstNodes, exprAstParent } from "../js/ast-nodes.ts";
import { writeEmbeddedTemplateExpression } from "../js/print/template.ts";
import { EmbeddedLanguageFormatting, flavorIsOxfmt } from "../options.ts";
import { ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { type Expr, type ExprKind, ExprKindTag, type Template, getValueOfExprKind } from "../../lint/ast/expr.ts";

const IS_EMBED_GRAPHQL_TABLE: Lasting<Bytes[]> = [letters("gql"), letters("graphql")];

function isIdentifier(e: Expr, names: Lasting<Bytes[]>): boolean {
  if (e.kind().kind !== ExprKindTag.Ident) return false;
  const text = e.text();
  return names.some(other => isSame(other, text));
}

/**
 * Returns the nodes whose leading comments can specify the language of the template `e`: the template itself, and an
 * expression statement or an `as const` directly around it.
 */
function nodesWithLanguageComment(e: Expr, parent: AstNodes): [AstNodes | null, AstNodes | null] {
  let includesParent: boolean;
  if (parent.kind === AstNodesKind.ExpressionStatement) {
    includesParent = true;
  } else if (parent.kind === AstNodesKind.TSAsExpression) {
    const cast = parent.value;
    if (cast.kind().kind === ExprKindTag.AsConst) includesParent = true;
    else includesParent = false;
  } else {
    includesParent = false;
  }
  return [exprAsAstNodes(e), includesParent ? parent : null];
}

/**
 * True if a comment could specify the language of the template `e`. A cheap check before trying each embedded
 * language.
 */
export function mayHaveLanguageComment(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const parts = nodesWithLanguageComment(e, exprAstParent(e));
  let found: boolean = false;
  for (const item of [parts[0], parts[1]] as const) {
    if (item === null) continue;
    if (!f.comments().ofNode(item).leading.isEmpty()) {
      found = true;
      break;
    }
  }
  return found;
}

/** Prettier's `hasLanguageComment`: `/* GraphQL * / `..``. `language` is the text between the `/*` and the `* /`. */
export function hasLanguageComment(e: Expr, parent: AstNodes, language: Bytes, f: Pinned<IrFormatterFormatter>): boolean {
  const parts = nodesWithLanguageComment(e, parent);
  const all: Lasting<(AstNodes | null)[]> = [parts[0], parts[1]];
  let found: boolean = false;
  for (const item of all) {
    if (item === null) continue;
    const iterator = pinned(f.comments().ofNode(item).leading.iter());
    let holds: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.isBlock() && isSame(comment.content(), language)) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** Prettier's `isEmbedGraphQL`. `e` is a template. */
export function isEmbedGraphql(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const parent = exprAstParent(e);
  let isMarked: boolean;
  if (parent.kind === AstNodesKind.TaggedTemplateExpression) {
    const tagged = parent.value;
    const kind = tagged.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate && flavorIsOxfmt(f.options().flavor)) {
      const call = kind.value;
      const rootName = rootNameOfTag(call.callee());
      if (rootName !== null && (isText(rootName, "gql") || isText(rootName, "graphql"))) isMarked = true;
      else isMarked = false;
    } else if (kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      const callKind = call.callee().kind();
      if (callKind.kind === ExprKindTag.Dot) {
        const { obj, name } = callKind;
        const astNodes = exprAsAstNodes(call.callee());
        isMarked =
          astNodes.kind === AstNodesKind.StaticMemberExpression &&
          isIdentifier(obj, [letters("graphql")]) &&
          isText(name.bytes(), "experimental");
      } else {
        isMarked = isIdentifier(call.callee(), IS_EMBED_GRAPHQL_TABLE);
      }
    } else {
      isMarked = false;
    }
  } else if (parent.kind === AstNodesKind.CallExpression) {
    const call = parent.value;
    const callee = call.callee();
    isMarked = callee !== null && isIdentifier(callee, [letters("graphql")]);
  } else {
    isMarked = false;
  }
  return isMarked || hasLanguageComment(e, parent, letters(" GraphQL "), f);
}

/** The text between two substitutions. */
class Part implements Value {
  constructor(
    readonly text: Bytes,
    readonly content: Content,
    readonly startsWithBlankLine: boolean,
    readonly endsWithBlankLine: boolean,
  ) {}
}

const enum ContentKind {
  Nothing,
  Comments,
  Document,
}
type Content =
  | { readonly kind: ContentKind.Nothing }
  | { readonly kind: ContentKind.Comments }
  | { readonly kind: ContentKind.Document; readonly first: Pinned<Tree>; readonly second: Pinned<Vec<Attached>> };

/** Returns `null` if Prettier leaves the template as it is. */
function parsePart(template: Template, index: usize): Part | null {
  const raw = template.raw(index);
  const rawEqualsCooked = indexOfAny(raw, letters("\\\r")) === null;
  let text: Bytes;
  if (rawEqualsCooked) {
    text = raw;
  } else {
    const cooked = template.cooked(index);
    if (cooked === null) return null;
    text = cooked.bytes();
  }
  // An escape can produce a lone surrogate, which isn't a valid GraphQL character.
  if (!rawEqualsCooked && !isUtf8(text)) return null;
  const isLast = index + 1 === template.quasiCount();
  const iterator = split(text, letters("\n"));
  const all = pinned(new Vec<Bytes>(256));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
  const bytess = all.all();
  // A substitution in a comment.
  if (!isLast && 0 < bytess.length && containsChar(bytess[bytess.length - 1 - 0], ch("#"))) return null;
  const count = bytess.length;
  const hasOnlyComments = bytess.every(x => {
    const rest = trimJsWhitespace(x);
    return rest.length === 0 || (rest.length >= 1 && rest[0] === ch("#"));
  });
  let content: Content;
  if (!hasOnlyComments) {
    const tree = pinned(Tree.default());
    const attached = pinned(new Vec<Attached>());
    const result = parserParse(text, tree) instanceof ThrownSyntaxErrorSyntaxError ? null : true;
    if (result === null) return null;
    attach(text, tree, attached);
    content = { kind: ContentKind.Document, first: tree, second: attached };
  } else if (isAllJsWhitespace(text)) {
    content = { kind: ContentKind.Nothing };
  } else {
    content = { kind: ContentKind.Comments };
  }
  const startsWithBlankLine =
    count > 2 && holdsFor(Math.min(bytess.length, 2), count => allFrom(0, count, i => isAllJsWhitespace(bytess[i])));
  const endsWithBlankLine =
    count > 2 && holdsFor(Math.min(bytess.length, 2), count => allFrom(0, count, i => isAllJsWhitespace(bytess[bytess.length - 1 - i])));
  return new Part(text, content, startsWithBlankLine, endsWithBlankLine);
}

function isCandidate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  if (!(f.options().embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto && isEmbedGraphql(e, f))) return false;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
  const from = ref.value[0];
  const end = ref.value[1];
  return allFrom(from, end, i => template.cooked(i) !== null);
}

function isBlankTemplate(template: Template): boolean {
  "use inline";
  return template.quasiCount() === 1 && isAllJsWhitespace(template.raw(0));
}

function parse(template: Template): Pinned<Vec<Part>> | null {
  const end = template.quasiCount();
  const all = pinned(new Vec<Part>(80));
  let found: boolean = true;
  for (let i = 0; i < end; i++) {
    const part = parsePart(template, i);
    if (part !== null) all.push(part);
    if (part === null) {
      found = false;
      break;
    }
  }
  return found ? all : null;
}

/**
 * True if `e` is a template, tagged or not, that's formatted as GraphQL and isn't just ` `` `. In Prettier, its
 * document then has the label `embed`.
 */
export function hasEmbedLabel(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = e.kind();
  const quasi = kind.kind === ExprKindTag.TaggedTemplate ? kind.value.template() : e;
  const expr: [Expr, ExprKind] | null = quasi !== null ? [quasi, quasi.kind()] : null;
  if (!(expr !== null && expr[1].kind === ExprKindTag.Template)) return false;
  const quasi2 = expr[0];
  const template = getValueOfExprKind(expr[1]);
  return isCandidate(quasi2, template, f) && (tagAloneDecidesTemplateLayout(f) || (!isBlankTemplate(template) && parse(template) !== null));
}

/** The line breaks between the parts that Prettier's `printEmbedGraphQL` joins. */
class Separator implements Value {
  constructor(
    public isNeeded: boolean,
    public hasBlankLine: boolean,
  ) {}

  become(this: Pinned<Separator>, other: Separator): void {
    this.isNeeded = other.isNeeded;
    this.hasBlankLine = other.hasBlankLine;
  }

  static default(): Separator {
    return new Separator(false, false);
  }

  write(this: Pinned<Separator>, f: Pinned<IrFormatterFormatter>): void {
    if (this.isNeeded) {
      const mode = this.hasBlankLine ? LineMode.Empty : LineMode.Hard;
      f.writeElement({ kind: FormatElementKind.Line, value: mode });
    }
    this.become(new Separator(true, false));
  }
}

/** Writes the template `e` as GraphQL if Prettier treats it as GraphQL. Returns true if it did. */
export function writeTemplate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  if (!isCandidate(e, template, f)) return false;
  if (isBlankTemplate(template)) {
    f.writeToken("``");
    return true;
  }
  const parts = parse(template);
  if (parts === null) return false;
  f.writeToken("`");
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
  f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
  const separator = pinned(Separator.default());
  const empty = pinned(Tree.default());
  const all: Lasting<Part[]> = parts.all();
  for (let index = 0; index < all.length; index++) {
    const part = all[index];
    const isFirst = index === 0;
    const isLast = index + 1 === parts.length;
    const content = part.content;
    let tree: Pinned<Tree>;
    let attached: Lasting<Attached[]>;
    if (content.kind === ContentKind.Document) {
      const { first: tree2, second: attached2 } = content;
      tree = tree2;
      attached = attached2.all();
    } else {
      tree = empty;
      attached = [];
    }
    if (part.content.kind === ContentKind.Nothing) {
      separator.hasBlankLine ||= !isFirst && !isLast && part.startsWithBlankLine;
    } else {
      separator.hasBlankLine ||= !isFirst && part.startsWithBlankLine;
      separator.write(f);
      const builder = pinned(new Builder(part.text, tree, attached, f, /* isInTemplate */ true));
      if ((part.content as Content).kind === ContentKind.Document) {
        builder.printDefinitions();
      } else {
        builder.printCommentLines();
      }
      separator.hasBlankLine ||= !isLast && part.endsWithBlankLine;
    }
    if (!isLast) {
      separator.write(f);
      writeEmbeddedTemplateExpression(template, index, f);
    }
  }
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
  f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
  f.writeToken("`");
  return true;
}
