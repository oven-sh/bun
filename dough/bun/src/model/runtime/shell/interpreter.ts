"use on demand";
import { concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { runShell } from "../../../../rust/script.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { MiniEventLoop } from "../../event-loop.ts";
import type { ContextData } from "../../../options-types/context.ts";

export function initAndRunImpl(
  ctx: ContextData,
  mini: Pinned<MiniEventLoop>,
  label: Bytes,
  src: Bytes,
  cwd: Bytes | null,
  fromSource: boolean,
): u16 {
  const all: Lasting<Bytes[]> = ctx.positionals.length > 0 ? [ctx.positionals.room[ctx.positionals.length - 1]] : [];
  const bytess = ctx.passthrough.all();
  const words = pinned(new Vec<Bytes>());
  for (const item of all) words.push(item);
  for (const item of bytess) words.push(item);
  const miniBytess = mini.env!.map.map.inner.keys.all();
  const hashTableValues = mini.env!.map.map.inner.values.all();
  const count = Math.min(miniBytess.length, hashTableValues.length);
  const variables = pinned(new Vec<[Bytes, Bytes]>());
  variables.reserve(count);
  for (let i = 0; i < count; i++) variables.push([miniBytess[i], hashTableValues[i].value]);
  const name = pinned(concat(fromSource ? letters("script ") : NOTHING, label));
  return runShell(src, name.bytes(), cwd, words.all(), variables.all());
}
