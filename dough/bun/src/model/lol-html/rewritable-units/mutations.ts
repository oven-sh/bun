"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";

export const enum ContentType {
  Html,
  Text,
}

export class Mutations implements Value {
  constructor(
    readonly before: Inline<Pinned<Buf>>,
    readonly instead: Inline<Pinned<Buf>>,
    readonly after: Inline<Pinned<Buf>>,
    public isRemoved: boolean,
  ) {}

  become(this: Pinned<Mutations>, other: Mutations): void {
    this.before.become(other.before);
    this.instead.become(other.instead);
    this.after.become(other.after);
    this.isRemoved = other.isRemoved;
  }

  moved(): Mutations {
    return new Mutations(this.before.moved(), this.instead.moved(), this.after.moved(), this.isRemoved);
  }

  static default(): Mutations {
    "use inline";
    return new Mutations(/* before */ new Buf(), /* instead */ new Buf(), /* after */ new Buf(), /* isRemoved */ false);
  }

  addBefore(this: Pinned<Mutations>, content: string, how: ContentType): void {
    "use inline";
    this.before.add(encoded(content, how).bytes());
  }
}

function encoded(content: string, how: ContentType): Buf {
  const out = pinned(new Buf(content.length));
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i);
    if (how === ContentType.Text && c === ch("<")) out.addShort(0x3b746c26n, 4);
    else if (how === ContentType.Text && c === ch(">")) out.addShort(0x3b746726n, 4);
    else if (how === ContentType.Text && c === ch("&")) out.addShort(0x3b706d6126n, 5);
    else out.push(c);
  }
  return out.moved();
}
