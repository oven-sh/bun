"use dough";
import * as raw from "node:io/raw";
import { setRaw } from "node:io/terminal";
import { ReadStream } from "./fs-streams.ts";

export const stdin = new ReadStream(null, { fd: 0 });

let waiting, isHeld = true, isPaused = false;
const heed = () => void (waiting && (waiting.isWaitedFor = isHeld && !isPaused));

stdin._read = function (n) {
  waiting = raw.watch(0, false, () => ReadStream.prototype._read.call(this, n));
  heed();
};
stdin._destroy = (e, done) => done(e);
stdin.ref = () => ((isHeld = true), heed(), stdin);
stdin.unref = () => ((isHeld = false), heed(), stdin);
stdin.on("pause", () => ((isPaused = true), heed())).on("resume", () => ((isPaused = false), heed())).on("close", () => waiting?.stop());

function setRawMode(yes) {
  if (this.isRaw !== !!yes) $$check(setRaw(!!yes) === 0);
  this.isRaw = !!yes;
  return this;
}

if ($$isTerminal(0)) Object.assign(stdin, { isRaw: false, isTTY: true, setRawMode }), process.on("exit", () => stdin.setRawMode(false));
