"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { anyFrom, at4, with4 } from "../../../../rust/lists.ts";
import { type Aim, ToPlace, aim } from "../../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int } from "dough";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { localeCompare } from "../../../bun-core/string/immutable/icu-collation.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectGet, objectStr, optionsObject } from "../../options.ts";
import { getJsxAttributeName } from "../jsx.ts";
import { isDomComponent } from "../util-jsx.ts";
import { stringOf } from "../util-version.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, commentsAfter } from "../../tokens/index.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr } from "../../../sema/json.ts";

const RESERVED_PROPS_LIST: [string, string, string, string] = ["children", "dangerouslySetInnerHTML", "key", "ref"];
const NEW_TABLE_7: Lasting<string[]> = [RESERVED_PROPS_LIST[0], RESERVED_PROPS_LIST[1], RESERVED_PROPS_LIST[2], RESERVED_PROPS_LIST[3]];

/** Enforce props alphabetical sorting */
export class JsxSortProps implements Value {
  constructor(
    public ignoreCase: boolean,
    readonly callbacksLast: boolean,
    readonly shorthandFirst: boolean,
    readonly shorthandLast: boolean,
    readonly multiline: Multiline,
    readonly noSortAlphabetically: boolean,
    readonly reservedFirst: ReservedFirst,
    /** True if `locale` isn't `"auto"`. */
    readonly hasLocale: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-sort-props", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxSortProps {
    const configuration = optionsObject(options, 0);
    const ignoreCase = objectBoolOr(configuration, "ignoreCase", false);
    const callbacksLast = objectBoolOr(configuration, "callbacksLast", false);
    const shorthandFirst = objectBoolOr(configuration, "shorthandFirst", false);
    const shorthandLast = objectBoolOr(configuration, "shorthandLast", false);
    const configurationStr = objectStr(configuration, "multiline");
    const multiline =
      configurationStr !== null && configurationStr === "first"
        ? Multiline.First
        : configurationStr !== null && configurationStr === "last"
          ? Multiline.Last
          : Multiline.Ignore;
    const noSortAlphabetically = objectBoolOr(configuration, "noSortAlphabetically", false);
    const reservedFirst = newReservedFirst(objectGet(configuration, "reservedFirst"));
    const it = objectStr(configuration, "locale");
    return new JsxSortProps(
      ignoreCase,
      callbacksLast,
      shorthandFirst,
      shorthandLast,
      multiline,
      noSortAlphabetically,
      reservedFirst,
      /* hasLocale */ it !== null && it !== "" && it !== "auto",
    );
  }

  onExpr(this: Pinned<JsxSortProps>, e: Expr, cx: Pinned<Cx<Pinned<JsxSortProps>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const attributes = jsx.attrs();
    const reservedFirst = this.reservedFirst;
    if (reservedFirst.kind === ReservedFirstKind.Error) {
      const unreservedWords = reservedFirst.value;
      for (const decl of attributes.each(Prop)) {
        if (decl.kind() === PropKind.Spread) continue;
        const gone = pinned(
          (unreservedWords !== null
            ? pinned(cx.report(decl, NO_UNRESERVED_PROPS).data<Pinned<Buf>>("unreservedWords", unreservedWords.clone()))
            : pinned(cx.report(decl, LIST_IS_EMPTY))
          ).listenedOn(jsx.openingSpan()),
        );
        gone.drop();
      }
      return;
    }
    if (attributes.getLen(Prop) < 2) return;
    const reservedFirst2 = this.reservedFirst;
    let reservedList: ReservedList | null;
    done: {
      if (reservedFirst2.kind === ReservedFirstKind.List) {
        const children = reservedFirst2.value[0];
        const key = reservedFirst2.value[2];
        const reference = reservedFirst2.value[3];
        if (!isDomComponent(jsx)) {
          // `dangerouslySetInnerHTML` is only "reserved" on DOM components
          reservedList = [children, false, key, reference];
          break done;
        }
      }
      if (reservedFirst2.kind === ReservedFirstKind.List) reservedList = reservedFirst2.value;
      else reservedList = null;
    }
    const element = pinned(new Element(/* rule */ this, jsx.openingSpan(), attributes, reservedList, /* fix */ null));
    let memo: Attribute | null = null;
    for (const decl of attributes.each(Prop)) {
      // After a spread, upstream compares the next attribute with itself.
      const current = Attribute.new(decl, this);
      if (current === null) {
        memo = null;
        continue;
      }
      const previous = memo;
      memo = null;
      if (previous === null) {
        memo = current as Attribute | null;
        continue;
      }
      const check = element.check(previous, current);
      let attribute: Attribute;
      switch (check.kind) {
        case FoundKind.InOrder:
          attribute = current;
          break;
        case FoundKind.Current: {
          const message = check.value;
          element.report(decl, message, cx);
          attribute = previous;
          break;
        }
        case FoundKind.Previous: {
          const message = check.value;
          const id = message.id;
          if (!previous.reported.all().includes(id)) {
            previous.reported.push(message.id);
            element.report(previous.decl, message, cx);
          }
          attribute = previous;
          break;
        }
      }
      memo = attribute;
    }
  }

  /** Compares two names, which are already lowercased if `ignoreCase` is set. */
  orderOfNames(this: Pinned<JsxSortProps>, a: Bytes, b: Bytes): int {
    "use inline";
    if (this.ignoreCase || this.hasLocale) return localeCompare(a, b);
    return orderUtf16(a, b);
  }

  nameToSortBy(this: Pinned<JsxSortProps>, name: Bytes): Cow<Bytes, Pinned<Buf>> {
    if (this.ignoreCase) return toLowerCase(name);
    return { kind: CowKind.Borrowed, value: name };
  }

  start(this: Pinned<JsxSortProps>, given: File): true | null {
    return true;
  }
}

const enum Multiline {
  Ignore,
  First,
  Last,
}

const enum ReservedFirstKind {
  No,
  List,
  /**
   * The error that `validateReservedFirstConfig` finds. `null` means the list is empty, otherwise it's
   * `unreservedWords`.
   */
  Error,
}
type ReservedFirst =
  | { readonly kind: ReservedFirstKind.No }
  | { readonly kind: ReservedFirstKind.List; readonly value: ReservedList }
  | { readonly kind: ReservedFirstKind.Error; readonly value: Pinned<Buf> | null };

/** Which entries of `RESERVED_PROPS_LIST` are enabled. */
type ReservedList = [boolean, boolean, boolean, boolean];

const NO_UNRESERVED_PROPS: Message = Message.new(
  "noUnreservedProps",
  "A customized reserved first list must only contain a subset of React reserved props. Remove: {{unreservedWords}}",
);

const LIST_IS_EMPTY: Message = Message.new("listIsEmpty", "A customized reserved first list must not be empty");
const LIST_RESERVED_PROPS_FIRST: Message = Message.new("listReservedPropsFirst", "Reserved props must be listed before all other props");
const LIST_CALLBACKS_LAST: Message = Message.new("listCallbacksLast", "Callbacks must be listed after all other props");
const LIST_SHORTHAND_FIRST: Message = Message.new("listShorthandFirst", "Shorthand props must be listed before all other props");
const LIST_SHORTHAND_LAST: Message = Message.new("listShorthandLast", "Shorthand props must be listed after all other props");
const LIST_MULTILINE_FIRST: Message = Message.new("listMultilineFirst", "Multiline props must be listed before all other props");
const LIST_MULTILINE_LAST: Message = Message.new("listMultilineLast", "Multiline props must be listed after all other props");
const SORT_PROPS_BY_ALPHA: Message = Message.new("sortPropsByAlpha", "Props should be sorted alphabetically");

/** The `memo` or `decl` in upstream's `reduce` over the attributes. */
class Attribute implements Value {
  constructor(
    readonly decl: Prop,
    /** Lowercased if `ignoreCase` is set. */
    readonly name: Cow<Bytes, Pinned<Buf>>,
    readonly isCallback: boolean,
    /** `reportedNodeAttributes`: the ids of the messages already reported at it. */
    readonly reported: Pinned<Vec<string>>,
  ) {}

  /** `null` for a spread. */
  static new(decl: Prop, rule: Pinned<JsxSortProps>): Attribute | null {
    const name = getJsxAttributeName(decl);
    if (name === null) return null;
    return new Attribute(decl, rule.nameToSortBy(name), rule.callbacksLast && isCallbackPropName(name), /* reported */ new Vec<string>(64));
  }
}

/** The result of comparing `memo` and `decl`. */
const enum FoundKind {
  /** `return decl` */
  InOrder,
  /** Reported at `decl`. */
  Current,
  /** Reported at `memo`. */
  Previous,
}
type Found =
  | { readonly kind: FoundKind.InOrder }
  | { readonly kind: FoundKind.Current; readonly value: Message }
  | { readonly kind: FoundKind.Previous; readonly value: Message };

/** State shared by all the reports in one element. */
class Element implements Value {
  constructor(
    public rule: Pinned<JsxSortProps>,
    readonly opening: Span,
    readonly attributes: List<Prop>,
    readonly reservedList: ReservedList | null,
    public fix: Pinned<Fix> | null,
  ) {}

  check(this: Pinned<Element>, previous: Attribute, current: Attribute): Found {
    const { rule, reservedList: list } = this;
    if (list !== null) {
      const listHas = reservedListHas(list, cowDeref_U8s(previous.name));
      const has2 = reservedListHas(list, cowDeref_U8s(current.name));
      if (listHas && !has2) return { kind: FoundKind.InOrder };
      if (!listHas && has2) return { kind: FoundKind.Current, value: LIST_RESERVED_PROPS_FIRST };
    }
    if (!previous.isCallback && current.isCallback) return { kind: FoundKind.InOrder };
    if (previous.isCallback && !current.isCallback) return { kind: FoundKind.Previous, value: LIST_CALLBACKS_LAST };
    const values = previous.decl.value() !== null;
    const currentValues = current.decl.value() !== null;
    if (!values && currentValues && rule.shorthandFirst) return { kind: FoundKind.InOrder };
    if (values && !currentValues && rule.shorthandFirst) return { kind: FoundKind.Current, value: LIST_SHORTHAND_FIRST };
    if (values && !currentValues && rule.shorthandLast) return { kind: FoundKind.InOrder };
    if (!values && currentValues && rule.shorthandLast) return { kind: FoundKind.Previous, value: LIST_SHORTHAND_LAST };
    if (rule.multiline !== Multiline.Ignore) {
      const multiline = rule.multiline as Multiline;
      const multilineProp = isMultilineProp(previous.decl);
      const isMultilineProp2 = isMultilineProp(current.decl);
      if (
        (multiline === Multiline.First && multilineProp && !isMultilineProp2) ||
        (multiline === Multiline.Last && !multilineProp && isMultilineProp2)
      ) {
        return { kind: FoundKind.InOrder };
      }
      if (multiline === Multiline.First && !multilineProp && isMultilineProp2) {
        return { kind: FoundKind.Current, value: LIST_MULTILINE_FIRST };
      }
      if (multiline === Multiline.Last && multilineProp && !isMultilineProp2) {
        return { kind: FoundKind.Previous, value: LIST_MULTILINE_LAST };
      }
    }
    if (!rule.noSortAlphabetically && rule.orderOfNames(cowDeref_U8s(previous.name), cowDeref_U8s(current.name)) === 1) {
      return { kind: FoundKind.Current, value: SORT_PROPS_BY_ALPHA };
    }
    return { kind: FoundKind.InOrder };
  }

  /** `reportNodeAttribute` */
  report(this: Pinned<Element>, nodeAttribute: Prop, message: Message, cx: Pinned<Cx<Pinned<JsxSortProps>>>): void {
    const name = nodeAttribute.key();
    if (name === null) return;
    const report = pinned(cx.report(name.span(cx.base.file), message).listenedOn(this.opening));
    const gone = pinned(
      report.fix((fixer: File): Pinned<Fix> => {
        this.fix ??= this.generateFix(fixer);
        return this.fix.clone();
      }),
    );
    gone.drop();
  }

  /** `generateFixerFunction`. The fix is the same for every report in the element. */
  generateFix(this: Pinned<Element>, fixer: File): Fix {
    "use cold";
    const rule = this.rule;
    const sortable = pinned(this.getGroupsOfSortableAttributes(fixer));
    if (!(sortable.length > 0 && sortable.length > 0)) return fixerReplace(fixer, Span.empty(0), "");
    const first = sortable.room[0];
    const last = sortable.room[sortable.length - 1];
    const sorted = pinned(vecOf(sortable.all().slice()));
    // `contextCompare`
    mergeSortSliceBy(sorted.all(), (a, b) => {
      const x = a.rank[0];
      const x2 = b.rank[0];
      const x3 = a.rank[1];
      const x4 = b.rank[1];
      const x5 = a.rank[2];
      const x6 = b.rank[2];
      const x7 = a.rank[3];
      const x8 = b.rank[3];
      const x9 = a.rank[4];
      const x10 = b.rank[4];
      const byRank =
        orderOf(a.group, b.group) ||
        bitOf(x) - bitOf(x2) ||
        bitOf(x3) - bitOf(x4) ||
        bitOf(x5) - bitOf(x6) ||
        bitOf(x7) - bitOf(x8) ||
        bitOf(x9) - bitOf(x10);
      if (byRank === 0 && !rule.noSortAlphabetically) return rule.orderOfNames(cowDeref_U8s(a.name), cowDeref_U8s(b.name));
      return byRank;
    });
    const source = pinned(new Buf());
    let at: u32 = first.span.start;
    const sortables = sortable.all();
    const sortedSortables = sorted.all();
    const count = Math.min(sortables.length, sortedSortables.length);
    for (let i = 0; i < count; i++) {
      const attr = sortables[i];
      const sortedAttr = sortedSortables[i];
      source.add(slice(fixer, Span.before(at, attr.span)));
      source.add(slice(fixer, sortedAttr.span));
      at = attr.span.end;
    }
    return fixerReplace<Span, Pinned<Buf>>(fixer, first.span.to(last.span), source);
  }

  /** `getGroupsOfSortableAttributes`, with the groups flattened into one list. */
  getGroupsOfSortableAttributes(this: Pinned<Element>, file: File): Vec<Sortable> {
    const { attributes, rule } = this;
    const sortable = pinned(roomy<Sortable>(attributes.getLen(Prop)));
    let group: u32 = 0;
    let i: usize = 0;
    for (;;) {
      const attribute = attributes.get(i, Prop);
      if (attribute === null) break;
      const prop = attributes.get(i + 1, Prop);
      const nextAttribute = prop !== null ? prop.span() : null;
      const lastAttr = i >= 1 ? attributes.get(i - 1, Prop) : null;
      if (lastAttr === null || (lastAttr.kind() === PropKind.Spread && attribute.kind() !== PropKind.Spread)) group = (group + 1) >>> 0;
      i++;
      const name = getJsxAttributeName(attribute);
      if (name === null) continue;
      const whole = attribute.span();
      const comment = pinned(commentsAfter(file, attribute));
      const attributeLine = lineOf(file, whole.start);
      // (its end, `hasComment`, whether the next attribute moves with it)
      let end: u32;
      const first = comment.next();
      const second = comment.next();
      let hasComment: boolean;
      let includesNext: boolean;
      if (first === null) {
        end = whole.end;
        hasComment = false;
        includesNext = false;
      } else if (
        first !== null &&
        second === null &&
        nextAttribute !== null &&
        (attributeLine + 1) >>> 0 === lineOf(file, first.span().start)
      ) {
        end = nextAttribute.end;
        hasComment = true;
        includesNext = true;
      } else if (first !== null && second === null && attributeLine === lineOf(file, first.span().start)) {
        const isBlock = first.raw.kind === TokenKind.Block;
        if (isBlock && nextAttribute !== null) {
          end = nextAttribute.end;
          hasComment = true;
          includesNext = true;
        } else {
          end = first.raw.end;
          hasComment = isBlock;
          includesNext = false;
        }
      } else if (
        first !== null &&
        second !== null &&
        nextAttribute !== null &&
        (attributeLine + 1) >>> 0 === lineOf(file, second.span().start)
      ) {
        const commentNextAttribute = pinned(commentsAfter(file, nextAttribute));
        const only = commentNextAttribute.next();
        const token = commentNextAttribute.next();
        if (only !== null && token === null && lineOf(file, nextAttribute.start) === lineOf(file, only.span().start)) {
          end = only.raw.end;
          hasComment = true;
          includesNext = true;
        } else {
          end = nextAttribute.end;
          hasComment = true;
          includesNext = true;
        }
      } else {
        // It isn't sortable and stays where it is.
        continue;
      }
      i += bitOf(includesNext);
      const hasValue = attribute.value() !== null;
      const reservedList = this.reservedList;
      const x = reservedList !== null && !reservedListHas(reservedList, name);
      const ruleX = rule.callbacksLast && isCallbackPropName(name);
      const x2 = rule.shorthandFirst ? hasValue : rule.shorthandLast && !hasValue;
      const multiline = rule.multiline;
      let holds: boolean;
      switch (multiline) {
        case Multiline.Ignore:
          holds = false;
          break;
        case Multiline.First:
          holds = !isMultilineProp(attribute);
          break;
        default:
          holds = isMultilineProp(attribute);
          break;
      }
      const span = Span.new(whole.start, end);
      sortable.push(new Sortable(span, group, /* rank */ [hasComment, x, ruleX, x2, holds], rule.nameToSortBy(name)));
    }
    return sortable.moved();
  }
}

/** An attribute in a group of `getGroupsOfSortableAttributes`. */
class Sortable implements Value {
  constructor(
    /**
     * From its start to `attributeMap.get(attribute).end`. A comment, and the attribute after it, can move along with
     * it.
     */
    readonly span: Span,
    readonly group: u32,
    /** What `contextCompare` compares before the names, in that order. `false` sorts first. */
    readonly rank: [boolean, boolean, boolean, boolean, boolean],
    /** Lowercased if `ignoreCase` is set. */
    readonly name: Cow<Bytes, Pinned<Buf>>,
  ) {}
}

/** `validateReservedFirstConfig`, and `reservedList` */
function newReservedFirst(reservedFirst: Json | null): ReservedFirst {
  if (!(reservedFirst !== null && reservedFirst.kind === JsonKind.Array)) {
    if (reservedFirst !== null && reservedFirst.kind === JsonKind.Bool && reservedFirst.value) {
      return { kind: ReservedFirstKind.List, value: [true, true, true, true] };
    }
    return { kind: ReservedFirstKind.No };
  }
  const words = reservedFirst.value;
  const nonReservedWords = pinned(new Vec<Pinned<Buf>>());
  let list: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  for (const word of words.all()) {
    let found: [string, Aim<boolean>] | null = null;
    for (let i = 0; i < 4; i++) {
      const item = NEW_TABLE_7[i];
      const str = jsonAsStr(word);
      if (str !== null && isText(str, item)) {
        found = [
          item,
          new ToPlace<boolean>(
            () => at4(list, i),
            x => {
              list = with4(list, i, x);
            },
          ),
        ];
        break;
      }
    }
    if (found !== null) {
      const isInList = found[1];
      aim<boolean>(isInList, true);
    } else {
      nonReservedWords.push(stringInArray(word));
    }
  }
  const x = words.length === 0;
  const nonReservedWordsX = nonReservedWords.length === 0;
  if (x) return { kind: ReservedFirstKind.Error, value: null };
  if (!x && nonReservedWordsX) return { kind: ReservedFirstKind.List, value: list };
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const nonReservedWord of nonReservedWords.all()) {
    if (!isFirst) buf.push(ch(","));
    isFirst = false;
    buf.add(nonReservedWord.bytes());
  }
  return { kind: ReservedFirstKind.Error, value: buf };
}

/** Converts an element the way `Array.prototype.toString` does. */
function stringInArray(value: Json): Buf {
  "use inline";
  if (value.kind === JsonKind.Null) return new Buf();
  return stringOf(value);
}

/** `isReservedPropName` */
function reservedListHas(self: ReservedList, name: Bytes): boolean {
  "use inline";
  const all: Lasting<boolean[]> = [self[0], self[1], self[2], self[3]];
  return anyFrom(0, 4, i => all[i] && isText(name, NEW_TABLE_7[i]));
}

/** `propTypesSortUtil.isCallbackPropName` */
function isCallbackPropName(name: Bytes): boolean {
  "use inline";
  if (name.length >= 3 && name[0] === ch("o") && name[1] === ch("n") && name[2] >= ch("A") && name[2] <= ch("Z")) return true;
  return false;
}

function isMultilineProp(node: Prop): boolean {
  "use inline";
  return !isOnOneLine(node.file, node.span());
}
