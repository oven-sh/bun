"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { ATOM_NONE } from "../../atom.ts";
import { atoms, checkerHir, isStackLow } from "../index.ts";
import { tags as checkJsdocTags } from "../jsdoc.ts";
import { servicesList, servicesList2, servicesValid } from "../services.ts";
import { servicesSymbolOfType } from "./symbol-at-location.ts";
import type { Services } from "./symbols.ts";
import { servicesTypeAtLocation } from "./type-at-location.ts";
import { NodeRef, type SymbolRef } from "./vocabulary.ts";
import { getLeadingCommentRanges, getTrailingCommentRanges, isIdentifierPart, skipTriviaBack, unescapedIdentifier } from "../spans.ts";
import { type Comment, ExprKindTag, FLAGS_STATIC, StmtKindTag, type VarDeclId, varDeclIdFrom } from "../../hir.ts";
import { Kind, NODE_FILE, NODE_NONE, type Node, NodeDataKind, nodeIsNone, nodeIsSome, varDeclIdToNode } from "../../node.ts";
import type { FileId } from "../../program.ts";
import type { SigId } from "../../types.ts";

/** The kinds of tags found. */
type TagSet = u8;

/** A summary of the tags in one or more JSDoc comments. */
class Tags implements Value {
  constructor(
    readonly set: TagSet,
    /** The text of the first `@deprecated`. */
    readonly deprecated: Pinned<Buf> | null,
  ) {}

  withSet(value: TagSet): Tags {
    "use inline";
    return new Tags(value, this.deprecated);
  }

  withDeprecated(value: Pinned<Buf> | null): Tags {
    "use inline";
    return new Tags(this.set, value);
  }

  static default(): Tags {
    return new Tags(internalBitFlagsDefault(), null);
  }

  add(other: Tags): Tags {
    "use inline";
    let self: Tags = this;
    self = self.withSet(self.set | other.set);
    if (self.deprecated === null) {
      self = self.withDeprecated(other.deprecated);
      return self;
    }
    return self;
  }
}

/** `HasJSDoc`: the kinds of nodes that the parser attaches JSDoc comments to. */
function canHaveJsDoc(kind: Kind): boolean {
  switch (kind) {
    case Kind.GetAccessor:
    case Kind.SetAccessor:
    case Kind.ArrowFunction:
    case Kind.BinaryExpression:
    case Kind.Block:
    case Kind.BreakStatement:
    case Kind.CallSignature:
    case Kind.CaseClause:
    case Kind.ClassDeclaration:
    case Kind.ClassExpression:
    case Kind.ClassStaticBlockDeclaration:
    case Kind.Constructor:
    case Kind.ConstructorType:
    case Kind.ConstructSignature:
    case Kind.ContinueStatement:
    case Kind.DebuggerStatement:
    case Kind.DoStatement:
    case Kind.ElementAccessExpression:
    case Kind.EmptyStatement:
    case Kind.EnumDeclaration:
    case Kind.EnumMember:
    case Kind.ExportAssignment:
    case Kind.ExportDeclaration:
    case Kind.ExportSpecifier:
    case Kind.ExpressionStatement:
    case Kind.ForInStatement:
    case Kind.ForOfStatement:
    case Kind.ForStatement:
    case Kind.FunctionDeclaration:
    case Kind.FunctionExpression:
    case Kind.FunctionType:
    case Kind.Identifier:
    case Kind.IfStatement:
    case Kind.ImportDeclaration:
    case Kind.ImportEqualsDeclaration:
    case Kind.IndexSignature:
    case Kind.InterfaceDeclaration:
    case Kind.LabeledStatement:
    case Kind.MethodDeclaration:
    case Kind.MethodSignature:
    case Kind.ModuleDeclaration:
    case Kind.NamedTupleMember:
    case Kind.NamespaceExportDeclaration:
    case Kind.ObjectLiteralExpression:
    case Kind.Parameter:
    case Kind.ParenthesizedExpression:
    case Kind.PropertyAccessExpression:
    case Kind.PropertyAssignment:
    case Kind.PropertyDeclaration:
    case Kind.PropertySignature:
    case Kind.ReturnStatement:
    case Kind.SemicolonClassElement:
    case Kind.ShorthandPropertyAssignment:
    case Kind.SpreadAssignment:
    case Kind.SwitchStatement:
    case Kind.ThrowStatement:
    case Kind.TryStatement:
    case Kind.TypeAliasDeclaration:
    case Kind.TypeParameter:
    case Kind.VariableDeclaration:
    case Kind.VariableStatement:
    case Kind.WhileStatement:
    case Kind.WithStatement:
      return true;
    default:
      return false;
  }
}

function internalBitFlagsDefault(): u8 {
  return 0;
}

/** The length of the `{@link ..}` at the start of `text`, or 0. */
function linkLen(text: Bytes): usize {
  const rest = stripPrefix(text, "{@link");
  if (rest === null) return 0;
  const rest2 = stripPrefix(rest, "code") ?? stripPrefix(rest, "plain") ?? rest;
  if (rest2.length > 0 && isIdentifierPart(rest2[0])) return 0;
  const index = indexOfCharUsize(text, ch("}"));
  return index !== null ? index + 1 : 0;
}

/**
 * `parseTagComments`. `text` runs from the end of a tag's name to the next tag. Returns it with
 * each line's margin removed.
 */
function tagComment(text: Bytes): Buf {
  const comment = pinned(new Buf());
  const iterator = split(text, letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    let line2 = trimAsciiStart(line);
    if (i > 0) {
      line2 = trimAsciiStart(stripPrefix(line2, "*") ?? line2);
      // `removeLeadingNewlines`
      if (comment.length !== 0) comment.push(10);
    }
    comment.add(stripSuffix(line2, "\r") ?? line2);
  }
  // `removeLeadingNewlines` on the text after the last link.
  let at: usize = 0;
  let afterLastLink: usize | null = null;
  for (;;) {
    const found = indexOfCharUsize(cut(comment.room, at, comment.length), ch("{"));
    if (found === null) break;
    at += found;
    const link = linkLen(cut(comment.room, at, comment.length));
    at += Math.max(link, 1);
    if (link > 0) afterLastLink = at;
  }
  if (afterLastLink !== null) {
    let count = 0;
    for (let i = afterLastLink; i < comment.length; i++) {
      if (comment.room[i] !== 10) break;
      count++;
    }
    const end = afterLastLink + count;
    comment.cut(afterLastLink, end);
  }
  comment.truncate(trimAsciiEnd(comment.bytes()).length);
  return comment.moved();
}

/**
 * `scanJSDocCommentForTags`, `hasJSDocTag`: the tag is only looked for in a comment whose text has `@deprecated`
 * followed by whitespace, `}`, `*` or the end of the comment. `@deprecated. Use x` doesn't count.
 */
function mayHaveDeprecatedTag(comment: Bytes): boolean {
  let rest = comment;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("@"));
    if (at === null) break;
    rest = cut(rest, at + 1);
    const after = stripPrefix(rest, "deprecated");
    if (
      after !== null &&
      (after.length === 0 ||
        (after.length > 0 &&
          (after[0] === 32 || after[0] === 9 || after[0] === 10 || after[0] === 13 || after[0] === 125 || after[0] === 42)))
    )
      return true;
  }
  return false;
}

/** `jsDoc.tags` of the comment at `start..end` in `text`. Tags nested in another tag aren't included. */
function parseTags(text: Bytes, start: usize, end: usize, isStackLow: () => boolean): Tags {
  let tags = Tags.default();
  const rows = pinned(checkJsdocTags(text, start, end, isStackLow));
  for (const row of rows.all()) {
    if (row.depth !== 0) continue;
    const { at, nameEnd, end: end2 } = row;
    tags = tags.withSet(tags.set | TAG_SET_ANY);
    const from = at + 1;
    const x = cowDeref_U8s(unescapedIdentifier(from <= nameEnd && nameEnd <= text.length ? cut(text, from, nameEnd) : NOTHING));
    if (
      isText(x, "deprecated") &&
      tags.deprecated === null &&
      mayHaveDeprecatedTag(start <= end && end <= text.length ? cut(text, start, end) : NOTHING)
    ) {
      const next = pinned(tagComment(nameEnd <= end2 && end2 <= text.length ? cut(text, nameEnd, end2) : NOTHING));
      tags = tags.withDeprecated(next);
    } else if (isText(x, "inheritDoc") || isText(x, "inheritdoc")) {
      tags = tags.withSet(tags.set | TAG_SET_INHERIT_DOC);
    } else if (isText(x, "typedef") || isText(x, "callback")) {
      tags = tags.withSet(tags.set | TAG_SET_TYPEDEF);
    } else if (isText(x, "param") || isText(x, "arg") || isText(x, "argument") || isText(x, "return") || isText(x, "returns")) {
      tags = tags.withSet(tags.set | TAG_SET_PARAMETER_OR_RETURN);
    }
  }
  return tags;
}

/**
 * Calls `then` with `file`'s text. A default library file's text isn't kept, so it's read with
 * `readLibrary`.
 */
function servicesWithText(self: Pinned<Services>, file: FileId, then: (a: Bytes) => Tags): Tags | null {
  const module = self.c.files.module(file);
  const text = checkerHir(self.c, file).text;
  if (cowDeref_U8s(text).length !== 0) return then(cowDeref_U8s(text));
  let then2: ((a: Bytes) => Tags) | null = then;
  let result: Tags | null = null as Tags | null;
  const library: ((a: Bytes, b: (a: Bytes) => void) => void) | null = self.readLibrary;
  if (library === null) return null;
  library(module.path.pretty, text => {
    const then = then2;
    then2 = null as ((a: Bytes) => Tags) | null;
    if (then !== null) {
      result = then(text);
      return;
    }
  });
  return result;
}

/** `last(node.jsDoc)` */
function servicesTagsAttachedTo(self: Pinned<Services>, file: FileId, node: Node, text: Bytes): Tags | null {
  const hir = checkerHir(self.c, file);
  const kind = hir.withKind(node);
  if (!canHaveJsDoc(kind)) return null;
  // `node.pos`
  let pos: usize = skipTriviaBack(text, hir.start(node));
  // `skipTriviaBack` treats the last `/*` as a comment's start, but that `/*` can be inside the comment's text.
  const comments = hir.comments;
  for (;;) {
    const x = partitionPoint(comments, 0, comments.length, comment => comment.pos < pos);
    if (x < 1) break;
    const at = x - 1;
    const comment: Comment | null = at < comments.length ? comments[at] : null;
    if (comment === null) break;
    if (pos >= comment.end) break;
    pos = skipTriviaBack(text, comment.pos);
  }
  // `getJSDocCommentRanges`
  let ranges: Pinned<Vec<[usize, usize]>>;
  switch (kind) {
    case Kind.Parameter:
    case Kind.TypeParameter:
    case Kind.FunctionExpression:
    case Kind.ArrowFunction:
    case Kind.ParenthesizedExpression:
    case Kind.VariableDeclaration:
    case Kind.ExportSpecifier:
      ranges = getTrailingCommentRanges(text, pos);
      break;
    default:
      ranges = new Vec<[usize, usize]>();
  }
  const list = pinned(getLeadingCommentRanges(text, pos));
  ranges.add(list.all());
  const all = ranges.all();
  let found: [usize, usize] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const range = all[i];
    const [from, to] = range;
    const comment = from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
    if (startsWithText(comment, "/**") && !(3 < comment.length && comment[3] === ch("/"))) {
      found = range;
      break;
    }
  }
  if (found === null) return null;
  const [start, end] = found;
  return parseTags(text, start, end, () => isStackLow(self.c));
}

/** `getNextJSDocCommentLocation` */
function servicesNextJsDocCommentLocation(self: Pinned<Services>, file: FileId, node: Node): Node {
  const hir = checkerHir(self.c, file);
  const parent = hir.parent(node);
  if (nodeIsNone(parent) || parent === NODE_FILE) return NODE_NONE;
  const withKind = hir.withKind(parent);
  let isAtParent: boolean;
  switch (withKind) {
    case Kind.PropertyAssignment:
    case Kind.ExportAssignment:
    case Kind.PropertyDeclaration:
    case Kind.ReturnStatement:
      isAtParent = true;
      break;
    case Kind.ExpressionStatement:
      isAtParent = hir.withKind(node) === Kind.PropertyAccessExpression;
      break;
    case Kind.ModuleDeclaration:
      isAtParent = hir.withKind(node) === Kind.ModuleDeclaration;
      break;
    default:
      isAtParent = false;
  }
  let holds = isAtParent;
  if (!holds) {
    const data = hir.data(node);
    done2: {
      if (data.kind === NodeDataKind.Expr) {
        const e = data.value;
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
          holds = true;
          break done2;
        }
      }
      holds = false;
    }
  }
  if (holds) return parent;
  const grandparent = hir.parent(parent);
  if (nodeIsNone(grandparent) || grandparent === NODE_FILE) return NODE_NONE;
  const data = hir.data(grandparent);
  let node2: Node;
  if (data.kind === NodeDataKind.Stmt) {
    const s = data.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      node2 = fromStart < end ? hir.node<VarDeclId>(varDeclIdFrom(fromStart), varDeclIdToNode) : NODE_NONE;
    } else {
      node2 = NODE_NONE;
    }
  } else {
    node2 = NODE_NONE;
  }
  let holds2 = node2 === node;
  if (!holds2) {
    const data = hir.data(parent);
    done2: {
      if (data.kind === NodeDataKind.Expr) {
        const e = data.value;
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
          holds2 = true;
          break done2;
        }
      }
      holds2 = false;
    }
  }
  if (holds2) return grandparent;
  const greatGrandparent = hir.parent(grandparent);
  if (nodeIsNone(greatGrandparent) || greatGrandparent === NODE_FILE) return NODE_NONE;
  const data2 = hir.data(greatGrandparent);
  let semaNodeNode: Node;
  if (data2.kind === NodeDataKind.Stmt) {
    const s = data2.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      semaNodeNode = fromStart < end ? hir.node<VarDeclId>(varDeclIdFrom(fromStart), varDeclIdToNode) : NODE_NONE;
    } else {
      semaNodeNode = NODE_NONE;
    }
  } else {
    semaNodeNode = NODE_NONE;
  }
  if (nodeIsSome(semaNodeNode)) return greatGrandparent;
  const withKind2 = hir.withKind(greatGrandparent);
  let node3: Node;
  if (withKind2 === Kind.VariableStatement) {
    // `getSingleInitializerOfVariableStatementOrPropertyDeclaration`
    const data = hir.data(greatGrandparent);
    let variable: Node;
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      // `getSingleVariableOfVariableStatement`
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        variable = fromStart < end ? hir.node<VarDeclId>(varDeclIdFrom(fromStart), varDeclIdToNode) : NODE_NONE;
      } else {
        variable = NODE_NONE;
      }
    } else {
      variable = NODE_NONE;
    }
    if (variable === NODE_NONE) node3 = NODE_NONE;
    else node3 = hir.initializer(variable);
  } else if (withKind2 === Kind.PropertyDeclaration || withKind2 === Kind.PropertyAssignment) {
    node3 = hir.initializer(greatGrandparent);
  } else {
    node3 = NODE_NONE;
  }
  if (node3 === node) return greatGrandparent;
  return NODE_NONE;
}

/** `getJSDocTags(node)` */
function servicesJsDocTags(self: Pinned<Services>, host: NodeRef): Tags {
  const fileIn = servicesValid(self, host);
  if (fileIn === null) return Tags.default();
  const [hir, at] = fileIn;
  const collected = servicesWithText(self, host.file, text => {
    let tags: Tags = Tags.default();
    const withKind = hir.withKind(at);
    let isVariableLike: boolean;
    switch (withKind) {
      case Kind.BindingElement:
      case Kind.EnumMember:
      case Kind.Parameter:
      case Kind.PropertyAssignment:
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.ShorthandPropertyAssignment:
      case Kind.VariableDeclaration:
        isVariableLike = true;
        break;
      default:
        isVariableLike = false;
    }
    // A variable, parameter or property also gets its initializer's tags.
    if (isVariableLike) {
      const initializer = hir.initializer(at);
      if (nodeIsSome(initializer)) {
        const found = servicesTagsAttachedTo(self, host.file, initializer, text);
        if (found !== null) {
          const ref = new Ref<Tags>(tags);
          ref.value = ref.value.add(found);
          tags = ref.value;
        }
      }
    }
    let node: Node = at;
    let depth: i32 = 0;
    while (nodeIsSome(node) && node !== NODE_FILE && depth < 64) {
      const found = servicesTagsAttachedTo(self, host.file, node, text);
      if (found !== null) {
        const ref = new Ref<Tags>(tags);
        ref.value = ref.value.add(found);
        tags = ref.value;
      }
      const withKind = hir.withKind(node);
      if (withKind === Kind.Parameter || withKind === Kind.TypeParameter) break;
      node = servicesNextJsDocCommentLocation(self, host.file, node);
      depth = (depth + 1) | 0;
    }
    return tags;
  });
  return collected ?? Tags.default();
}

/** `getJsDocTagsOfDeclarations(declarations, checker)` */
function servicesJsDocTagsOfDeclarations(self: Pinned<Services>, declarations: Lasting<NodeRef[]>, name: Bytes, depth: u32): Tags {
  // `getJsDocTagsFromDeclarations`
  let tags = Tags.default();
  for (let index = 0; index < declarations.length; index++) {
    const declaration = declarations[index];
    if (subarray(declarations, 0, index).some(other => other.equals(declaration))) continue;
    const found = servicesJsDocTags(self, declaration);
    // "skip comments containing @typedefs since they're not associated with particular declarations"
    if ((found.set & TAG_SET_TYPEDEF) !== TAG_SET_TYPEDEF || (found.set & TAG_SET_PARAMETER_OR_RETURN) !== 0) {
      const ref = new Ref<Tags>(tags);
      ref.value = ref.value.add(found);
      tags = ref.value;
    }
  }
  if ((tags.set & (TAG_SET_ANY | TAG_SET_INHERIT_DOC)) === TAG_SET_ANY || depth > 16) return tags;
  // Inherited tags come first.
  for (const declaration of declarations) {
    const inherited = servicesJsDocTagsOfBaseOfDeclaration(self, declaration, name, depth);
    if (inherited !== null) {
      let inherited2 = inherited;
      const ref = new Ref<Tags>(inherited2);
      ref.value = ref.value.add(tags);
      inherited2 = ref.value;
      tags = inherited2;
    }
  }
  return tags;
}

/** `getAllSuperTypeNodes`. Cached, because every member and type parameter of the class or interface requests it. */
function servicesAllSuperTypeNodes(self: Pinned<Services>, file: FileId, node: Node): Lasting<Node[]> {
  const container = new NodeRef(file, node);
  const known = self.superTypeNodes.lookUp(container);
  if (known !== undefined) {
    return known;
  }
  const hir = checkerHir(self.c, file);
  const superTypeNodes = pinned(new Vec<u32>(64));
  // Members come after the heritage clauses, so stop at the first one.
  hir.forEachChild(node, clause => {
    if (hir.withKind(clause) === Kind.HeritageClause) {
      hir.forEachChild(clause, it => {
        superTypeNodes.push(it);
        return false;
      });
    }
    if (hir.data(clause).kind === NodeDataKind.Member) return true;
    return false;
  });
  const superTypeNodes2 = servicesList(self, superTypeNodes.all());
  self.superTypeNodes.insertLasting(container, superTypeNodes2);
  return superTypeNodes2;
}

/** `findBaseOfDeclaration` */
function servicesJsDocTagsOfBaseOfDeclaration(self: Pinned<Services>, declaration: NodeRef, name: Bytes, depth: u32): Tags | null {
  const fileIn = servicesValid(self, declaration);
  if (fileIn === null) return null;
  const [hir, at] = fileIn;
  const file = declaration.file;
  const parent = hir.parent(at);
  const container = hir.withKind(parent) === Kind.Constructor ? hir.parent(parent) : parent;
  const withKind = hir.withKind(container);
  if (!(withKind === Kind.ClassDeclaration || withKind === Kind.ClassExpression || withKind === Kind.InterfaceDeclaration)) return null;
  const isStatic = (hir.flags(at) & FLAGS_STATIC) !== 0;
  for (const node of servicesAllSuperTypeNodes(self, file, container)) {
    const baseType = servicesTypeAtLocation(self, new NodeRef(file, node));
    const symbol2 = servicesSymbolOfType(self, baseType);
    const ty = symbol2 !== null && isStatic ? self.typeOfSymbol(symbol2) : baseType;
    const symbol = self.propertyOfType(ty, name);
    if (symbol === null) continue;
    const declarations = self.declarations(symbol);
    if (declarations.length === 1) return servicesJsDocTagsOfDeclarations(self, declarations, name, (depth + 1) >>> 0);
  }
  return null;
}

/** The text of the `@deprecated` tag in `getJSDocTags(node)`. */
export function servicesDeprecationOfNode(self: Pinned<Services>, node: NodeRef): Bytes | null {
  const reason = servicesJsDocTags(self, node).deprecated;
  if (reason === null) return null;
  return servicesList2(self, reason.bytes());
}

/**
 * The text of the `deprecated` tag in `symbol.getJsDocTags(checker)`. It comes from the first
 * declaration that has the tag or inherits it.
 */
export function servicesDeprecationOfSymbol(self: Pinned<Services>, symbol: SymbolRef): Bytes | null {
  const declarations = self.declarations(symbol);
  const name = self.symbolInfo(symbol).name;
  const reason = servicesJsDocTagsOfDeclarations(self, declarations, name, 0).deprecated;
  if (reason === null) return null;
  return servicesList2(self, reason.bytes());
}

/** The same for `signature.getJsDocTags()`. */
export function servicesDeprecationOfSignature(self: Pinned<Services>, signature: SigId): Bytes | null {
  const declaration = self.signatureInfo(signature).declaration;
  if (declaration === null) return null;
  const fileIn = servicesValid(self, declaration);
  const name2 = fileIn !== null ? fileIn[0].withText(fileIn[0].withName(fileIn[1])) : ATOM_NONE;
  const name = atoms(self.c).bytes(name2);
  const reason = servicesJsDocTagsOfDeclarations(self, [declaration], name, 0).deprecated;
  if (reason === null) return null;
  return servicesList2(self, reason.bytes());
}

/** Any tag at all. */
const TAG_SET_ANY: TagSet = 1 << 0;

const TAG_SET_INHERIT_DOC: TagSet = 1 << 1;

/** `@param`, `@returns` */
const TAG_SET_PARAMETER_OR_RETURN: TagSet = 1 << 3;

/** `@typedef`, `@callback` */
const TAG_SET_TYPEDEF: TagSet = 1 << 2;
