"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Data, Kind0, Location, Msg } from "../../../ast/index.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { metadataOf } from "../format.ts";
import { toNative } from "../host.ts";
import { type Diagnostic, MAX_SHOWN_LINE } from "../index.ts";
import { Category } from "../../messages.ts";

export function logMessage(diagnostic: Pinned<Diagnostic>): Msg | null {
  const category = diagnostic.category;
  let kind: Kind0;
  switch (category) {
    case Category.Error:
      kind = Kind0.Err;
      break;
    case Category.Warning:
      kind = Kind0.Warn;
      break;
    default:
      return null;
  }
  const data = logDataOf(diagnostic);
  const metadata = metadataOf(diagnostic);
  const all = diagnostic.related.all();
  const vec = pinned(new Vec<Data>());
  vec.reserve(all.length);
  for (const item of all) vec.push(logDataOf(item));
  const notes = vec.all();
  return new Msg(kind, data, metadata, notes, /* redactSensitiveInformation */ false);
}

function logDataOf(reported: Pinned<Diagnostic>): Data {
  const text = pinned(new Buf(reported.text.length + 8));
  if (reported.code !== 0) {
    text.addShort(0x5354n, 2);
    text.addDigits(reported.code);
    text.addShort(0x203an, 2);
  }
  text.add(reported.text.bytes());
  const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
  let location: Location | null;
  if (reported.path.length !== 0) {
    const file = kept(toNative(reported.path.bytes()));
    const f = (): Bytes | null => {
      if (reported.line < reported.sourceLine) return null;
      const index = reported.line - reported.sourceLine;
      if (index >= reported.source.length) return null;
      const line = reported.source.room[index];
      return line.length <= MAX_SHOWN_LINE ? kept(line) : null;
    };
    const lineText = f();
    const length = Math.max(reported.end - reported.start, 0);
    const offset = reported.start;
    const line = reported.line | 0;
    const column = reported.column | 0;
    location = new Location(file, /* namespace */ letters("file"), lineText, length, offset, line, column);
  } else {
    location = null;
  }
  return new Data(cow, location);
}
