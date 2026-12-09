"use dough";
// The container, from webp/riff.rs
import { load16, load32, store32 } from "dough";
import { fail, newBytes, Problem } from "../picture.ts";

const enum Tag {
  Riff = 0x46464952,
  Webp = 0x50424557,
  Vp8x = 0x58385056,
  Vp8 = 0x20385056,
  Vp8l = 0x4c385056,
  Alph = 0x48504c41,
  Iccp = 0x50434349,
}
const enum Flag {
  Profile = 0x20,
  Alpha = 0x10,
  Animation = 0x02,
}
const MOST_IN_CHUNK = 0xffffffff - 9;

function padded(length: usize): usize {
  return length + (length & 1);
}

export class Chunk {
  constructor(
    readonly isLossless: boolean,
    /** It goes on to the end of the file. */
    readonly image: Lasting<Uint8Array>,
    readonly declared: usize,
    readonly alpha: Lasting<Uint8Array> | null,
  ) {}
}

/** The rest of the file may be missing. */
export class Container {
  readonly hasCanvas: boolean;
  readonly width: u32;
  readonly height: u32;
  private readonly flags: u8;
  private readonly declared: usize;
  private readonly chunks: Lasting<Uint8Array>;

  constructor(bytes: Lasting<Uint8Array>) {
    if (bytes.length < 20) fail();
    const length = load32(bytes, 4);
    if (load32(bytes, 0) !== Tag.Riff || load32(bytes, 8) !== Tag.Webp || length < 12 || length > MOST_IN_CHUNK) fail();
    this.hasCanvas = load32(bytes, 12) === Tag.Vp8x && load32(bytes, 16) === 10;
    if (this.hasCanvas && bytes.length < 30) fail();
    this.flags = this.hasCanvas ? bytes[20] : 0;
    this.width = this.hasCanvas ? 1 + (load32(bytes, 24) & 0xffffff) : 0;
    this.height = this.hasCanvas ? 1 + bytes[27] + 256 * load16(bytes, 28) : 0;
    if (this.width * this.height > 0xffffffff) fail();
    this.declared = length - 4;
    this.chunks = bytes.subarray(12);
  }

  get isComplete(): boolean {
    return this.declared <= this.chunks.length;
  }

  get isAnimated(): boolean {
    return (this.flags & Flag.Animation) !== 0;
  }

  /** Null if it is animated or has not come yet */
  image(): Chunk | null {
    if (this.isAnimated) return null;
    let unread = this.chunks.subarray(this.hasCanvas ? 18 : 0), room: int = Math.max(this.declared - (this.hasCanvas ? 18 : 0), 0);
    let alpha: Lasting<Uint8Array> | null = null;
    while (unread.length >= 8) {
      const tag = load32(unread, 0), length = load32(unread, 4), rest = unread.subarray(8), isImage = tag === Tag.Vp8 || tag === Tag.Vp8l;
      if (!this.hasCanvas && !isImage) return new Chunk(unread[0] === 0x2f, unread, unread.length, null);
      const needed = this.hasCanvas ? padded(length) : length;
      if ((room -= 8 + needed) < 0) fail();
      if (isImage) return new Chunk(tag === Tag.Vp8l, rest, length, alpha);
      if (needed > rest.length) return null;
      if (tag === Tag.Alph) alpha = rest.subarray(0, length);
      unread = rest.subarray(needed);
    }
    return null;
  }

  profile(): Lasting<Uint8Array> | null {
    for (let unread = this.chunks.subarray(0, this.declared); (this.flags & Flag.Profile) !== 0 && unread.length >= 8; ) {
      const length = load32(unread, 4);
      if (load32(unread, 0) === Tag.Iccp) return length > 0 && 8 + length <= unread.length ? unread.subarray(8, 8 + length) : null;
      unread = unread.subarray(Math.min(8 + padded(length), unread.length));
    }
    return null;
  }
}

/** What is empty is left out. */
export function wrap(
  width: u32,
  height: u32,
  hasAlpha: boolean,
  isLossless: boolean,
  image: Uint8Array,
  alpha: Uint8Array,
  profile: Uint8Array,
): Uint8Array {
  const canvas = new Uint8Array(profile.length + alpha.length > 0 ? 11 : 0);
  if (canvas.length > 0) {
    canvas[0] = (profile.length > 0 ? Flag.Profile : 0) | (hasAlpha ? Flag.Alpha : 0);
    store32(canvas, 4, width - 1);
    store32(canvas, 7, height - 1);
  }
  const sizeOf = (payload: Uint8Array): int => (payload.length > 0 ? 8 + padded(payload.length) : 0);
  const length = 4 + sizeOf(canvas.subarray(1)) + sizeOf(profile) + sizeOf(alpha) + sizeOf(image);
  if (length > MOST_IN_CHUNK) fail(Problem.EncodeFailed);
  const out = newBytes(8 + length);
  let at = 12;
  const put = (tag: Tag, payload: Uint8Array): void => {
    if (payload.length === 0) return;
    store32(out, at, tag);
    store32(out, at + 4, payload.length >>> 0);
    out.set(payload, at + 8);
    at += sizeOf(payload);
  };
  store32(out, 0, Tag.Riff);
  store32(out, 4, length);
  store32(out, 8, Tag.Webp);
  put(Tag.Vp8x, canvas.subarray(0, 10));
  put(Tag.Iccp, profile);
  put(Tag.Alph, alpha);
  put(isLossless ? Tag.Vp8l : Tag.Vp8, image);
  return out;
}
