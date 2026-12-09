"use dough";
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { DecoderObject } from "../../web/encoding.ts";
import { isBinary, newUint8Array, utf8 } from "../net/shared.ts";
import { bytesOf, invalidArgument } from "../system.ts";
import { outcomeOf } from "./shared.ts";
import { Transformer, TransformObject } from "./transform.ts";

const NOTHING = new Uint8Array(0);

export class TextEncoding extends Transformer {
  /** The first half of a pair */
  private half = "";

  private encode(chunk: JS, stream: TransformObject): void {
    const text = E.concat(this.half, E.toStr(chunk));
    const isCut = text.length > 0 && (text.charCodeAt(text.length - 1) & 0xfc00) === 0xd800;
    this.half = isCut ? text.slice(-1) : "";
    if (text.length > this.half.length) stream.enqueue(newUint8Array(utf8(isCut ? text.slice(0, -1) : text)));
  }

  transform(chunk: JS, stream: TransformObject): JSPromise | null {
    return outcomeOf(() => void this.encode(chunk, stream));
  }

  flush(stream: TransformObject): JSPromise | null {
    return outcomeOf(() => (this.half === "" ? undefined : void stream.enqueue(newUint8Array(utf8(this.half)))));
  }
}

export class TextDecoding extends Transformer {
  constructor(readonly decoder: DecoderObject) {
    super();
  }

  private decode(bytes: Uint8Array, goesOn: boolean): string {
    if (bytes.length >= E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
    return this.decoder.decode(bytes, goesOn);
  }

  transform(chunk: JS, stream: TransformObject): JSPromise | null {
    return outcomeOf(() => {
      if (!isBinary(chunk)) invalidArgument("chunk", "of type BufferSource", chunk);
      const text = this.decode(bytesOf(chunk, ""), true);
      return text === "" ? undefined : void stream.enqueue(text);
    });
  }

  flush(stream: TransformObject): JSPromise | null {
    return outcomeOf(() => {
      const text = this.decode(NOTHING, false);
      return text === "" ? undefined : void stream.enqueue(text);
    });
  }
}
