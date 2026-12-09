"use dough";
"use on demand";
// Passes HTML on, and lets handlers change what they ask for
import { latin1, validUtf8 } from "dough";
import { lowered } from "../net/ascii.ts";
import { Queue } from "../net/queue.ts";
import { isBlank } from "./css.ts";
import { Lexer, Piece, State } from "./lexer.ts";
import { Selector, Step, Subject } from "./selectors.ts";
import { Tag, tagAt, Trait } from "./tags.ts";
import { Attribute, Comment, Doctype, DocumentEnd, Element, EndTag, Handler, Namespace, Text, Unit, Verdict } from "./units.ts";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export class Interest {
  element: Handler | null = null;
  comments: Handler | null = null;
  text: Handler | null = null;
  doctype: Handler | null = null;
  end: Handler | null = null;

  /** Null: in the whole document */
  constructor(readonly selector: Selector | null) {}
}

/** A step that is yet to be taken, for the interest with that number */
class Hope {
  constructor(
    readonly step: Step,
    readonly of: int,
  ) {}
}

class Hopes {
  constructor(readonly all: Hope[]) {}
}
const NO_HOPES = new Hopes([]);

class Open {
  children: int = 0;
  byType: Map<string, int> | null = null;
  forChildren: Hopes = NO_HOPES;
  matched: int[] | null = null;
  /** If something has to be done at its end */
  element: Element | null = null;

  constructor(
    readonly tag: Tag,
    public forAllInside: Hopes,
  ) {}
}

class Candidate extends Subject {
  constructor(
    tag: string,
    isHtml: boolean,
    private readonly parent: Open,
    private readonly from: Rewriter,
  ) {
    super(tag, isHtml);
  }

  attribute(name: string): string | null {
    return this.from.attribute(name);
  }

  place(isOfType: boolean): int {
    return isOfType ? (this.parent.byType?.get(this.tag) ?? 0) : this.parent.children;
  }
}

/** How many bytes at the end begin a character that is not complete */
function unfinished(s: Uint8Array): usize {
  for (let back = 1; back <= 3 && back <= s.length; back++) {
    const c = s[s.length - back];
    if (c < 0x80 || c > 0xf4 || c === 0xc0 || c === 0xc1) return 0;
    if (c < 0xc0) continue;
    const second = back > 1 ? s[s.length - back + 1] : c === 0xe0 || c === 0xf0 ? 0xa0 : 0x80;
    const fits = c === 0xe0 ? second >= 0xa0 : c === 0xed ? second < 0xa0 : c === 0xf0 ? second >= 0x90 : c !== 0xf4 || second < 0x90;
    return fits && back < (c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4) ? back : 0;
  }
  return 0;
}

function doctypeIn(text: string): Doctype {
  const made = new Doctype();
  let at = 0;
  const skip = (blanks: boolean): int => {
    while (at < text.length && isBlank(text[at]) === blanks) at++;
    return at;
  };
  const quoted = (): string | null => {
    const quote = text.slice(skip(true), at + 1), start = at + 1;
    if (quote !== '"' && quote !== "'") return null;
    at = text.includes(quote, start) ? text.indexOf(quote, start) + 1 : text.length + 1;
    return text.slice(start, at - 1);
  };
  made.name = lowered(text.slice(skip(true), skip(false))) || null;
  const word = lowered(text.slice(skip(true), (at += 6)));
  if (word === "public") made.publicId = quoted();
  if (word === "system" || made.publicId !== null) made.systemId = quoted();
  return made;
}

export class Rewriter {
  readonly out = new Queue();
  private readonly input = new Queue();
  private readonly lexer = new Lexer();
  /** Where the piece begins. What is before it has yet to be passed on. */
  private at: usize = 0;
  private readonly interests: Interest[];
  private readonly open: Open[];
  private readonly namespaces: Namespace[] = [Namespace.Html];
  /** In how many of the open elements each interest has been aroused */
  private readonly aroused: int[];
  private readonly countsTypes: boolean;
  private textWatchers: int = 0;
  private hidden: int = 0;
  private isInText = false;
  /** Of a character that has yet to be completed */
  private readonly begun = new Queue();
  private unit: Unit | null = null;
  /** The last comes first. */
  private readonly due: (Handler | Element)[] = [];
  private entered: Open | null = null;
  private isOver = false;

  /** Those with a selector come first. */
  constructor(interests: Interest[]) {
    this.interests = interests.slice();
    const hopes = interests.flatMap((each, i) => each.selector?.steps.map(step => new Hope(step, i)) ?? []);
    this.open = [new Open(new Tag(""), new Hopes(hopes))];
    this.aroused = interests.map(each => (each.selector === null ? 1 : 0));
    this.countsTypes = interests.some(each => each.selector?.countsTypes === true);
    for (const each of interests) if (each.selector === null && each.text !== null) this.textWatchers++;
  }

  get hasGap(): boolean {
    return this.out.hasGap || this.input.hasGap;
  }

  write(bytes: Uint8Array): Verdict {
    this.input.add(bytes);
    return this.proceed();
  }

  end(): Verdict {
    this.lexer.isLast = true;
    return this.proceed();
  }

  proceed(): Verdict {
    while (this.unit !== null || this.advance()) {
      for (let next = this.due.pop(); next !== undefined; next = this.due.pop()) {
        const verdict = next instanceof Element ? this.carryOver(next) : next.run(this.unit!);
        if (verdict !== Verdict.GoOn) return this.passOn(), verdict;
      }
      this.finish(this.unit!);
    }
    this.passOn();
    return Verdict.GoOn;
  }

  // ── output ──

  private passOn(): void {
    if (this.hidden === 0) this.out.add(this.input.waiting().subarray(0, this.at));
    this.input.drop(this.at);
    this.at = 0;
  }

  private hide(by: int): void {
    this.passOn();
    this.hidden += by;
  }

  private rewrite(unit: Unit): void {
    const { changes } = unit, { out } = this, { length } = this.lexer;
    this.passOn();
    if (this.hidden === 0 || unit instanceof DocumentEnd) {
      out.addLatin1(changes.before);
      if (changes.isRemoved) out.addLatin1(changes.instead);
      else if (unit.isAltered) unit.writeTo(out);
      else out.add(this.input.waiting().subarray(0, length));
      out.addLatin1(changes.after);
    }
    this.input.drop(length);
  }

  private finish(unit: Unit): void {
    this.unit = null;
    if (unit.isAltered || unit.changes.areThere) this.rewrite(unit);
    else this.at += this.lexer.length;
    const entered = this.entered;
    this.entered = null;
    if (entered !== null && unit instanceof Element) this.settleIn(entered, unit);
  }

  // ── pieces ──

  private part(from: usize, to: usize): string {
    return latin1(this.input.waiting().subarray(this.at + from, this.at + to));
  }

  attribute(name: string): string | null {
    const all = this.lexer.attributes, wanted = new Tag(name), s = this.input.waiting().subarray(this.at);
    for (let i = 0; i + 4 < all.length; i += 5) if (wanted.isSpelled(s, all[i], all[i + 1])) return latin1(s.subarray(all[i + 2], all[i + 3]));
    return null;
  }

  private attributes(): Attribute[] {
    const all = this.lexer.attributes, made: Attribute[] = [];
    for (let i = 0; i + 4 < all.length; i += 5) made.push(new Attribute(this.part(all[i], all[i + 1]), this.part(all[i + 2], all[i + 3]), this.part(all[i], all[i + 4])));
    return made;
  }

  /** Whether there is somebody */
  private call(pick: (of: Interest) => Handler | null): boolean {
    for (let i = this.interests.length - 1; i >= 0; i--) {
      const handler = this.aroused[i] > 0 ? pick(this.interests[i]) : null;
      if (handler !== null) this.due.push(handler);
    }
    return this.due.length > 0;
  }

  private text(isLast: boolean): void {
    const { begun } = this, wasBegun = begun.length > 0;
    begun.add(this.input.waiting().subarray(this.at, this.at + this.lexer.length));
    const all = begun.take(), whole = all.length - (isLast ? 0 : unfinished(all));
    begun.add(all.subarray(whole));
    const valid = validUtf8(all.subarray(0, whole)), unit = new Text(valid ?? decoder.decode(all.subarray(0, whole)), isLast);
    unit.isAltered = wasBegun || whole < all.length || valid === null;
    this.isInText = !isLast;
    if (whole > 0 || isLast) this.call(of => of.text);
    this.unit = unit;
  }

  /** Whether there is a unit */
  private advance(): boolean {
    const { lexer } = this;
    while (this.unit === null && !this.isOver) {
      const piece = this.held ?? lexer.next(this.input.waiting().subarray(this.at));
      if (piece === Piece.Unknown) return false;
      if (this.isInText && piece !== Piece.Text) this.endText(piece);
      else this.take(piece);
    }
    return this.unit !== null;
  }

  /** What has come after text, while the end of that is told */
  private held: Piece | null = null;
  private heldLength: usize = 0;

  private endText(before: Piece): void {
    this.held = before;
    this.heldLength = this.lexer.length;
    this.lexer.length = 0;
    this.text(true);
  }

  private take(piece: Piece): void {
    const { lexer } = this;
    if (this.held !== null) lexer.length = this.heldLength;
    this.held = null;
    if (piece === Piece.StartTag) this.startTag();
    if (piece === Piece.StartTag && lexer.lacksValue && this.readsMoreThanTags) lexer.state = State.Data;
    else if (piece === Piece.EndTag) this.endTag();
    else if (piece === Piece.Text && this.textWatchers > 0) this.text(false);
    else if (piece === Piece.Comment && this.call(of => of.comments)) this.unit = new Comment(this.part(lexer.from, lexer.to));
    else if (piece === Piece.Doctype && this.call(of => of.doctype)) this.unit = doctypeIn(this.part(lexer.from, lexer.to));
    else if (piece === Piece.End) this.endDocument();
    if (this.unit === null) this.at += lexer.length;
  }

  private get readsMoreThanTags(): boolean {
    return this.interests.some((each, i) => this.aroused[i] > 0 && (each.text ?? each.comments ?? each.doctype) !== null);
  }

  private endDocument(): void {
    this.isOver = true;
    this.lexer.length = 0;
    this.call(of => of.end);
    this.due.reverse();
    this.unit = new DocumentEnd();
  }

  // ── tags ──

  private get namespace(): Namespace {
    return this.namespaces[this.namespaces.length - 1];
  }

  private holdsHtml(tag: Tag): boolean {
    if (this.namespace === Namespace.Svg) return tag.is(Trait.HtmlInSvg);
    if (tag.name !== "annotation-xml") return tag.is(Trait.HtmlInMath);
    return ["text/html", "application/xhtml+xml"].includes(lowered(this.attribute("encoding") ?? ""));
  }

  private foresee(tag: Tag): void {
    const { lexer, namespaces } = this, { name } = tag;
    if (namespaces.length === 1 && !tag.is(Trait.Switches)) return;
    if (name === "svg" || name === "math") {
      namespaces.push(name === "svg" ? Namespace.Svg : Namespace.MathML);
    } else if (this.namespace === Namespace.Html) {
      lexer.closer = name;
      lexer.state = tag.is(Trait.Raw) ? State.Raw : name === "script" ? State.Script : name === "plaintext" ? State.Plain : State.Data;
    } else if (tag.is(Trait.LeavesForeign) || (name === "font" && ["color", "face", "size"].some(each => this.attribute(each) !== null))) {
      namespaces.pop();
    } else if (!lexer.isSelfClosing && this.holdsHtml(tag)) {
      namespaces.push(Namespace.Html);
    }
    lexer.allowsCData = this.namespace !== Namespace.Html;
  }

  private tryOut(hopes: Hopes, it: Candidate, into: Open): void {
    for (const { step, of } of hopes.all) {
      if (!step.fits(it)) continue;
      const next = step.next;
      if (next === null) {
        if (into.matched?.includes(of) !== true) (into.matched ??= []).push(of);
      } else if (step.wantsChild) {
        into.forChildren = new Hopes([...into.forChildren.all, new Hope(next, of)]);
      } else if (!into.forAllInside.all.some(each => each.step === next && each.of === of)) {
        into.forAllInside = new Hopes([...into.forAllInside.all, new Hope(next, of)]);
      }
    }
  }

  private startTag(): void {
    const { lexer } = this, tag = tagAt(this.input.waiting(), this.at + lexer.from, this.at + lexer.to);
    this.foresee(tag);
    const parent = this.open[this.open.length - 1], { namespace } = this;
    if (parent.forAllInside.all.length === 0) return;
    parent.children++;
    if (this.countsTypes) (parent.byType ??= new Map<string, int>()).set(tag.name, (parent.byType?.get(tag.name) ?? 0) + 1);
    const made = new Open(tag, parent.forAllInside), it = new Candidate(tag.name, namespace === Namespace.Html, parent, this);
    this.tryOut(parent.forAllInside, it, made);
    this.tryOut(parent.forChildren, it, made);
    const canHaveContent = namespace === Namespace.Html ? !tag.is(Trait.Void) : !lexer.isSelfClosing;
    for (let i = this.interests.length - 1; i >= 0 && made.matched !== null; i--) {
      const handler = this.interests[i].element;
      if (handler !== null && made.matched?.includes(i) === true) this.due.push(handler);
    }
    if (this.due.length > 0) this.unit = new Element(this.part(lexer.from, lexer.to), this.attributes(), namespace, lexer.isSelfClosing, canHaveContent);
    if (this.unit !== null) this.unit.changes.isRemoved = this.hidden > 0;
    if (!canHaveContent) return;
    this.open.push(made);
    this.arouse(made, 1);
    if (this.unit !== null) this.entered = made;
  }

  private arouse(by: Open, count: int): void {
    for (const i of by.matched ?? []) {
      this.aroused[i] += count;
      if (this.interests[i].text !== null) this.textWatchers += count;
    }
  }

  private settleIn(open: Open, element: Element): void {
    if (element.isRenamed || element.hidesContent || element.atEnd.areThere || element.handlerOfEnd !== null) open.element = element;
    if (element.hidesContent) this.hide(1);
  }

  private carryOver(from: Element): Verdict {
    const tag = this.unit;
    if (tag instanceof EndTag && from.isRenamed) tag.rename(from.name);
    if (tag instanceof EndTag && from.atEnd.areThere) tag.changes = from.atEnd;
    return Verdict.GoOn;
  }

  private leaves(tag: Tag): boolean {
    const { name } = tag, { namespace } = this, around = this.namespaces.at(-2);
    if (namespace !== Namespace.Html) return name === "p" || name === "br" || name === (namespace === Namespace.Svg ? "svg" : "math");
    return around === Namespace.Svg ? tag.is(Trait.HtmlInSvg) : around === Namespace.MathML && (tag.is(Trait.HtmlInMath) || name === "annotation-xml");
  }

  private endTag(): void {
    const { lexer, open } = this, tag = tagAt(this.input.waiting(), this.at + lexer.from, this.at + lexer.to);
    if (this.namespaces.length > 1 && this.leaves(tag)) this.namespaces.pop();
    lexer.allowsCData = this.namespace !== Namespace.Html;
    let from = open.length - 1;
    while (from > 0 && open[from].tag !== tag && open[from].tag.name !== tag.name) from--;
    if (from === 0) return;
    for (let i = from; i < open.length; i++) {
      const each = open[i], { element } = each;
      this.arouse(each, -1);
      if (element === null) continue;
      if (element.hidesContent) this.hide(-1);
      const handler = element.handlerOfEnd;
      if (handler !== null) this.due.push(handler);
      this.due.push(element);
    }
    open.length = from;
    if (this.due.length > 0) this.unit = new EndTag(this.part(lexer.from, lexer.to));
  }
}
