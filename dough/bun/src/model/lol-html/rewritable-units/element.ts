"use on demand";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, lower } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { Mutations } from "./mutations.ts";
import { Attribute, AttributeNameErrorKind, ThrownAttributeNameError } from "./tokens/attributes.ts";
import type { EndTag } from "./tokens/end-tag.ts";

export const enum Namespace {
  Html,
  Svg,
  MathML,
}

export class Element implements Value {
  constructor(
    readonly name: Bytes,
    readonly attributes: Inline<Pinned<Vec<Attribute>>>,
    public raw: Bytes | null,
    readonly isSelfClosing: boolean,
    readonly canHaveContent: boolean,
    readonly isRenamed: boolean,
    public removesContent: boolean,
    readonly start: Inline<Pinned<Mutations>>,
    readonly end: Inline<Pinned<Mutations>>,
    readonly handlers: Inline<Pinned<Vec<(a: Pinned<EndTag>) => void>>>,
  ) {}

  find(this: Pinned<Element>, name: string): usize | null {
    "use inline";
    const all = this.attributes.all();
    return positionFrom(0, all.length, i => eqIgnoreAsciiCase(all[i].name, bytesOf(name)));
  }

  hasAttribute(this: Pinned<Element>, name: string): boolean {
    return this.find(name) !== null;
  }

  getAttribute(this: Pinned<Element>, name: string): string | null {
    const x = this.find(name);
    return x !== null ? this.attributes.room[x].getValue() : null;
  }

  setAttribute(this: Pinned<Element>, name: string, value: string): void {
    if (name === "") throw new ThrownAttributeNameError({ kind: AttributeNameErrorKind.Empty });
    const c = forbidden(name, ch("="));
    if (c !== null) throw new ThrownAttributeNameError({ kind: AttributeNameErrorKind.ForbiddenCharacter });
    const buffer = pinned(Buf.ofText(value));
    const bufferValue = buffer.bytes();
    const i = this.find(name);
    if (i !== null) {
      this.attributes.room[i] = new Attribute(this.attributes.room[i].name, bufferValue, null);
    } else {
      const buffer = pinned(mappedBytes(bytesOf(name), lower));
      this.attributes.push(new Attribute(buffer.bytes(), bufferValue, null));
    }
    this.raw = null;
  }

  removeContent(this: Pinned<Element>): void {
    "use inline";
    this.start.after.length = 0;
    this.end.before.length = 0;
    this.removesContent = true;
  }

  remove(this: Pinned<Element>): void {
    this.removeAndKeepContent();
    if (this.canHaveContent) this.removeContent();
  }

  removeAndKeepContent(this: Pinned<Element>): void {
    "use inline";
    this.start.isRemoved = true;
    this.end.isRemoved = this.canHaveContent;
  }

  endTagHandlers(this: Pinned<Element>): Pinned<Vec<(a: Pinned<EndTag>) => void>> | null {
    return this.canHaveContent ? this.handlers : null;
  }

  serialized(this: Pinned<Element>): Buf {
    const out = pinned(concat(letters("<"), this.name));
    for (const it of this.attributes.all()) {
      out.push(ch(" "));
      const raw = it.raw;
      if (raw !== null) {
        out.add(raw);
        continue;
      }
      out.add(it.name);
      out.addShort(0x223dn, 2);
      for (const c of it.value) {
        if (c === ch('"')) out.addShort(0x3b746f757126n, 6);
        else out.push(c);
      }
      out.push(ch('"'));
    }
    out.add(!this.isSelfClosing ? letters(">") : this.attributes.length === 0 ? letters("/>") : letters(" />"));
    return out.moved();
  }
}

function forbidden(name: string, more: u8): u32 | null {
  let found: u8 | null = null;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    let holds: boolean;
    switch (c) {
      case 32:
      case 10:
      case 13:
      case 9:
      case 12:
      case 47:
      case 62:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds || c === more) {
      found = c;
      break;
    }
  }
  return found;
}
