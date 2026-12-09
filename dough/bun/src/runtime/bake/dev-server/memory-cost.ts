"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { failureOf } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { saturatingSubU64 } from "../../../../rust/integers.ts";
import { storedAll } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitsOf, int, load32, store32 } from "dough";
import { size, sizeFormatterOptionsDefault } from "../../../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import { Timespec, TimespecMockMode } from "../../../bun-core/util.ts";
import type { EventLoopTimer } from "../../../event-loop/event-loop-timer.ts";
import { virtualMachineGet, virtualMachineTimerInsert } from "../../../model/jsc/virtual-machine.ts";
import { freemem, totalmem } from "../../../model/runtime/node/os.ts";
import { publish } from "./hmr-socket.ts";
import { DevServer as DevServerDevServer, fromTimerPtr, memoryCost, memoryCostDetailed } from "./index.ts";
import { HmrTopic, MessageId } from "./protocol.ts";
import type { DevServer as RenderDevServer } from "./render.ts";
import type { Entry } from "./source-map-store.ts";
import { ThrownRuntimeErrorError } from "../../error.ts";
import { runtimeState } from "../../jsc-hooks.ts";
import { Opcode } from "../../../websocket/frame.ts";

export class MemoryCost implements Value {
  constructor(
    readonly incrementalGraphClient: usize,
    readonly incrementalGraphServer: usize,
    readonly jsCode: usize,
    readonly sourceMaps: usize,
    readonly assets: usize,
    readonly other: usize,
  ) {}

  static default(): MemoryCost {
    return new MemoryCost(
      /* incrementalGraphClient */ 0,
      /* incrementalGraphServer */ 0,
      /* jsCode */ 0,
      /* sourceMaps */ 0,
      /* assets */ 0,
      /* other */ 0,
    );
  }
}

export function printMemoryLine(self: RenderDevServer): void {
  if (!DevServerDevServer.isVisible()) return;
  const p = size(memoryCost(self), sizeFormatterOptionsDefault());
  const p2 = size(0, sizeFormatterOptionsDefault());
  printTintedTo(Destination.Stderr, c => `${c.d}DevServer tracked ${displayed(p)}, process: ${displayed(p2)}${c.r}\n`);
}

export function emitMemoryVisualizerMessageTimer(timer: Pinned<EventLoopTimer> | null): void {
  const dev = fromTimerPtr(timer)!;
  emitMemoryVisualizerMessage(dev);
  const next = Timespec.msFromNow(TimespecMockMode.ForceRealTime, 1000n);
  runtimeState();
  timer!.next = next;
  virtualMachineTimerInsert(virtualMachineGet(), timer);
}

export function emitMemoryVisualizerMessage(self: RenderDevServer): void {
  const payload = pinned(new Buf(0x10000));
  payload.push(MessageId.MemoryVisualizer);
  // drop packet
  if (failureOf(() => writeMemoryVisualizerMessage(self, payload), ThrownRuntimeErrorError) instanceof ThrownRuntimeErrorError) return;
  publish(self, HmrTopic.MemoryVisualizer, payload.bytes(), Opcode.Binary);
}

function writeMemoryVisualizerMessage(self: RenderDevServer, payload: Pinned<Buf>): void {
  const cost = memoryCostDetailed(self);
  const systemTotal = totalmem();
  // Wire format: 10 contiguous native-endian u32s.
  // No runtime allocation-scope tracker exists; report 0.
  const fields: Lasting<u32[]> = [
    cost.incrementalGraphClient >>> 0,
    cost.incrementalGraphServer >>> 0,
    cost.jsCode >>> 0,
    cost.sourceMaps >>> 0,
    cost.assets >>> 0,
    cost.other >>> 0,
    0,
    0 >>> 0,
    int(saturatingSubU64(systemTotal, freemem()) & 0xffffffffn),
    int(systemTotal & 0xffffffffn),
  ];
  payload.add(
    storedAll([fields], 40, (bytess, to, at) => {
      for (let i = 0; i < bytess.length; i++) store32(to, at + i * 4, (load32(to, at + i * 4) | bytess[i]) >>> 0);
    }),
  );
  // SourceMapStore is easy to leak refs in.
  const keys = self.sourceMaps.entries.getKeys();
  const values = self.sourceMaps.entries.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>();
  payload.add32(keys.length);
  const count = Math.min(keys.length, values.length);
  for (let i = 0; i < count; i++) {
    const key = keys[i];
    const value = values[i];
    payload.add64(key);
    payload.add32(value.refCount);
    const e = self.sourceMaps.locateWeakRef(key);
    if (e !== null) {
      payload.add32(e.ref.count);
      // floats are easier to decode in JS
      payload.add64(bitsOf(Number(e.ref.expire)));
    } else {
      payload.add32(0);
    }
    payload.add32(value.files.length);
    payload.add32(value.overlappingMemoryCost);
  }
}
