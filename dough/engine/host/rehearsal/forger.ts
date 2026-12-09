"use dough";
"use on demand";
// A program that checks a token compares its signature with the right one.
import { base64 } from "../../../bun/websocket/handshake.ts";
import { bytesOf } from "./actors.ts";
import { Slot } from "./clues.ts";
import { How, Lines } from "./lines.ts";

function encoded(text: string): string {
  return base64(bytesOf(text).bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const HEADER = encoded('{"alg":"HS256","typ":"JWT"}');

export class Forger {
  private readonly claims = new Slot();
  private signature = new Slot();
  private signed = "";
  /** The signature is decoded before it is compared. */
  private isDecoded = true;
  private misses = 0;
  /** The last token has the signature that was asked for. */
  isSigned = false;

  constructor(private readonly lines: Lines) {
    for (const name of ["exp", "iat", "nbf"]) this.claims.member(name).type = "function";
    this.claims.member("sub");
  }

  get isHopeless(): boolean {
    return this.misses > 3;
  }

  next(how: How): string {
    const right = this.signature.last;
    this.isSigned = !this.isSigned && right !== "";
    if (this.isSigned) return this.signed + "." + (this.isDecoded ? encoded(right) : right);
    if (right === "") this.isDecoded = (this.misses++ & 1) === 1;
    else this.misses = 0;
    this.signature = new Slot();
    this.signed = HEADER + "." + encoded('{"iat":1700000000,"exp":2500000000,' + this.lines.document(this.claims, how).slice(1));
    return this.signed + "." + (this.isDecoded ? encoded(this.signature.mark.padEnd(32, "A")) : this.signature.mark.padEnd(43, "A"));
  }
}
