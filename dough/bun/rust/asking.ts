"use dough";
"use on demand";
// What a terminal says about itself. From md/ansi_renderer.rs
import { getenv, latin1 } from "dough";
import { isatty } from "node:tty";
import { bytesOf, cut } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { systemPoll } from "./calls.ts";
import { systemRead, systemWrite } from "./system.ts";
import { setRawMode } from "./testing.ts";

/** What has come when it has been silent for `patience` ms, after so many `reads` at most */
function answerTo(question: string, out: i32, reads: int, patience: i32): string {
  const room: Bytes = new Uint8Array(reads === 1 ? 128 : 64);
  let answer = "";
  setRawMode(0, true);
  for (let left = systemWrite(out, bytesOf(question), -1) < 0 ? 0 : reads; left > 0 && answer.length < room.length; left--) {
    const count = systemPoll([0], [1], [0], patience) <= 0 ? -1 : systemRead(0, cut(room, answer.length), -1);
    if (count < 0) break;
    answer += latin1(room.subarray(answer.length, answer.length + count));
    if (answer.includes("\x07") || answer.includes("\x1b\\")) break;
  }
  setRawMode(0, false);
  return answer;
}

function isHex(c: string): boolean {
  return "0123456789abcdef".includes(c.toLowerCase());
}

/** From 0 to 1 */
export function luminanceOfBackground(): number | null {
  const out = isatty(1) ? 1 : 2;
  if (!isatty(0) || !isatty(out) || getenv("TERM")?.toLowerCase() === "dumb") return null;
  const answer = answerTo("\x1b]11;?\x07", out, 4, 60), at = answer.indexOf("rgb:"), parts = answer.slice(at + 4).split("/");
  if (at < 0 || parts.length < 3) return null;
  let sum: number = 0;
  for (const [i, weight] of [0.2126, 0.7152, 0.0722].entries()) {
    let length = 0;
    while (length < parts[i].length && isHex(parts[i][length])) length++;
    if (length === 0 || length > 4) return null;
    sum += (weight * parseInt(parts[i].slice(0, length), 16)) / (16 ** length - 1);
  }
  return sum;
}

export function showsPictures(): boolean {
  if (!isatty(0) || !isatty(1) || getenv("BUN_DISABLE_KITTY_PROBE") != null) return false;
  return answerTo("\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\", 1, 1, 80).includes(";OK\x1b\\");
}
