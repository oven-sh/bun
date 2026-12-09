"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { emptyLine, ifGroupBreaks } from "../ir/builders.ts";
import type { GroupId } from "../ir/element.ts";
import { type FormatFmt, type IrFormatterFormatter, formatFmt, write } from "../ir/formatter.ts";
import { patPropFmt } from "./format.ts";
import type { FormatTSSignature } from "./print/ts-types.ts";
import { TrailingSeparator, flavorIsOxfmt } from "../options.ts";
import { EnumMember, Prop, TypeParam } from "../../lint/ast/decl.ts";
import type { Iter } from "../../lint/ast/index.ts";
import { PatProp } from "../../lint/ast/pat.ts";
import { VarDecl } from "../../lint/ast/stmt.ts";
import type { File } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";

/** oxfmt doesn't see an empty line in `a: 1\n\n, b: 2`. */
export function lineBreakSearchStopsAtComma(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Writes nodes with a separator between them, or an empty line where the source has one. */
export class JoinNodesBuilder<Separator extends { fmt(f: Pinned<IrFormatterFormatter>): void }> implements Value {
  constructor(
    readonly separator: Separator,
    public fmt: Pinned<IrFormatterFormatter>,
    public hasElements: boolean,
  ) {}

  static new<Separator extends { fmt(f: Pinned<IrFormatterFormatter>): void }>(
    separator: Separator,
    fmt: Pinned<IrFormatterFormatter>,
  ): JoinNodesBuilder<Separator> {
    return new JoinNodesBuilder<Separator>(separator, fmt, false);
  }

  /** `span` is the span of the node that `content` writes. */
  entry<U extends FormatFmt>(this: Pinned<JoinNodesBuilder<Separator>>, span: Span, content: U): void {
    this.separatorNoEntry(span);
    this.hasElements = true;
    formatFmt(content, this.fmt);
  }

  /** `JoinNodesBuilder.entry`, with an empty line before it. */
  entryAfterEmptyLine(this: Pinned<JoinNodesBuilder<Separator>>, content: FormatTSSignature): void {
    "use inline";
    if (this.hasElements) emptyLine().fmt(this.fmt);
    this.hasElements = true;
    content.fmt(this.fmt);
  }

  /** `JoinNodesBuilder.entry`, but without keeping an empty line before it. */
  entryWithoutEmptyLine(this: Pinned<JoinNodesBuilder<Separator>>, content: FormatTSSignature): void {
    "use inline";
    if (this.hasElements) this.separator.fmt(this.fmt);
    this.hasElements = true;
    content.fmt(this.fmt);
  }

  separatorNoEntry(this: Pinned<JoinNodesBuilder<Separator>>, span: Span): void {
    "use inline";
    if (this.hasElements) {
      if (this.hasLinesBefore(span)) {
        emptyLine().fmt(this.fmt);
        return;
      }
      this.separator.fmt(this.fmt);
    }
  }

  entriesWithTrailingSeparator<F, U extends { copy(): U }, V extends { span(): Span } & FormatFmt>(
    this: Pinned<JoinNodesBuilder<Separator>>,
    entries: U,
    separator: string,
    trailingSeparator: TrailingSeparator,
    next: (formatSeparatedIter: Pinned<FormatSeparatedIter2<U, F>>) => V | null,
  ): Pinned<JoinNodesBuilder<Separator>> {
    const iterator = pinned(FormatSeparatedIter2.new<U, F>(entries, separator).withTrailingSeparator(trailingSeparator));
    for (let content = next(iterator); content !== null; content = next(iterator)) this.entry(content.span(), content);
    return this;
  }

  /** True if there's an empty line before the node at `span`. */
  hasLinesBefore(this: Pinned<JoinNodesBuilder<Separator>>, span: Span): boolean {
    return this.fmt.linesBefore(span) > 1;
  }
}

/** An element of a list and the separator after it. */
export class FormatSeparatedElement<E extends FormatFmt> implements Value {
  constructor(
    readonly element: E,
    readonly isLast: boolean,
    readonly separator: string,
    readonly options: FormatSeparatedOptions,
  ) {}

  span<E extends { span(): Span } & FormatFmt>(this: FormatSeparatedElement<E>): Span {
    return this.element.span();
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    formatFmt(this.element, f);
    if (!this.isLast) {
      write(f, this.separator);
      return;
    }
    switch (this.options.trailingSeparator) {
      case TrailingSeparator.Allowed:
        ifGroupBreaks(this.separator).withWithGroupId(this.options.groupId).fmt(f);
        return;
      case TrailingSeparator.Mandatory:
        write(f, this.separator);
        return;
      default:
        return;
    }
  }
}

/** An element of a list and the separator after it. */
export class FormatSeparatedElementPatPatProp implements Value {
  constructor(
    readonly element: PatProp,
    readonly isLast: boolean,
    readonly separator: string,
    readonly options: FormatSeparatedOptions,
  ) {}

  span(): Span {
    return this.element.span();
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    patPropFmt(this.element, f);
    if (!this.isLast) {
      write(f, this.separator);
      return;
    }
    switch (this.options.trailingSeparator) {
      case TrailingSeparator.Allowed:
        ifGroupBreaks(this.separator).withWithGroupId(this.options.groupId).fmt(f);
        return;
      case TrailingSeparator.Mandatory:
        write(f, this.separator);
        return;
      default:
        return;
    }
  }
}

export class FormatSeparatedIter2<I extends { copy(): I }, E> implements Value {
  constructor(
    public next: E | null,
    readonly inner: Inline<I>,
    readonly separator: string,
    public options: FormatSeparatedOptions,
  ) {}

  moved(): FormatSeparatedIter2<I, E> {
    return new FormatSeparatedIter2<I, E>(this.next, this.inner.copy(), this.separator, this.options);
  }

  static new<I extends { copy(): I }, E>(inner: I, separator: string): FormatSeparatedIter2<I, E> {
    "use inline";
    return new FormatSeparatedIter2<I, E>(/* next */ null, inner.copy(), separator, FormatSeparatedOptions.default());
  }

  withTrailingSeparator(this: Pinned<FormatSeparatedIter2<I, E>>, separator: TrailingSeparator): FormatSeparatedIter2<I, E> {
    "use inline";
    this.options = this.options.withTrailingSeparator(separator);
    return this.moved();
  }

  /** Sets the group that decides whether an allowed trailing separator is written. Defaults to the enclosing group. */
  withGroupId(this: Pinned<FormatSeparatedIter2<I, E>>, groupId: GroupId | null): FormatSeparatedIter2<I, E> {
    "use inline";
    this.options = this.options.withGroupId(groupId);
    return this.moved();
  }

  iteratorNext<
    I extends { next(more: TClass): E | null; copy(): I },
    E extends FormatFmt,
    TClass extends { fromRaw(file: File, id: u32): E },
  >(this: Pinned<FormatSeparatedIter2<I, E>>, classOfT: TClass): FormatSeparatedElement<E> | null {
    const old = this.next;
    this.next = null as E | null;
    const element = old !== null ? old : this.inner.next(classOfT);
    if (element === null) return null;
    this.next = this.inner.next(classOfT);
    return new FormatSeparatedElement<E>(element, /* isLast */ this.next === null, this.separator, this.options);
  }

  iteratorNext_2(this: Pinned<FormatSeparatedIter2<Pinned<Iter<PatProp>>, PatProp>>): FormatSeparatedElementPatPatProp | null {
    const old = this.next;
    this.next = null as PatProp | null;
    const element = old !== null ? old : this.inner.next(PatProp);
    if (element === null) return null;
    this.next = this.inner.next(PatProp);
    return new FormatSeparatedElementPatPatProp(element, /* isLast */ this.next === null, this.separator, this.options);
  }
}

export class FormatSeparatedIter<I extends Lasting<E[]>, E> implements Value {
  constructor(
    public next: E | null,
    public inner: I,
    readonly separator: string,
    public options: FormatSeparatedOptions,
  ) {}

  moved(): FormatSeparatedIter<I, E> {
    return new FormatSeparatedIter<I, E>(this.next, this.inner, this.separator, this.options);
  }

  withTrailingSeparator(this: Pinned<FormatSeparatedIter<I, E>>, separator: TrailingSeparator): FormatSeparatedIter<I, E> {
    "use inline";
    this.options = this.options.withTrailingSeparator(separator);
    return this.moved();
  }

  iteratorNext<E extends FormatFmt>(this: Pinned<FormatSeparatedIter<Lasting<E[]>, E>>): FormatSeparatedElement<E> | null {
    const old = this.next;
    this.next = null as E | null;
    let element: E | null;
    if (old !== null) {
      element = old;
    } else {
      const left = this.inner;
      if (left.length > 0) this.inner = subarray(left, 1);
      element = left.length > 0 ? left[0] : null;
    }
    if (element === null) return null;
    const left = this.inner;
    if (left.length > 0) this.inner = subarray(left, 1);
    this.next = left.length > 0 ? left[0] : null;
    return new FormatSeparatedElement<E>(element, /* isLast */ this.next === null, this.separator, this.options);
  }
}

export class FormatSeparatedOptions implements Value {
  constructor(
    readonly trailingSeparator: TrailingSeparator,
    readonly groupId: GroupId | null,
  ) {}

  withTrailingSeparator(value: TrailingSeparator): FormatSeparatedOptions {
    "use inline";
    return new FormatSeparatedOptions(value, this.groupId);
  }

  withGroupId(value: GroupId | null): FormatSeparatedOptions {
    "use inline";
    return new FormatSeparatedOptions(this.trailingSeparator, value);
  }

  static default(): FormatSeparatedOptions {
    return new FormatSeparatedOptions(TrailingSeparator.Allowed, null);
  }
}

export function formatSeparatedIterNext_AstListIterStmtVarDeclStmtVarDecl(
  formatSeparatedIter: Pinned<FormatSeparatedIter2<Pinned<Iter<VarDecl>>, VarDecl>>,
): FormatSeparatedElement<VarDecl> | null {
  "use inline";
  return formatSeparatedIter.iteratorNext<Pinned<Iter<VarDecl>>, VarDecl, typeof VarDecl>(VarDecl);
}

export function formatSeparatedIterNext_AstListIterDeclTypeParamDeclTypeParam(
  formatSeparatedIter: Pinned<FormatSeparatedIter2<Pinned<Iter<TypeParam>>, TypeParam>>,
): FormatSeparatedElement<TypeParam> | null {
  "use inline";
  return formatSeparatedIter.iteratorNext<Pinned<Iter<TypeParam>>, TypeParam, typeof TypeParam>(TypeParam);
}

export function formatSeparatedIterNext_AstListIterDeclPropDeclProp(
  formatSeparatedIter: Pinned<FormatSeparatedIter2<Pinned<Iter<Prop>>, Prop>>,
): FormatSeparatedElement<Prop> | null {
  "use inline";
  return formatSeparatedIter.iteratorNext<Pinned<Iter<Prop>>, Prop, typeof Prop>(Prop);
}

export function formatSeparatedIterNext_AstListIterDeclEnumMemberDeclEnumMember(
  formatSeparatedIter: Pinned<FormatSeparatedIter2<Pinned<Iter<EnumMember>>, EnumMember>>,
): FormatSeparatedElement<EnumMember> | null {
  "use inline";
  return formatSeparatedIter.iteratorNext<Pinned<Iter<EnumMember>>, EnumMember, typeof EnumMember>(EnumMember);
}
