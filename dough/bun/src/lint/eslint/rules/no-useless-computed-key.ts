"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Key, KeyKindTag, type Member, type Prop } from "../../ast/decl.ts";
import { type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeFromDeclMember, nodeFromDeclProp, nodeFromPatPatProp, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsExistBetween, firstToken_SpanSpan, tokenBefore } from "../../tokens/index.ts";
import { canTokensBeAdjacent } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { FLAGS_ABSTRACT, FLAGS_ACCESSOR, FLAGS_COMPUTED_NAME, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary computed property keys in objects and classes. */
export class NoUselessComputedKey implements Value {
  constructor(readonly enforcesForClassMembers: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-computed-key", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().props().withPats([PatTag.Object]).getMembers();
  }

  static report(node: Node, key: Key, cx: Pinned<Cx<NoUselessComputedKey>>): void {
    "use cold";
    const file = cx.base.file;
    const brackets = key.span(file);
    const literal = key.innerSpan(file);
    // For a property of an object or a class, oxlint points at the literal in the brackets.
    const isProperty =
      node.kind === NodeKind.Prop ? true : node.kind === NodeKind.Member ? node.value.kind() === MemberKind.Property : false;
    const kind = key.kind;
    const location = !(isProperty && cx.base.file.language.isOxlint)
      ? nodeSpan(node)
      : kind.kind === KeyKindTag.Computed
        ? kind.value.outerSpan()
        : literal;
    const gone = pinned(
      cx
        .report(location, UNNECESSARILY_COMPUTED_PROPERTY)
        .data<Bytes>("property", slice(file, literal))
        .fix((fixer): Pinned<Fix> | null => {
          const left = Span.new(brackets.start, (brackets.start + 1) >>> 0);
          const right = Span.new((brackets.end - 1) >>> 0, brackets.end);
          if (commentsExistBetween(file, left, right)) return null;
          // `get[2]() {}` must not become `get2() {}`.
          const before = tokenBefore(file, left);
          if (before === null) return null;
          let needsSpaceBeforeKey = before.raw.end === left.start;
          if (needsSpaceBeforeKey) {
            const right = firstToken_SpanSpan(file, literal);
            if (right === null) return null;
            needsSpaceBeforeKey = !canTokensBeAdjacent(before, right);
          }
          const raw = slice(file, literal);
          return needsSpaceBeforeKey
            ? fixerReplace<Span, Pinned<Buf>>(fixer, brackets, concat(letters(" "), raw))
            : fixerReplace<Span, Bytes>(fixer, brackets, raw);
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): NoUselessComputedKey {
    "use inline";
    return new NoUselessComputedKey(objectBoolOr(optionsObject(options, 0), "enforceForClassMembers", true));
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().props().withPats([PatTag.Object]);
    if (this.enforcesForClassMembers) on = on.getMembers();
    return on.copy();
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoUselessComputedKey>>): void {
    if (!prop.hasComputedKey()) return;
    const computedLiteral2 = computedLiteral(prop.key(), cx.base.file);
    if (computedLiteral2 === null) return;
    const [key, literal] = computedLiteral2;
    // `{ "__proto__": a }` sets the prototype, unless it's a pattern.
    if (literalIsAny(literal, ["__proto__"])) {
      const parent = prop.parent();
      if (!(parent.kind === NodeKind.Expr && isAssignmentTarget(parent.value))) return;
    }
    NoUselessComputedKey.report(nodeFromDeclProp(prop), key, cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoUselessComputedKey>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const props = kind.value;
    for (const prop of props.each(PatProp)) {
      if (prop.hasComputedKey()) {
        const literal = computedLiteral(prop.key(), cx.base.file);
        if (literal !== null) {
          const key = literal[0];
          NoUselessComputedKey.report(nodeFromPatPatProp(prop), key, cx);
        }
      }
    }
  }

  onMember(member: Member, cx: Pinned<Cx<NoUselessComputedKey>>): void {
    if ((member.flags() & FLAGS_COMPUTED_NAME) === 0) return;
    const computedLiteral2 = computedLiteral(member.key(), cx.base.file);
    if (computedLiteral2 === null) return;
    const [key, literal] = computedLiteral2;
    // Only `MethodDefinition` and `PropertyDefinition`.
    if ((member.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) !== 0 || member.isSignature()) return;
    const kind = member.kind() === MemberKind.Property;
    const isStatic = member.isStatic();
    const needsBrackets: Lasting<string[]> =
      kind && isStatic ? ["constructor", "prototype"] : (kind && !isStatic) || (!kind && !isStatic) ? ["constructor"] : ["prototype"];
    if (!literalIsAny(literal, needsBrackets)) NoUselessComputedKey.report(nodeFromDeclMember(member), key, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARILY_COMPUTED_PROPERTY: Message = Message.new(
  "unnecessarilyComputedProperty",
  "Unnecessarily computed property [{{property}}] found.",
);

const enum LiteralKind {
  String,
  Number,
}
type Literal = { readonly kind: LiteralKind.String; readonly value: Name } | { readonly kind: LiteralKind.Number };

function literalIsAny(self: Literal, names: Lasting<string[]>): boolean {
  if (self.kind === LiteralKind.String) return self.value.isAny(names);
  return false;
}

/** Returns the literal in `key`'s brackets, if it's a string or a number. */
function computedLiteral(key: Key | null, file: File): [Key, Literal] | null {
  "use noinline";
  if (key === null) return null;
  const kind = key.kind;
  let literal: Literal;
  switch (kind.kind) {
    case KeyKindTag.ComputedString: {
      const value = kind.value;
      const start = key.innerSpan(file).start;
      if (start < file.hir.text.length && file.hir.text[start] === ch("`")) return null;
      literal = { kind: LiteralKind.String, value };
      break;
    }
    case KeyKindTag.ComputedNumber:
      literal = { kind: LiteralKind.Number };
      break;
    case KeyKindTag.Computed: {
      // In parentheses.
      const kind2: ExprKind = kind.value.kind();
      if (kind2.kind === ExprKindTag.String) {
        literal = { kind: LiteralKind.String, value: kind2.value };
      } else if (kind2.kind === ExprKindTag.Number) {
        literal = { kind: LiteralKind.Number };
      } else {
        return null;
      }
      break;
    }
    default:
      return null;
  }
  return [key, literal];
}
