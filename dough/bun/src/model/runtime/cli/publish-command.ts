"use on demand";
import { indexOfChar, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { systemClose } from "../../../../rust/system.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OPENER, WEB_LOGIN } from "../../../ahead.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { fdStdin, mutexLock, spawnSyncInherit } from "../../../bun-core/util.ts";
import { forgetReadable, whenReadable } from "../../io/posix-event-loop.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { dup, fstat, read } from "../../../sys/index.ts";

export function pressEnterToOpenInBrowser(): void {
  const result = caught(() => dup(fdStdin()), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return;
  const stdin = result as i32;
  const goesOn = (): boolean => {
    const input = zeros(1024);
    let length: usize;
    try {
      length = read(stdin, input);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      length = 0;
    }
    const hasEnter = indexOfChar(input.subarray(0, length), 10) !== null;
    if (length > 0 && !hasEnter) return true;
    forgetReadable(stdin);
    systemClose(stdin);
    const next = !hasEnter;
    mutexLock(WEB_LOGIN).waitsForEnter = next;
    const room = mutexLock(WEB_LOGIN);
    const authUrl = room.authUrl;
    let bytes: Bytes | null;
    if (authUrl !== null && hasEnter) {
      const old = room.authUrl;
      room.authUrl = null;
      bytes = old;
    } else {
      bytes = null;
    }
    if (bytes !== null) {
      const url = bytes;
      caught(() => spawnSyncInherit([OPENER, url]), ThrownErrorError);
    }
    return false;
  };
  const result2 = caught(() => fstat(stdin), ThrownSysErrorError);
  if (!(result2 instanceof ThrownSysErrorError) && (pinned(result2.copy()).stMode & 61440) >>> 0 === 0x8000) {
    while (goesOn()) {}
    return;
  }
  whenReadable(stdin, () => {
    goesOn();
  });
}
