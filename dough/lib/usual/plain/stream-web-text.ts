"use dough";
import { shown, tagged, TransformStream } from "./stream-web-core.ts";

const S = Symbol("state");

export class Pair {
  constructor(transformer) {
    this[S] = new TransformStream(transformer);
  }

  get readable() {
    return this[S].readable;
  }

  get writable() {
    return this[S].writable;
  }
}

export class TextEncoderStream extends Pair {
  constructor() {
    let lead = "";
    const encoder = new TextEncoder();
    super({
      transform(chunk, controller) {
        const text = lead + chunk, last = text.charCodeAt(text.length - 1), isCut = last >= 0xd800 && last < 0xdc00;
        lead = isCut ? text.at(-1) : "";
        if (text.length > lead.length) controller.enqueue(encoder.encode(isCut ? text.slice(0, -1) : text));
      },
      flush: controller => void (lead !== "" && controller.enqueue(encoder.encode(lead))),
    });
  }

  get encoding() {
    return "utf-8";
  }
}

export class TextDecoderStream extends Pair {
  #decoder;

  constructor(label, options) {
    const decoder = new TextDecoder(label, options), hand = (text, controller) => void (text !== "" && controller.enqueue(text));
    super({ transform: (chunk, controller) => hand(decoder.decode(chunk, { stream: true }), controller), flush: controller => hand(decoder.decode(), controller) });
    this.#decoder = decoder;
  }

  get encoding() {
    return this.#decoder.encoding;
  }

  get fatal() {
    return this.#decoder.fatal;
  }

  get ignoreBOM() {
    return this.#decoder.ignoreBOM;
  }
}

tagged(TextEncoderStream, TextDecoderStream);
shown(TextEncoderStream, ({ encoding, readable, writable }) => ({ encoding, readable, writable }));
shown(TextDecoderStream, ({ encoding, fatal, ignoreBOM, readable, writable }) => ({ encoding, fatal, ignoreBOM, readable, writable }));
