"use dough";
// What handlers get to see and to change. All text is bytewise.
import { lowered } from "../net/ascii.ts";
import { Queue } from "../net/queue.ts";

const encoder = new TextEncoder();

export const enum Verdict {
  GoOn,
  Wait,
  Stop,
}

export abstract class Handler {
  abstract run(unit: Unit): Verdict;
}

function encoded(content: string, isHtml: boolean): string {
  return isHtml ? content : content.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export class Changes {
  before = "";
  instead = "";
  after = "";
  isRemoved = false;

  get areThere(): boolean {
    return this.isRemoved || this.before !== "" || this.after !== "";
  }
}

export abstract class Unit {
  changes = new Changes();
  /** It cannot be passed on as it has come. */
  isAltered = false;

  abstract writeTo(out: Queue): void;

  addBefore(content: string, isHtml: boolean): void {
    this.changes.before += encoded(content, isHtml);
  }

  addAfter(content: string, isHtml: boolean): void {
    this.changes.after = encoded(content, isHtml) + this.changes.after;
  }

  replace(content: string, isHtml: boolean): void {
    this.remove();
    this.changes.instead = encoded(content, isHtml);
  }

  remove(): void {
    this.changes.isRemoved = true;
  }
}

export class Text extends Unit {
  constructor(
    /** Not bytewise */
    readonly text: string,
    readonly isLast: boolean,
  ) {
    super();
  }

  writeTo(out: Queue): void {
    out.add(encoder.encode(this.text));
  }
}

export class Comment extends Unit {
  constructor(public text: string) {
    super();
  }

  /** What is wrong with it, if anything */
  setText(text: string): string {
    if (text.includes("-->")) return "Comment text shouldn't contain comment closing sequence (`-->`).";
    this.text = text;
    this.isAltered = true;
    return "";
  }

  writeTo(out: Queue): void {
    out.addLatin1("<!--" + this.text + "-->");
  }
}

export class Doctype extends Unit {
  name: string | null = null;
  publicId: string | null = null;
  systemId: string | null = null;

  writeTo(out: Queue): void {}
}

export class DocumentEnd extends Unit {
  writeTo(out: Queue): void {}
}

export class EndTag extends Unit {
  constructor(public name: string) {
    super();
  }

  rename(name: string): void {
    this.name = name;
    this.isAltered = true;
  }

  writeTo(out: Queue): void {
    out.addLatin1("</" + this.name + ">");
  }
}

export class Attribute {
  readonly lower: string;

  /** `raw`: as it was written, or empty */
  constructor(
    readonly name: string,
    readonly value: string,
    readonly raw: string,
  ) {
    this.lower = lowered(name);
  }
}

export const enum Namespace {
  Html,
  Svg,
  MathML,
}

function forbidden(name: string, among: string, where: string): string {
  const found = [...name].find(c => among.includes(c));
  return found === undefined ? "" : "`" + found + "` character is forbidden in the " + where;
}

export class Element extends Unit {
  readonly atEnd = new Changes();
  handlerOfEnd: Handler | null = null;
  isRenamed = false;
  hidesContent = false;

  constructor(
    public name: string,
    readonly attributes: Attribute[],
    readonly namespace: Namespace,
    public isSelfClosing: boolean,
    readonly canHaveContent: boolean,
  ) {
    super();
  }

  /** What is wrong with it, if anything */
  rename(name: string): string {
    const first = lowered(name.slice(0, 1));
    if (name === "") return "Tag name can't be empty.";
    if (first < "a" || first > "z") return "The first character of the tag name should be an ASCII alphabetical character.";
    const flaw = forbidden(name, " \n\r\t\f/>", "tag name");
    if (flaw !== "") return flaw;
    this.name = name;
    this.isRenamed = this.isAltered = true;
    return "";
  }

  private find(name: string): int {
    const lower = lowered(name);
    return this.attributes.findIndex(each => each.lower === lower);
  }

  attribute(name: string): string | null {
    const at = this.find(name);
    return at < 0 || forbidden(name, "=", "") !== "" ? null : this.attributes[at].value;
  }

  /** What is wrong with it, if anything */
  setAttribute(name: string, value: string): string {
    const flaw = name === "" ? "Attribute name can't be empty." : forbidden(name, " \n\r\t\f/>=", "attribute name"), at = this.find(name);
    if (flaw !== "") return flaw;
    if (at < 0) this.attributes.push(new Attribute(lowered(name), value, ""));
    else this.attributes[at] = new Attribute(this.attributes[at].name, value, "");
    this.isAltered = true;
    return "";
  }

  removeAttribute(name: string): void {
    if (this.attribute(name) === null) return;
    this.attributes.splice(this.find(name), 1);
    this.isAltered = true;
  }

  addAfter(content: string, isHtml: boolean): void {
    if (this.canHaveContent) this.atEnd.after = encoded(content, isHtml) + this.atEnd.after;
    else super.addAfter(content, isHtml);
  }

  prepend(content: string, isHtml: boolean): void {
    if (!this.canHaveContent) return;
    this.isSelfClosing = false;
    super.addAfter(content, isHtml);
  }

  append(content: string, isHtml: boolean): void {
    if (!this.canHaveContent) return;
    this.isSelfClosing = false;
    this.atEnd.before += encoded(content, isHtml);
  }

  private removeContent(): void {
    this.changes.after = this.atEnd.before = "";
    this.hidesContent = true;
  }

  setContent(content: string, isHtml: boolean): void {
    if (!this.canHaveContent) return;
    this.removeContent();
    this.prepend(content, isHtml);
  }

  remove(): void {
    this.removeTags();
    if (this.canHaveContent) this.removeContent();
  }

  removeTags(): void {
    this.changes.isRemoved = true;
    this.atEnd.isRemoved = this.canHaveContent;
  }

  writeTo(out: Queue): void {
    out.addLatin1("<" + this.name);
    for (const { name, value, raw } of this.attributes) out.addLatin1(" " + (raw || name + '="' + value.replaceAll('"', "&quot;") + '"'));
    out.addLatin1(!this.isSelfClosing ? ">" : this.attributes.length === 0 ? "/>" : " />");
  }
}
