"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, chunkByList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { encodeSurrogatePair } from "../../../bun-core/index.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { localeCompare } from "../../../bun-core/string/immutable/icu-collation.ts";
import {
  pushCodepointWtf8Joined,
  wtf8CodepointAt,
  wtf8LenUtf16,
  wtf8OffsetOfUtf16Index,
} from "../../../bun-core/string/immutable/wtf8-text.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { type Func, type Key, KeyKindTag, Member, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeFile, nodeSpan } from "../../ast/node.ts";
import { Stmt, type StmtKind, StmtKindTag, StmtTag, getValueOfStmtKind_3 } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { SHAPE_OR_SHAPE_BITS } from "./tables.ts";
import { PROP_TYPES_OR_PROP_TYPES_BITS, PROPS_OR_PROPS_BITS } from "../tables.ts";
import { type Property, PropertyKind, getKeyValue, getPropertyNameNode, propertyKey, propertyNode, propertyValue } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { isPropWrapperFunction } from "../util-prop-wrapper.ts";
import { isPropTypesDeclaration, isRequiredPropType } from "../util-props.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsAfter, commentsBefore } from "../../tokens/index.ts";
import { getStaticStringValue, isPropertyDefinition } from "../../utils/ast-utils.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce propTypes declarations alphabetical sorting */
export class SortPropTypes implements Value {
  constructor(
    readonly requiredFirst: boolean,
    readonly callbacksLast: boolean,
    readonly ignoreCase: boolean,
    readonly noSortAlphabetically: boolean,
    readonly sortShapeProp: boolean,
    readonly checkTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "sort-prop-types", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.Dot, ExprTag.Index]).funcs().getMembers().props();
  }

  static new(options: Lasting<Json[]>): SortPropTypes {
    const configuration = optionsObject(options, 0);
    return new SortPropTypes(
      /* requiredFirst */ objectBoolOr(configuration, "requiredFirst", false),
      /* callbacksLast */ objectBoolOr(configuration, "callbacksLast", false),
      /* ignoreCase */ objectBoolOr(configuration, "ignoreCase", false),
      /* noSortAlphabetically */ objectBoolOr(configuration, "noSortAlphabetically", false),
      /* sortShapeProp */ objectBoolOr(configuration, "sortShapeProp", false),
      /* checkTypes */ objectBoolOr(configuration, "checkTypes", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (PROP_TYPES_OR_PROP_TYPES_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Dot, ExprTag.Index]).getMembers().props();
    else if (PROPS_OR_PROPS_BITS.some(x => mentionsBit(file, x))) on = on.getMembers();
    if (this.sortShapeProp && SHAPE_OR_SHAPE_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Call]);
    if (this.checkTypes) return on.funcs();
    return on.copy();
  }

  start(given: File): Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null | undefined {
    return null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (isMemberCalled(call.callee(), "shape")) {
        const firstArg = call.args().first(Expr);
        if (firstArg !== null) {
          this.checkProperties(firstArg, cx);
          return;
        }
      }
      return;
    }
    if (isMemberCalled(e, "propTypes")) {
      const right = rightOfParent(e);
      if (right !== null) this.checkNode(right, cx);
    }
  }

  /** `handleFunctionComponent` */
  onFunc(func: Func, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    const self = this;
    const kind = func.kind();
    if (!(kind === FnKind.Decl || kind === FnKind.Arrow) || !func.hasBody()) return;
    // A parameter with a default is an `AssignmentPattern`, and the annotation is on its `left`.
    func.thisParam();
    const iterator = func.params().intoIter();
    const thisParam = func.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
    let found: Param | null = null;
    outer: {
      for (const param of params) {
        found = param;
        break outer;
      }
      for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
        found = next;
        break outer;
      }
    }
    const first = found !== null && found.default() === null ? found : null;
    const firstArg: TypeNode | null = first !== null ? first.ty() : null;
    if (firstArg === null) return;
    const firstArgKind = firstArg.kind();
    let propType: TypeNode;
    if (firstArgKind.kind === TypeKindTag.Ref) {
      const name = firstArgKind.name.asIdent();
      if (name === null) return;
      cx.state ??= typeAnnotations(cx.base.file);
      const known = cx.state;
      // Upstream only knows the aliases its traversal reached before the function.
      const it = known.lookUp(name.name);
      const stmtKind: [u32, StmtKind] | null = it !== undefined ? [it.spannedSpan().start, it.kind()] : null;
      done2: {
        if (stmtKind !== null && stmtKind[1].kind === StmtKindTag.TypeAlias) {
          const start = stmtKind[0];
          const alias = getValueOfStmtKind_3(stmtKind[1]);
          if (start < func.estreeSpan().start) {
            propType = alias.ty();
            break done2;
          }
        }
        return;
      }
    } else {
      propType = firstArg;
    }
    const propTypeKind = propType.kind();
    if (propTypeKind.kind === TypeKindTag.Object) {
      const members = propTypeKind.value;
      self.checkSorted({ kind: DeclarationsKind.Members, value: members }, cx);
    }
  }

  onMember(member: Member, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    if (isPropertyDefinition(member) && isPropTypesDeclaration({ kind: NodeKind.Member, value: member })) {
      const value = member.init();
      if (value !== null) this.checkNode(value, cx);
    }
  }

  onProp(property: Prop, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    if (isPropTypesDeclaration({ kind: NodeKind.Prop, value: property })) {
      const value = property.value();
      if (value !== null) {
        const declarations = declarationsOf(value);
        if (declarations !== null && !value.isAssignmentTarget()) this.checkSorted(declarations, cx);
      }
    }
  }

  checkNode(node: Expr, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    for (;;) {
      const kind = node.kind();
      if (kind.kind !== ExprKindTag.Call) break;
      const call = kind.value;
      if (node.isChainRoot()) break;
      const ident = call.callee().asIdent();
      if (!(ident !== null && isPropWrapperFunction(cx.base.file, ident.bytes()))) break;
      const innerNode = call.args().first(Expr);
      if (innerNode === null) break;
      node = innerNode;
    }
    this.checkProperties(node, cx);
  }

  /** `node` is an object literal, or a variable initialized with one. */
  checkProperties(node: Expr, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    const name = node.asIdent();
    const found = name !== null ? findVariableByName({ kind: NodeKind.Expr, value: node }, name) : undefined;
    let object: Expr;
    if (found !== undefined && found !== null && found.kind === FoundKind.Init) {
      object = found.value;
    } else {
      if (found !== undefined) return;
      object = node;
    }
    const declarations = declarationsOf(object);
    if (declarations !== null) this.checkSorted(declarations, cx);
  }

  checkSorted(declarations: Declarations, cx: Pinned<Cx<SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>>): void {
    let fix: Pinned<Fix> | null | undefined = undefined as Pinned<Fix> | null | undefined;
    let prev: Checked | null = null;
    let properties: List<Prop> | null;
    let members: List<Member> | null;
    if (declarations.kind === DeclarationsKind.Properties) {
      properties = declarations.value;
      members = null;
    } else {
      const it = declarations.value;
      properties = null;
      members = it;
    }
    const all: Lasting<List<Prop>[]> = properties !== null ? [properties] : [];
    const lists: Lasting<List<Member>[]> = members !== null ? [members] : [];
    const vec = pinned(new Vec<Property>());
    for (const part of all) {
      for (const prop of part.each(Prop)) vec.push({ kind: PropertyKind.Prop, value: prop });
    }
    for (const part of lists) {
      for (const member of part.each(Member)) vec.push({ kind: PropertyKind.Member, value: member });
    }
    for (const node of vec.all()) {
      // A spread starts a new run: upstream compares the next declaration with itself.
      if (declarationsIsSpread(node)) {
        prev = null;
        continue;
      }
      const curr = Checked.new(node, this);
      const old = prev;
      prev = null;
      if (old === null) {
        prev = curr;
        continue;
      }
      let previous: Checked = old;
      if (previous.isRequired && !curr.isRequired) {
        prev = curr;
      } else if (!previous.isRequired && curr.isRequired) {
        const message = REQUIRED_PROPS_FIRST;
        const gone = pinned(
          cx.report(propertyNode(node), message).fix((fixer: File): Pinned<Fix> | null => {
            if (fix === undefined) fix = this.fixPropTypesSort(fixer, declarations);
            const fixDefined = defined(fix);
            return fixDefined !== null ? fixDefined.clone() : null;
          }),
        );
        gone.drop();
        prev = curr;
      } else if (!previous.isCallback && curr.isCallback) {
        prev = curr;
      } else if (previous.isCallback && !curr.isCallback) {
        const old = previous.isReported;
        previous = previous.withIsReported(true);
        if (!old) {
          const previousNode = previous.node;
          const message = CALLBACK_PROPS_LAST;
          const gone = pinned(
            cx.report(propertyNode(previousNode), message).fix((fixer: File): Pinned<Fix> | null => {
              if (fix === undefined) fix = this.fixPropTypesSort(fixer, declarations);
              const fixDefined = defined(fix);
              return fixDefined !== null ? fixDefined.clone() : null;
            }),
          );
          gone.drop();
        }
        prev = previous;
      } else if (!this.noSortAlphabetically && curr.name.isLessThan(previous.name)) {
        const message = PROPS_NOT_SORTED;
        const gone = pinned(
          cx.report(propertyNode(node), message).fix((fixer: File): Pinned<Fix> | null => {
            if (fix === undefined) fix = this.fixPropTypesSort(fixer, declarations);
            const fixDefined = defined(fix);
            return fixDefined !== null ? fixDefined.clone() : null;
          }),
        );
        gone.drop();
        prev = previous;
      } else {
        prev = curr;
      }
    }
  }

  /** `fixPropTypesSort`. Every report in the list gets the same fix. */
  fixPropTypesSort(fixer: File, declarations: Declarations): Pinned<Fix> | null {
    "use cold";
    let properties: List<Prop> | null;
    let members: List<Member> | null;
    if (declarations.kind === DeclarationsKind.Properties) {
      properties = declarations.value;
      members = null;
    } else {
      const it = declarations.value;
      properties = null;
      members = it;
    }
    let properties2: List<Prop> | null;
    let members2: List<Member> | null;
    if (declarations.kind === DeclarationsKind.Properties) {
      properties2 = declarations.value;
      members2 = null;
    } else {
      const it = declarations.value;
      properties2 = null;
      members2 = it;
    }
    const lists: Lasting<List<Prop>[]> = properties2 !== null ? [properties2] : [];
    const lists2: Lasting<List<Member>[]> = members2 !== null ? [members2] : [];
    let first: Property | null = null;
    outer: {
      for (const part of lists) {
        for (const prop of part.each(Prop)) {
          first = { kind: PropertyKind.Prop, value: prop };
          break outer;
        }
      }
      for (const part of lists2) {
        for (const member of part.each(Member)) {
          first = { kind: PropertyKind.Member, value: member };
          break outer;
        }
      }
    }
    if (first === null) return null;
    let properties3: List<Prop> | null;
    let members3: List<Member> | null;
    if (declarations.kind === DeclarationsKind.Properties) {
      properties3 = declarations.value;
      members3 = null;
    } else {
      const it = declarations.value;
      properties3 = null;
      members3 = it;
    }
    let properties4: List<Prop> | null;
    let members4: List<Member> | null;
    if (declarations.kind === DeclarationsKind.Properties) {
      properties4 = declarations.value;
      members4 = null;
    } else {
      const it = declarations.value;
      properties4 = null;
      members4 = it;
    }
    const lists3: Lasting<List<Prop>[]> = properties4 !== null ? [properties4] : [];
    const lists4: Lasting<List<Member>[]> = members4 !== null ? [members4] : [];
    const vec = pinned(new Vec<Property>());
    for (const part of lists3) {
      for (const prop of part.each(Prop)) vec.push({ kind: PropertyKind.Prop, value: prop });
    }
    const propertys = vec.all();
    const vec2 = pinned(new Vec<Property>());
    for (const part of lists4) {
      for (const member of part.each(Member)) vec2.push({ kind: PropertyKind.Member, value: member });
    }
    const propertys2 = vec2.all();
    let property: Property | null = null;
    outer: {
      for (let i = propertys2.length - 1; i >= 0; i--) {
        property = propertys2[i];
        break outer;
      }
      for (let i = propertys.length - 1; i >= 0; i--) {
        property = propertys[i];
        break outer;
      }
    }
    if (property === null) return null;
    const whole = withComments(fixer, nodeSpan(propertyNode(first))).to(withComments(fixer, nodeSpan(propertyNode(property))));
    return fixerReplace<Span, Pinned<Buf>>(fixer, whole, this.sortInSource(fixer, declarations, whole));
  }

  /** `sortInSource(allNodes, originalSource).slice(whole.start, whole.end)`. Nothing before `whole` changes. */
  sortInSource(file: File, allNodes: Declarations, whole: Span): Buf {
    // UTF-16 `length` of the text from the start of `whole` to an offset, counted from the previous offset.
    let known: u32 = whole.start;
    let length: u32 = 0;
    const sortable = pinned(new Vec<Sortable>());
    let group: u32 = 0;
    let properties: List<Prop> | null;
    let members: List<Member> | null;
    if (allNodes.kind === DeclarationsKind.Properties) {
      properties = allNodes.value;
      members = null;
    } else {
      const it = allNodes.value;
      properties = null;
      members = it;
    }
    const all: Lasting<List<Prop>[]> = properties !== null ? [properties] : [];
    const lists: Lasting<List<Member>[]> = members !== null ? [members] : [];
    const vec = pinned(new Vec<Property>());
    for (const part of all) {
      for (const prop of part.each(Prop)) vec.push({ kind: PropertyKind.Prop, value: prop });
    }
    for (const part of lists) {
      for (const member of part.each(Member)) vec.push({ kind: PropertyKind.Member, value: member });
    }
    for (const node of vec.all()) {
      if (declarationsIsSpread(node)) {
        group = (group + 1) >>> 0;
        continue;
      }
      const key = getKeyValue(propertyNode(node)) ?? { kind: CowKind.Borrowed, value: letters("undefined") };
      let isOptional2 = this.requiredFirst;
      if (isOptional2) {
        const expr = propertyValue(node);
        isOptional2 = !(expr !== null && isRequiredPropType(expr));
      }
      const rank = this.callbacksLast && isCallbackPropName(cowDeref_U8s(key));
      const range = withComments(file, nodeSpan(propertyNode(node)));
      const offset = range.start;
      const x = offset >= known;
      length = x
        ? (length + wtf8LenUtf16(slice(file, Span.new(known, offset)))) >>> 0
        : Math.max(length - wtf8LenUtf16(slice(file, Span.new(offset, known))), 0);
      known = offset;
      const x2 = length;
      const rangeOffset = range.end;
      const x3 = rangeOffset >= known;
      length = x3
        ? (length + wtf8LenUtf16(slice(file, Span.new(known, rangeOffset)))) >>> 0
        : Math.max(length - wtf8LenUtf16(slice(file, Span.new(rangeOffset, known))), 0);
      known = rangeOffset;
      const units = Span.new(x2, length);
      sortable.push(new Sortable(node, group, [isOptional2, rank], key, range, units));
    }
    const sortedAttributes = pinned(vecOf(sortable.all().slice()));
    // `sorter`
    mergeSortSliceBy(sortedAttributes.all(), (a, b) => {
      const x = a.rank[0];
      const x2 = b.rank[0];
      const x3 = a.rank[1];
      const x4 = b.rank[1];
      const byRank = orderOf(a.group, b.group) || bitOf(x) - bitOf(x2) || bitOf(x3) - bitOf(x4);
      if (byRank === 0 && this.noSortAlphabetically) return 0;
      if (byRank === 0 && this.ignoreCase) return localeCompare(cowDeref_U8s(a.key), cowDeref_U8s(b.key));
      if (byRank === 0) return orderUtf16(cowDeref_U8s(a.key), cowDeref_U8s(b.key));
      return byRank;
    });
    // Last to first, like upstream. The first `;` or `,` found at the end of a declaration becomes the separator
    // for the rest of its group.
    const moved = pinned(roomy<Moved>(sortable.length));
    let separator = NOTHING;
    let group2: u32 | null = null;
    const sortables = sortedAttributes.all();
    for (let i = sortables.length - 1; i >= 0; i--) {
      const sortedAttr = sortables[i];
      if (group2 !== sortedAttr.group) {
        separator = NOTHING;
        group2 = sortedAttr.group;
      }
      const withItsComments = slice(file, sortedAttr.range);
      if (
        separator.length === 0 &&
        withItsComments.length >= 1 &&
        (withItsComments[withItsComments.length - 1] === ch(";") || withItsComments[withItsComments.length - 1] === ch(","))
      ) {
        const lastChar = cut(withItsComments, withItsComments.length - 1);
        separator = lastChar;
      }
      const expr = propertyValue(sortedAttr.node);
      const shape = expr !== null && this.sortShapeProp ? getShapeProperties(expr) : null;
      // This drops the declaration's comments.
      const sortedAttrText: Cow<Bytes, Pinned<Buf>> = shape !== null
        ? { kind: CowKind.Owned, value: this.sortInSource(file, shape, nodeSpan(propertyNode(sortedAttr.node))) }
        : { kind: CowKind.Borrowed, value: withItsComments };
      const isAdded = this.checkTypes && !endsWith(cowDeref_U8s(sortedAttrText), separator);
      moved.push(new Moved(sortedAttrText, isAdded ? separator : OF_TEXT_TABLE));
    }
    const sortables2 = sortable.all();
    const moveds = moved.all();
    const count = Math.min(sortables2.length, moveds.length);
    const replacements = pinned(new Vec<[Sortable, Moved]>());
    replacements.reserve(count);
    for (let i = 0; i < count; i++) replacements.push([sortables2[i], moveds[moveds.length - 1 - i]]);
    const source = pinned(Source.new(whole.start <= file.hir.text.length ? cut(file.hir.text, whole.start) : NOTHING));
    for (const nodes of chunkByList(replacements.all(), (a, b) => a[0].group === b[0].group)) {
      // Split at every boundary in one forward pass first, so each position is only cut once.
      for (const [attr] of nodes) {
        source.moveTo(attr.units.start);
        source.moveTo(attr.units.end);
      }
      for (let i = nodes.length - 1; i >= 0; i--) {
        const [attr, textVal] = nodes[i];
        source.moveTo(attr.units.start);
        source.remove(attr.units.len());
        source.insert(textVal.separator);
        source.insert(cowDeref_U8s(textVal.sortedAttrText));
      }
    }
    const offset = whole.end;
    const x = offset >= known;
    length = x
      ? (length + wtf8LenUtf16(slice(file, Span.new(known, offset)))) >>> 0
      : Math.max(length - wtf8LenUtf16(slice(file, Span.new(offset, known))), 0);
    known = offset;
    source.moveTo(length);
    const sorted = pinned(new Buf());
    for (const piece of source.before.all()) {
      if (piece.kind === PieceKind.Text) {
        const bytes = piece.first;
        sorted.add(bytes);
      } else {
        const half = piece.value;
        pushCodepointWtf8Joined(sorted, half);
      }
    }
    return sorted.moved();
  }
}

const REQUIRED_PROPS_FIRST: Message = Message.new("requiredPropsFirst", "Required prop types must be listed before all other prop types");

const CALLBACK_PROPS_LAST: Message = Message.new("callbackPropsLast", "Callback prop types must be listed after all other prop types");

const PROPS_NOT_SORTED: Message = Message.new("propsNotSorted", "Prop types declarations should be sorted alphabetically");

/** An object literal's `properties` or a type literal's `members`. */
const enum DeclarationsKind {
  Properties,
  Members,
}
type Declarations =
  | { readonly kind: DeclarationsKind.Properties; readonly value: List<Prop> }
  | { readonly kind: DeclarationsKind.Members; readonly value: List<Member> };

/** The result of `getKey`. */
class PropName implements Value {
  constructor(
    /** `String(propName)` */
    readonly string_: Cow<Bytes, Pinned<Buf>>,
    /** Its value in a `<` comparison, if it isn't a string. */
    readonly number: number | null,
  ) {}

  /** `getKey` */
  static new(node: Property): PropName {
    const file = nodeFile(propertyNode(node));
    // `node.key.value`
    const nodeKey = propertyKey(node);
    if (nodeKey !== null) {
      const f = (key: Key): PropName | null => {
        const kind = key.kind;
        let string_: Cow<Bytes, Pinned<Buf>>;
        let number: number | null;
        matched: {
          let value: Name;
          arm: {
            switch (kind.kind) {
              case KeyKindTag.String:
                // A `TemplateLiteral` has no `value`.
                string_ = { kind: CowKind.Borrowed, value: kind.value.bytes() };
                number = null;
                break matched;
              case KeyKindTag.ComputedString: {
                const value = kind.value;
                if (!startsWithText(slice(file, key.innerSpan(file)), "`")) {
                  string_ = { kind: CowKind.Borrowed, value: value.bytes() };
                  number = null;
                  break matched;
                }
                break;
              }
              case KeyKindTag.Number:
                value = kind.value;
                break arm;
              case KeyKindTag.ComputedNumber:
                value = kind.value;
                break arm;
              case KeyKindTag.Computed: {
                const e = kind.value;
                const string_2: Cow<Bytes, Pinned<Buf>> | null = getStaticStringValue(e);
                if (string_2 === null) return null;
                const tag = e.tag();
                let number2: number | null;
                switch (tag) {
                  case ExprTag.String:
                  case ExprTag.Regex:
                    number2 = null;
                    break;
                  case ExprTag.Number:
                  case ExprTag.BigInt:
                    number2 = jsStringToNumber(cowDeref_U8s(string_2));
                    break;
                  case ExprTag.True:
                    number2 = 1;
                    break;
                  default:
                    return null;
                }
                string_ = string_2;
                number = number2;
                break matched;
              }
            }
            return null;
          }
          const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: value.bytes() };
          const string2 = value.bytes();
          string_ = cow;
          number = jsStringToNumber(string2);
        }
        return cowDeref_U8s(string_).length !== 0 && !(number !== null && number === 0) ? new PropName(string_, number) : null;
      };
      let value: PropName | null;
      value = f(nodeKey);
      // Without a key node, `getText` returns the whole file.
      if (value !== null) {
        return value;
      }
    }
    const key: Span | null = getPropertyNameNode(propertyNode(node));
    return new PropName({ kind: CowKind.Borrowed, value: key !== null ? slice(file, key) : file.hir.text }, null);
  }

  /** `String(propName).toLowerCase()` */
  intoLowerCase(): PropName {
    const string2 = this.string_;
    let string_: Cow<Bytes, Pinned<Buf>>;
    if (string2.kind === CowKind.Borrowed) {
      const string3 = string2.value;
      string_ = toLowerCase(string3);
    } else {
      const string3 = string2.value;
      const lowerCase = toLowerCase(string3.bytes());
      const buf: Pinned<Buf> = lowerCase.kind === CowKind.Borrowed ? Buf.of(lowerCase.value) : lowerCase.value;
      string_ = { kind: CowKind.Owned, value: buf };
    }
    return new PropName(string_, null);
  }

  /** `self < other`. A BigInt counts as a number. */
  isLessThan(other: PropName): boolean {
    const number2 = this.number;
    const otherNumber = other.number;
    if (number2 === null && otherNumber === null) return orderUtf16(cowDeref_U8s(this.string_), cowDeref_U8s(other.string_)) === -1;
    return (this.number ?? jsStringToNumber(cowDeref_U8s(this.string_))) < (other.number ?? jsStringToNumber(cowDeref_U8s(other.string_)));
  }
}

/** `prev` or `curr` in `checkSorted`. */
class Checked implements Value {
  constructor(
    readonly node: Property,
    /** Lowercased with `ignoreCase`. */
    readonly name: PropName,
    readonly isRequired: boolean,
    readonly isCallback: boolean,
    /** `callbackPropsLastSeen` */
    readonly isReported: boolean,
  ) {}

  withIsReported(value: boolean): Checked {
    "use inline";
    return new Checked(this.node, this.name, this.isRequired, this.isCallback, /* isReported */ value);
  }

  static new(node: Property, rule: SortPropTypes): Checked {
    const name = PropName.new(node);
    const isRequired = rule.requiredFirst && isSomeAnd(propertyValue(node), expr => isRequiredPropType(expr));
    const isCallback = rule.callbacksLast && isCallbackPropName(cowDeref_U8s(name.string_));
    const ruleName = rule.ignoreCase ? name.intoLowerCase() : name;
    return new Checked(node, ruleName, isRequired, isCallback, /* isReported */ false);
  }
}

/** A non-spread declaration, for `sortInSource`. */
class Sortable implements Value {
  constructor(
    readonly node: Property,
    /** Number of spreads before it. */
    readonly group: u32,
    /** The flags that `sorter` compares before the keys. `false` sorts first. */
    readonly rank: [boolean, boolean],
    /** `String(getKeyValue(node))` */
    readonly key: Cow<Bytes, Pinned<Buf>>,
    /** Its `commentnodeMap` entry: from the first comment before it to the last comment after it .. */
    readonly range: Span,
    /** .. and the same range in UTF-16 code units, relative to the start of the sorted text. */
    readonly units: Span,
  ) {}
}

/** `sortedAttrTextVal` */
class Moved implements Value {
  constructor(
    readonly sortedAttrText: Cow<Bytes, Pinned<Buf>>,
    /** Empty if no separator is added. */
    readonly separator: Bytes,
  ) {}
}

const enum PieceKind {
  /** The bytes and their `length` in UTF-16 code units. */
  Text,
  /** Half of a surrogate pair that an index split. */
  Surrogate,
}
type Piece =
  | { readonly kind: PieceKind.Text; readonly first: Bytes; readonly second: u32 }
  | { readonly kind: PieceKind.Surrogate; readonly value: u16 };

/**
 * Text that's cut and rejoined at JavaScript string indices, the way upstream does with `slice` and `+`. That includes
 * indices that no longer point at what they were computed for. The text is stored as pieces on both sides of a cursor,
 * which sits at the last change.
 */
class Source implements Value {
  constructor(
    readonly before: Inline<Pinned<Vec<Piece>>>,
    /** `before`'s `length`, which is the cursor's index. */
    public at: u32,
    /** The pieces after the cursor, nearest last. */
    readonly after: Inline<Pinned<Vec<Piece>>>,
    /** The text after `after`, not split into pieces yet. */
    public rest: Bytes,
  ) {}

  static new(rest: Bytes): Source {
    "use inline";
    return new Source(/* before */ new Vec<Piece>(), /* at */ 0, /* after */ new Vec<Piece>(), rest);
  }

  /** Takes a piece of at most `units` code units from after the cursor. `None` at the end of the text. */
  take(this: Pinned<Source>, units: u32): Piece | null {
    const piece = this.after.length > 0 ? this.after.pop() : null;
    let bytes: Bytes;
    let length: u32 | null;
    done: {
      if (piece !== null && piece.kind === PieceKind.Text) {
        const pieceBytes = piece.first;
        const pieceLength = piece.second;
        if (pieceLength > units) {
          bytes = pieceBytes;
          length = pieceLength;
          break done;
        }
      }
      if (piece !== null) return piece;
      if (piece === null && this.rest.length === 0) return null;
      const old = this.rest;
      this.rest = NOTHING;
      bytes = old;
      length = null;
    }
    const at = wtf8OffsetOfUtf16Index(bytes, units);
    const taken = cut(bytes, 0, at);
    const others = cut(bytes, at);
    let others2 = others;
    let takenUnits: u32 = wtf8LenUtf16(taken);
    const wtf8CodepointAt2 = wtf8CodepointAt(others2, 0);
    let pair: [u16, u16] | null = null;
    if (wtf8CodepointAt2[0] >= 0x10000 && wtf8CodepointAt2[0] <= 0x10ffff) {
      const [supplementary, size] = wtf8CodepointAt2;
      if (takenUnits < units) {
        others2 = size <= others2.length ? cut(others2, size) : NOTHING;
        pair = encodeSurrogatePair(supplementary);
      }
    }
    const taken2: Piece = { kind: PieceKind.Text, first: taken, second: takenUnits };
    takenUnits = (takenUnits + (pair !== null ? 2 : 0)) >>> 0;
    if (length !== null) {
      this.after.push({ kind: PieceKind.Text, first: others2, second: Math.max(length - takenUnits, 0) });
    } else {
      this.rest = others2;
    }
    const all: Lasting<[u16, u16][]> = pair !== null ? [pair] : [];
    const vec = pinned(new Vec<u16>());
    for (const part of all) {
      for (const item of [part[0], part[1]] as const) {
        vec.push(item);
      }
    }
    const vecAll = vec.all();
    for (let i = vecAll.length - 1; i >= 0; i--) {
      this.after.push({ kind: PieceKind.Surrogate, value: vecAll[i] });
    }
    return taken2;
  }

  /** Moves the cursor to index `to`, or to the end of the text. */
  moveTo(this: Pinned<Source>, to: u32): void {
    while (this.at > to) {
      if (this.before.length === 0) break;
      const piece = this.before.pop();
      this.at = (this.at - pieceUnits(piece)) >>> 0;
      this.after.push(piece);
    }
    while (this.at < to) {
      const piece = this.take((to - this.at) >>> 0);
      if (piece === null) break;
      this.at = (this.at + pieceUnits(piece)) >>> 0;
      this.before.push(piece);
    }
  }

  /** Deletes the first `units` code units after the cursor. */
  remove(this: Pinned<Source>, units: u32): void {
    while (units > 0) {
      const piece = this.take(units);
      if (piece === null) break;
      units = (units - pieceUnits(piece)) >>> 0;
    }
  }

  /** Inserts `bytes` after the cursor. */
  insert(this: Pinned<Source>, bytes: Bytes): void {
    "use inline";
    this.after.push({ kind: PieceKind.Text, first: bytes, second: wtf8LenUtf16(bytes) });
  }
}

/** `typeAnnotations` as it is at the end of the traversal. */
function typeAnnotations(file: File): HashMap<Name, Stmt, typeof OfNameName> {
  const first = pinned(HashMap.default2<Name, Stmt, typeof OfNameName>(OfNameName));
  for (const TypeAlia of file.stmtsOf(StmtTag.TypeAlias)) {
    const statement = Stmt.fromRaw(file, TypeAlia);
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.TypeAlias) continue;
    const alias = kind.value;
    if (alias.ty().tag() !== TypeTag.Object) continue;
    const one = first.findOrInsert(alias.getName().name, statement);
    if (statement.span().start < first.rows.values.room[one].span().start) first.rows.values.room[one] = statement;
  }
  return first.moved();
}

/** `node.parent.right`, for a `node` that isn't a whole optional chain. */
function rightOfParent(node: Expr): Expr | null {
  const parent = node.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) return parent2.right();
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      return kind.expr;
    }
    return null;
  }
  return null;
}

function isCallbackPropName(propName: Bytes): boolean {
  "use inline";
  if (propName.length >= 3 && propName[0] === ch("o") && propName[1] === ch("n") && propName[2] >= ch("A") && propName[2] <= ch("Z"))
    return true;
  return false;
}

/** `isShapeProp(node) && getShapeProperties(node)` */
function getShapeProperties(node: Expr): Declarations | null {
  const kind = node.kind();
  let call: Call;
  if (kind.kind === ExprKindTag.Call && !node.isChainRoot()) {
    call = kind.value;
  } else if (kind.kind === ExprKindTag.New) {
    call = kind.value;
  } else {
    return null;
  }
  let declarations: Declarations | null | undefined;
  if (isMemberCalled(call.callee(), "shape")) {
    const node = call.args().first(Expr);
    declarations = node !== null ? declarationsOf(node) : null;
  } else {
    declarations = undefined;
  }
  if (declarations === undefined) return null;
  return declarations;
}

/** `node`'s entry in `commentnodeMap`. */
function withComments(file: File, node: Span): Span {
  const before = commentsBefore(file, node).next();
  const newStart = before !== null ? before.raw.start : node.start;
  const nextBack = commentsAfter(file, node).nextBack();
  const newEnd = nextBack !== null ? nextBack.raw.end : node.end;
  return Span.new(newStart, newEnd);
}

/** `node.properties` */
function declarationsOf(node: Expr): Declarations | null {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    return { kind: DeclarationsKind.Properties, value: properties };
  }
  return null;
}

function declarationsIsSpread(node: Property): boolean {
  "use inline";
  if (node.kind === PropertyKind.Prop) {
    if (node.value.kind() === PropKind.Spread) return true;
  }
  return false;
}

function pieceUnits(self: Piece): u32 {
  "use inline";
  if (self.kind === PieceKind.Text) {
    return self.second;
  }
  return 1;
}
