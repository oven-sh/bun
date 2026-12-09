"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { pinned } from "../../../rust/vec.ts";
import { LocalKey2 } from "../std/thread/local.ts";

let NPM_ROOM_HERE: PerThread<Pinned<LocalKey2<Pinned<Buf>>> | null> = null;
function ROOM(): Pinned<LocalKey2<Pinned<Buf>>> {
  return (NPM_ROOM_HERE ??= pinned(new LocalKey2<Pinned<Buf>>(__RUST_STD_INTERNAL_INIT().moved())));
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Buf> {
  return new Buf();
}

/** For the text of a manifest, then for its file, then for the next one */
export function passingRoom(len: usize): Buf {
  "use inline";
  const localkey = ROOM();
  const room = localkey.value;
  room.length = 0;
  room.reserve(len);
  return room.moved();
}

export function leaveRoom(it: Pinned<Buf>): void {
  "use inline";
  const localkey = ROOM();
  localkey.value.become(it);
}
