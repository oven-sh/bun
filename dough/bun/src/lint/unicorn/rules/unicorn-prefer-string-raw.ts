"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiLower } from "../../../../rust/bytes.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, containsChar, indexOf, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { KeyKindTag } from "../../ast/decl.ts";
import { isDeclarationFile } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers use of `String.raw` to avoid escaping `\`. */
export class PreferStringRaw implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-string-raw", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().stringLiterals();
  }

  static new(given: Lasting<Json[]>): PreferStringRaw {
    return new PreferStringRaw();
  }

  start(file: File): Pinned<Vec<u32>> | null {
    if (isDeclarationFile(file)) return null;
    const found = pinned(new Vec<u32>());
    const text = file.hir.text;
    const index = indexOfCharUsize(text, ch("\\"));
    if (index === null) return null;
    let at: usize = index;
    while (at <= text.length) {
      const rest = cut(text, at);
      const index = indexOf(rest, letters("\\\\"));
      if (index === null) break;
      found.push((at + index) >>> 0);
      at += index + 2;
    }
    return found.length !== 0 ? found : null;
  }

  onStringLiteral(stringLiteral2: Literal, cx: Pinned<Cx<PreferStringRaw, Pinned<Vec<u32>>>>): void {
    const span = stringLiteral2.span;
    const found = cx.state;
    const at = partitionPoint(found.room, 0, found.length, it => it < span.start);
    if (at >= found.length || found.room[at] >= span.end || isSkippedPosition(stringLiteral2)) return;
    const raw = stringLiteral2.text();
    const to = raw.length - 1;
    const bytes: [Bytes, Bytes] | null = to <= raw.length ? (to >= 1 ? [cut(raw, 0, 1), cut(raw, 1, to)] : null) : null;
    if (bytes === null) return;
    const quote = bytes[0][0];
    const trimmed = bytes[1];
    // This is the string's value if there's no other escape.
    const unescaped = unescapeBackslash(trimmed, quote);
    if (unescaped === null) return;
    // A trailing `\` would escape the backtick.
    let count = 0;
    for (let i = unescaped.length - 1; i >= 0; i--) {
      if (unescaped.room[i] !== ch("\\")) break;
      count++;
    }
    if (count % 2 === 1 || containsChar(unescaped.bytes(), ch("`")) || contains(unescaped.bytes(), letters("${"))) return;
    const gone = pinned(
      cx
        .report(stringLiteral2, PREFER_STRING_RAW)
        .calledWithName()
        .fix((fixer: File): Pinned<Fix> | null => {
          // Bun's runtime passes `\u00E9` to a tag as the raw text of `é`, so the string's value would change.
          if (!isAscii(unescaped.bytes())) return null;
          const before: Bytes =
            stringLiteral2.span.start <= fixer.hir.text.length ? cut(fixer.hir.text, 0, stringLiteral2.span.start) : NOTHING;
          const space: Bytes = endsWithKeyword(before) ? letters(" ") : NOTHING;
          return fixerReplace<Literal, Pinned<Buf>>(
            fixer,
            stringLiteral2,
            concat(space, letters("String.raw`"), unescaped.bytes(), letters("`")),
          );
        }),
    );
    gone.drop();
  }
}

const PREFER_STRING_RAW: Message = Message.new("", "`String.raw` should be used to avoid escaping `\\`.");

/** Returns `input` with `\\` replaced by `\` and `\'` by the quote. `None` if it has any other escape. */
function unescapeBackslash(input: Bytes, quote: u8): Pinned<Buf> | null {
  const result = pinned(new Buf(input.length));
  let rest = input;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("\\"));
    if (at === null) break;
    const at2 = at + 1;
    if (at2 >= rest.length) return null;
    const it = rest[at2];
    const x = it === ch("\\") || it === quote ? rest[at2] : null;
    if (x === null) return null;
    if (at > rest.length) return null;
    result.add(cut(rest, 0, at));
    result.push(x);
    const from = at + 2;
    if (from > rest.length) return null;
    rest = cut(rest, from);
  }
  result.add(rest);
  return result;
}

/** The positions oxlint skips, judged by the parent. They include a property's value unless the key is a string. */
function isSkippedPosition(stringLiteral: Literal): boolean {
  const owner = stringLiteral.owner;
  switch (owner.kind) {
    case NodeKind.Expr: {
      const e = owner.value;
      if (!e.isParenthesized()) {
        const parent = e.parent();
        switch (parent.kind) {
          case NodeKind.Prop: {
            const prop = parent.value;
            if (prop.isJsxAttribute()) return e.jsxContainerSpan() === null;
            const parentProp = parent.value;
            const key = parentProp.key();
            const keyKind = key !== null ? key.kind : null;
            return !(keyKind !== null && (keyKind.kind === KeyKindTag.String || keyKind.kind === KeyKindTag.ComputedString));
          }
          case NodeKind.Stmt: {
            const statement = parent.value;
            return statement.directive() !== null;
          }
          case NodeKind.EnumMember: {
            const member = parent.value;
            const key = member.key();
            const keyKind = key !== null ? key.kind : null;
            return !(keyKind !== null && keyKind.kind === KeyKindTag.String);
          }
          default:
            return false;
        }
        break;
      }
      return false;
    }
    case NodeKind.Prop: {
      const prop = owner.value;
      return prop.key()?.isComputed() !== true;
    }
    case NodeKind.Member:
      return owner.value.isSignature();
    case NodeKind.Type:
      return owner.value.tag() !== TypeTag.Import;
    case NodeKind.Stmt: {
      const statement = owner.value;
      // Only a module specifier. Not the name of `declare module "a"` or any other string in a statement.
      return statement.tag() !== StmtTag.ImportEquals && statement.moduleSpecifierSpan()?.equals(stringLiteral.span) === true;
    }
    case NodeKind.EnumMember:
      return true;
    default:
      return false;
  }
}

/** Only looks at the text. */
function endsWithKeyword(source: Bytes): boolean {
  "use inline";
  return source.length > 0 && isAsciiLower(source[source.length - 1]) && KEYWORDS.some(x => endsWithText(source, x));
}

const KEYWORDS: Lasting<string[]> = [
  "let",
  "static",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "of",
];
