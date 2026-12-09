"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiGraphic, isSame } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import { Member } from "../../../ahead.ts";
import { withoutJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import type { Expr } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import { TupleElem, TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectArray, objectGet, objectObject, objectOf, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, Keyword } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr } from "../../../sema/json.ts";

/** Disallow certain types. */
export class NoRestrictedTypes implements Value {
  constructor(
    /** Keyed by name without whitespace. Sorted. */
    readonly banned: Pinned<Vec<[Pinned<Buf>, Ban]>>,
    /** The length of the longest name. */
    readonly longest: usize,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-restricted-types", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_RESTRICTED_TYPES_ON;
  }

  get(name: Bytes): Ban | null {
    const at = searchBy(this.banned.all(), it => orderOfBytes(it[0].bytes(), name));
    if (!!(at instanceof ThrownUsize)) return null;
    if (at >= this.banned.length) return null;
    return this.banned.room[at][1];
  }

  checkNamed(at: Span, name: Bytes, cx: Pinned<Cx<NoRestrictedTypes>>): void {
    const ban = this.get(name);
    if (ban === null) return;
    let report: Pinned<Report> = cx
      .report(at, BANNED_TYPE_MESSAGE)
      .data<Pinned<Buf>>("name", Buf.of(name))
      .data<Pinned<Buf>>("customMessage", ban.customMessage.clone());
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        // Without the leading space.
        reportLives = false;
        const next = pinned(
          report.helpWith((): string => {
            if (1 <= ban.customMessage.length) {
              const message = cut(ban.customMessage.room, 1, ban.customMessage.length);
              return isUtf8(message) ? latin1(message) : "";
            }
            return "This type is restricted from being used.";
          }),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      const fixWith = ban.fixWith;
      if (fixWith !== null) {
        reportLives = false;
        const next = pinned(report.fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Bytes>(fixer, at, fixWith.bytes())));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      for (const replacement of ban.suggest.all()) {
        reportLives = false;
        const next = pinned(
          report.suggestWith(
            BANNED_TYPE_REPLACEMENT,
            [
              ["name", name],
              ["replacement", replacement.bytes()],
            ],
            (fixer: File): Pinned<Fix> => fixerReplace<Span, Bytes>(fixer, at, replacement.bytes()),
          ),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  check(at: Span, cx: Pinned<Cx<NoRestrictedTypes>>): void {
    // Text with more non-space characters than the longest name can't match any name.
    const text = slice(cx.base.file, at);
    let holds = text.length <= this.longest;
    if (!holds) {
      let found: u8 | null = null;
      let count = 0;
      for (const item of text) {
        if (!isAsciiGraphic(item)) continue;
        if (!(count++ >= this.longest)) continue;
        found = item;
        break;
      }
      holds = found === null;
    }
    if (holds) this.checkNamed(at, cowDeref_U8s(withoutJsWhitespace(text)), cx);
  }

  /** A `TSTypeReference`, a `TSClassImplements` or a `TSInterfaceHeritage`. */
  checkReference(ty: TypeNode, cx: Pinned<Cx<NoRestrictedTypes>>): void {
    const kind = ty.kind();
    let name: Span;
    let args: List<TypeNode>;
    if (kind.kind === TypeKindTag.Ref) {
      const { name: name2, args: args2 } = kind;
      name = name2.span();
      args = args2;
    } else if (kind.kind === TypeKindTag.Heritage) {
      const { expr, args: args2 } = kind;
      name = expr.span();
      args = args2;
    } else {
      return;
    }
    this.check(name, cx);
    if (!args.isEmpty(TypeNode)) this.check(ty.span(), cx);
  }

  static new(options: Lasting<Json[]>): NoRestrictedTypes {
    const banned = pinned(new Vec<[Pinned<Buf>, Ban]>());
    const all = objectObject(optionsObject(options, 0), "types");
    for (const [name, value] of all) {
      const rest = withoutJsWhitespace(name.bytes());
      const buf: Pinned<Buf> = rest.kind === CowKind.Borrowed ? Buf.of(rest.value) : rest.value;
      // A later entry replaces an earlier one with the same name.
      banned.retain(it => !isSame(it[0].bytes(), buf.bytes()));
      let ban: Ban;
      matched: {
        switch (value.kind) {
          case JsonKind.Bool:
            if (value.value) {
              ban = new Ban(new Buf(), null, new Vec<Pinned<Buf>>());
              break matched;
            }
            break;
          case JsonKind.String: {
            const message = value.value;
            ban = new Ban(customMessage(message.bytes()), null, new Vec<Pinned<Buf>>());
            break matched;
          }
          case JsonKind.Object: {
            const object = objectOf(value);
            const json = objectGet(object, "message");
            const bytes = json !== null ? jsonAsStr(json) : null;
            const message = pinned(customMessage(bytes ?? NOTHING));
            const json2 = objectGet(object, "fixWith");
            const bytes2 = json2 !== null ? jsonAsStr(json2) : null;
            const fixWith: Pinned<Buf> | null = bytes2 !== null && bytes2.length !== 0 ? Buf.of(bytes2) : null;
            const jsons = objectArray(object, "suggest");
            const suggest = pinned(new Vec<Pinned<Buf>>());
            for (const json of jsons) {
              const f = (it: Json): Pinned<Buf> | null => {
                const str = jsonAsStr(it);
                if (str === null) return null;
                return Buf.of(str);
              };
              const buf = f(json);
              if (buf === null) continue;
              suggest.push(buf);
            }
            ban = new Ban(message, fixWith, suggest);
            break matched;
          }
        }
        continue;
      }
      banned.push([buf, ban]);
    }
    mergeSortSliceBy<[Pinned<Buf>, Ban]>(banned.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
    const bufs = banned.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const buf of bufs) {
      const item = buf[0].length;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    return new NoRestrictedTypes(banned, best ?? 0);
  }

  narrow(given: File): On {
    if (this.banned.length === 0) return On.new();
    return NO_RESTRICTED_TYPES_ON.copy();
  }

  start(given: File): true | null {
    return true;
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoRestrictedTypes>>): void {
    switch (ty.tag()) {
      case TypeTag.Ref:
      case TypeTag.Heritage:
        this.checkReference(ty, cx);
        return;
      case TypeTag.Tuple:
      case TypeTag.Object: {
        const kind = ty.kind();
        const isEmpty =
          kind.kind === TypeKindTag.Tuple
            ? kind.value.isEmpty(TupleElem)
            : kind.kind === TypeKindTag.Object
              ? kind.value.isEmpty(Member)
              : false;
        if (isEmpty) {
          this.check(ty.span(), cx);
          return;
        }
        return;
      }
      case TypeTag.Keyword: {
        const kind = ty.kind();
        if (kind.kind === TypeKindTag.Keyword) {
          const keyword = kind.value;
          const name = keywordName(keyword);
          if (name !== null) {
            this.checkNamed(ty.span(), bytesNear(name), cx);
            return;
          }
        }
        return;
      }
      case TypeTag.UniqueSymbol: {
        // ESLint has a `TSSymbolKeyword` in `unique symbol`, and a `TSTypeReference` in `as const`.
        const keyword = ty.uniqueSymbolKeywordSpan();
        if (keyword !== null) {
          this.checkNamed(keyword, letters("symbol"), cx);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRestrictedTypes>>): void {
    "use inline";
    const keyword = e.constKeywordSpan();
    if (keyword !== null) this.checkNamed(keyword, letters("const"), cx);
  }
}

class Ban implements Value {
  constructor(
    /** Empty, or starts with a space. */
    readonly customMessage: Pinned<Buf>,
    readonly fixWith: Pinned<Buf> | null,
    readonly suggest: Pinned<Vec<Pinned<Buf>>>,
  ) {}
}

const BANNED_TYPE_MESSAGE: Message = Message.new("bannedTypeMessage", "Don't use `{{name}}` as a type.{{customMessage}}");
const BANNED_TYPE_REPLACEMENT: Message = Message.new("bannedTypeReplacement", "Replace `{{name}}` with `{{replacement}}`.");

function customMessage(message: Bytes): Buf {
  "use inline";
  if (message.length === 0) return new Buf();
  return concat(letters(" "), message);
}

function keywordName(keyword: Keyword): string | null {
  switch (keyword) {
    case Keyword.BigInt:
      return "bigint";
    case Keyword.Boolean:
      return "boolean";
    case Keyword.Never:
      return "never";
    case Keyword.Null:
      return "null";
    case Keyword.Number:
      return "number";
    case Keyword.Object:
      return "object";
    case Keyword.String:
      return "string";
    case Keyword.Symbol:
      return "symbol";
    case Keyword.Undefined:
      return "undefined";
    case Keyword.Unknown:
      return "unknown";
    case Keyword.Void:
      return "void";
    default:
      return null;
  }
}

const NO_RESTRICTED_TYPES_ON: Pinned<On> = On.new()
  .withTypes([TypeTag.Ref, TypeTag.Heritage])
  .withTypes([TypeTag.Tuple, TypeTag.Object])
  .withTypes([TypeTag.Keyword])
  .withTypes([TypeTag.UniqueSymbol])
  .withExprs([ExprTag.AsConst]);
