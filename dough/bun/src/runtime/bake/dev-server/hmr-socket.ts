"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { bytesOf32, zeros } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { identityOf } from "../../../../rust/pointers.ts";
import { ch, load32, load64, u64, wrapU64 } from "dough";
import { IS_MAC } from "../../../bun-core/env.ts";
import { BAKE_DEBUGGING_FEATURES } from "../../../bun-core/feature-flags.ts";
import { take } from "../../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import { immutableDecodeHexToBytes_1358 } from "../../../bun-core/string/immutable.ts";
import { stringViewFromBytes } from "../../../bun-core/string/index.ts";
import { Timespec, TimespecMockMode, genericIndexEq, genericIndexGet } from "../../../bun-core/util.ts";
import {
  type AutoHashContext,
  HashMap,
  type Keys,
  OfAutoHashContext12,
  autoHashContextCtxEql_SourceMapStoreKey,
} from "../../../collections/zig-hash-map.ts";
import { ThrownDecodeHexError } from "../../../common/records.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { ownNext_2 } from "../../../common/traits.ts";
import { flush } from "../../../model/core/output.ts";
import { node } from "../../../model/event-loop.ts";
import { virtualMachineGet, virtualMachineTimerInsert } from "../../../model/jsc/virtual-machine.ts";
import {
  bunFrontendDevServerAgentNextConnectionId,
  bunFrontendDevServerAgentNotifyClientConnected,
  bunFrontendDevServerAgentNotifyClientDisconnected,
  bunFrontendDevServerAgentNotifyClientNavigated,
  bunFrontendDevServerAgentNotifyConsoleLog,
} from "../../../model/runtime/bake/dev-server/inspector-agent.ts";
import { anyWebSocketClose, anyWebSocketSend, anyWebSocketSubscribe, anyWebSocketUnsubscribe } from "../../../model/uws-sys/web-socket.ts";
import { TestingBatch, releaseTestingBatch, routeBundlePtr } from "./bundle.ts";
import { routeToBundleIndexSlow } from "./ensure-route.ts";
import { sanitizeForTerminal } from "./error-report-request.ts";
import { type TestingBatchEvents, TestingBatchEventsKind } from "./index.ts";
import { inspector } from "./inspector-agent.ts";
import { emitMemoryVisualizerMessage } from "./memory-cost.ts";
import {
  ConsoleLogKind,
  HMR_TOPIC_ALL,
  HMR_TOPIC_MAX_COUNT,
  HmrTopic,
  type HmrTopicBits,
  MessageId,
  hmrTopicAsBit,
  hmrTopicFromU8,
  hmrTopicUwsTopic,
} from "./protocol.ts";
import type { DevServer } from "./render.ts";
import { type Key, RemoveOrUpgradeMode, keyInit } from "./source-map-store.ts";
import { ON_MESSAGE_TABLE } from "./tables.ts";
import { runtimeState } from "../../jsc-hooks.ts";
import { SendStatus } from "../../../uws-sys/index.ts";
import { type Event, EventKind } from "../../../uws-sys/web-socket.ts";
import { Opcode } from "../../../websocket/frame.ts";
import type { OneShotHasher } from "../../../wyhash/index.ts";

export function ptrHmrSocketEq(self: Pinned<HmrSocket> | null, other: Pinned<HmrSocket> | null): boolean {
  return self === other;
}

export function ptrHmrSocketHash(self: Pinned<HmrSocket> | null, other: Pinned<OneShotHasher>): void {
  "use inline";
  other.writeUsize(identityOf(self));
}

/**
 * `DevServer.HmrSocket` — per-WebSocket state. Method bodies (open/close/
 * message handlers) live in `hmrSocket`.
 */
export class HmrSocket implements Value {
  constructor(
    /** Null once `Drop for DevServer` has released this socket, which it then closes. */
    public dev: DevServer | null,
    public underlying: Any | null,
    public subscriptions: HmrTopicBits,
    /**
     * By telling DevServer the active route, this enables receiving detailed
     * `hot_update` events for when the route is updated.
     */
    public activeRoute: u32 | null,
    /**
     * Source-map keys this socket has been sent; used to ref-count entries
     * in `SourceMapStore` so they survive until the socket disconnects.
     */
    readonly referencedSourceMaps: Inline<Pinned<HashMap<Key, true, AutoHashContext, typeof OfAutoHashContext12>>>,
    public inspectorConnectionId: i32,
  ) {}

  static new(dev: DevServer | null): Pinned<HmrSocket> {
    "use inline";
    return new HmrSocket(
      dev,
      /* underlying */ null,
      /* subscriptions */ 0,
      /* activeRoute */ null,
      /* referencedSourceMaps */ HashMap.default2(OfAutoHashContext12),
      /* inspectorConnectionId */ -1,
    );
  }

  onOpen(this: Pinned<HmrSocket>, dev: DevServer, ws: Any): void {
    const header = zeros(17);
    header[0] = MessageId.Version;
    header.set(dev.configurationHashKey, 1);
    const sendStatus = anyWebSocketSend(ws, header, Opcode.Binary, false, true);
    this.underlying = ws;
    if (sendStatus !== SendStatus.Dropped) {
      // Notify inspector about client connection
      const agent = inspector(dev);
      if (agent !== null) {
        this.inspectorConnectionId = bunFrontendDevServerAgentNextConnectionId(agent);
        bunFrontendDevServerAgentNotifyClientConnected(agent, dev.inspectorServerId, this.inspectorConnectionId);
      }
    }
  }

  /** Closing the socket frees `self`, so the caller does it. */
  onMessage(this: Pinned<HmrSocket>, dev: DevServer, ws: Any, msg: Bytes): void {
    if (msg.length === 0) throw new ThrownInvalidMessage(true);
    // `msg[0]` may be any byte. Transmuting an out-of-range u8 into a
    // #[repr(u8)] enum is UB regardless of a wildcard match arm — match on
    // the raw byte instead.
    if (msg[0] === 105 + 0) {
      if (msg.length !== 9) throw new ThrownInvalidMessage(true);
      const generationBytes = zeros(4);
      const result = caught(() => immutableDecodeHexToBytes_1358(generationBytes, msg.subarray(1)), ThrownDecodeHexError);
      if (result instanceof ThrownDecodeHexError) throw new ThrownInvalidMessage(true);
      const generation = load32(generationBytes, 0);
      const sourceMapId = keyInit(wrapU64(u64(generation) << 32n));
      if (dev.sourceMaps.removeOrUpgradeWeakRef(sourceMapId, RemoveOrUpgradeMode.Upgrade))
        this.referencedSourceMaps.insertTrue(sourceMapId, true, autoHashContextCtxEql_SourceMapStoreKey);
    } else if (msg[0] === 115 + 0) {
      let newBits: HmrTopicBits = 0;
      const topics = msg.subarray(1);
      if (topics.length > HMR_TOPIC_MAX_COUNT) return;
      for (const ch_ of topics) {
        const topic = hmrTopicFromU8(ch_);
        if (topic !== null) newBits |= hmrTopicAsBit(topic);
      }
      for (const field of HMR_TOPIC_ALL) {
        const bit = hmrTopicAsBit(field);
        if ((newBits & bit) === bit && (this.subscriptions & bit) !== bit) {
          anyWebSocketSubscribe(ws, hmrTopicUwsTopic(field));
          // on-subscribe hooks
          if (BAKE_DEBUGGING_FEATURES) {
            if (field === HmrTopic.IncrementalVisualizer) {
              dev.emitIncrementalVisualizerEvents = (dev.emitIncrementalVisualizerEvents + 1) >>> 0;
            } else if (field === HmrTopic.MemoryVisualizer) {
              dev.emitMemoryVisualizerEvents = (dev.emitMemoryVisualizerEvents + 1) >>> 0;
              emitMemoryVisualizerMessage(dev);
              if (dev.emitMemoryVisualizerEvents === 1) {
                const next = Timespec.msFromNow(TimespecMockMode.ForceRealTime, 1000n);
                runtimeState();
                dev.memoryVisualizerTimer.owner = dev;
                const timer = node(dev.memoryVisualizerTimer);
                timer!.next = next;
                virtualMachineTimerInsert(virtualMachineGet(), timer);
              }
            }
          }
        } else if ((newBits & bit) !== bit && (this.subscriptions & bit) === bit) {
          anyWebSocketUnsubscribe(ws, hmrTopicUwsTopic(field));
        }
      }
      HmrSocket.onUnsubscribe(dev, ~newBits & 255 & 63 & this.subscriptions);
      this.subscriptions = newBits;
    } else if (msg[0] === 110 + 0) {
      const pattern = msg.subarray(1);
      // `matchSlow` requires an absolute path; these are peer bytes.
      if (!(pattern.length > 0 && pattern[0] === ch("/"))) throw new ThrownInvalidMessage(true);
      const maybeRbi = routeToBundleIndexSlow(dev, pattern);
      const agent = inspector(dev);
      if (agent !== null && this.inspectorConnectionId > -1) {
        const patternStr = stringViewFromBytes(pattern);
        bunFrontendDevServerAgentNotifyClientNavigated(
          agent,
          dev.inspectorServerId,
          this.inspectorConnectionId,
          patternStr,
          maybeRbi !== null ? genericIndexGet<u32>(maybeRbi) | 0 : -1,
        );
      }
      if (maybeRbi === null) return;
      const old = this.activeRoute;
      if (old !== null) {
        if (genericIndexEq(old, maybeRbi)) return;
        const routebundle = routeBundlePtr(dev, old);
        routebundle.activeViewers = (routebundle.activeViewers - 1) >>> 0;
      }
      const routebundle = routeBundlePtr(dev, maybeRbi);
      routebundle.activeViewers = (routebundle.activeViewers + 1) >>> 0;
      this.activeRoute = maybeRbi as u32 | null;
      const response = zeros(5);
      response[0] = MessageId.SetUrlResponse;
      response.set(bytesOf32(genericIndexGet(maybeRbi)), 1);
      anyWebSocketSend(ws, response, Opcode.Binary, false, true);
    } else if (msg[0] === 72 + 0) {
      switch (dev.testingBatchEvents.kind) {
        case TestingBatchEventsKind.Disabled:
          if (dev.currentBundle !== null) {
            dev.testingBatchEvents = { kind: TestingBatchEventsKind.EnableAfterBundle } as TestingBatchEvents;
          } else {
            dev.testingBatchEvents = { kind: TestingBatchEventsKind.Enabled, value: TestingBatch.default() } as TestingBatchEvents;
            publish(dev, HmrTopic.TestingWatchSynchronization, ON_MESSAGE_TABLE, Opcode.Binary);
          }
          break;
        case TestingBatchEventsKind.EnableAfterBundle:
        case TestingBatchEventsKind.ReleaseAfterBundle:
          // A duplicate `H` is a protocol violation, not an invariant.
          throw new ThrownInvalidMessage(true);
        case TestingBatchEventsKind.Enabled: {
          const old = dev.testingBatchEvents;
          dev.testingBatchEvents = { kind: TestingBatchEventsKind.Disabled } as TestingBatchEvents;
          const testingBatchEvents = old as TestingBatchEvents;
          if (testingBatchEvents.kind !== TestingBatchEventsKind.Enabled) unreachable();
          const batch = testingBatchEvents.value;
          // An unbundled route's request can start a bundle;
          // `startAsyncBundle` requires none in flight.
          if (dev.currentBundle !== null) {
            dev.testingBatchEvents = { kind: TestingBatchEventsKind.ReleaseAfterBundle, value: batch } as TestingBatchEvents;
            return;
          }
          releaseTestingBatch(dev, batch);
          break;
        }
      }
    } else if (msg[0] === 108 + 0) {
      if (msg.length < 2) throw new ThrownInvalidMessage(true);
      const x = msg[1];
      let kind: ConsoleLogKind;
      if (x === ch("l")) kind = ConsoleLogKind.Log;
      else if (x === ch("e")) kind = ConsoleLogKind.Err;
      else throw new ThrownInvalidMessage(true);
      const data = msg.subarray(2);
      const agent = inspector(dev);
      if (agent !== null) {
        const logStr = stringViewFromBytes(data);
        bunFrontendDevServerAgentNotifyConsoleLog(agent, dev.inspectorServerId, kind, logStr);
      }
      if (dev.broadcastConsoleLogFromBrowserToServer) {
        const data2 = sanitizeForTerminal(data);
        if (kind === ConsoleLogKind.Log) {
          printTintedTo(Destination.Stdout, c => `${c.r}${c.d}[browser]${c.r} ${asUtf8(data2)}${c.r}\n`);
        } else {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}[browser]${c.r} ${asUtf8(data2)}${c.r}\n`);
        }
        flush();
      }
    } else if (msg[0] === 117 + 0) {
      const payload = msg.subarray(1);
      const all = 0 <= 8 && 8 <= payload.length ? payload.subarray(0, 8) : OF_TEXT_TABLE;
      if (all.length !== 8) throw new ThrownInvalidMessage(true);
      const bytes = kept(all);
      const sourceMapId = keyInit(load64(bytes, 0));
      const kv = this.referencedSourceMaps.removeEntry(sourceMapId);
      if (kv === null) {
        if (IS_MAC) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} unref_source_map: no entry found: ${sourceMapId.toString(16)}\n`,
          );
          flush();
        }
        // no entry may happen.
        return;
      }
      dev.sourceMaps.unref(kv[0]);
    } else {
      throw new ThrownInvalidMessage(true);
    }
  }

  static onUnsubscribe(dev: DevServer, field: HmrTopicBits): void {
    if (BAKE_DEBUGGING_FEATURES) {
      const other = hmrTopicAsBit(HmrTopic.IncrementalVisualizer);
      if ((field & other) === other) dev.emitIncrementalVisualizerEvents = (dev.emitIncrementalVisualizerEvents - 1) >>> 0;
      const other2 = hmrTopicAsBit(HmrTopic.MemoryVisualizer);
      if ((field & other2) === other2) {
        dev.emitMemoryVisualizerEvents = (dev.emitMemoryVisualizerEvents - 1) >>> 0;
        if (dev.emitMemoryVisualizerEvents === 0) {
          dev.memoryVisualizerTimer.owner = dev;
          dev.memoryVisualizerTimer.value.owner = dev.memoryVisualizerTimer;
          dev.memoryVisualizerTimer.value.disarm();
        }
      }
    }
  }

  /**
   * `subscriptions` is a packed `HmrTopicBits` value; test the bit for a
   * given topic.
   */
  isSubscribed(this: Pinned<HmrSocket>, topic: HmrTopic): boolean {
    "use inline";
    const other = hmrTopicAsBit(topic);
    return (this.subscriptions & other) === other;
  }

  /** Drops this socket's visualizer subscriptions, `activeViewers` count and source map refs. */
  release(this: Pinned<HmrSocket>, dev: DevServer): void {
    HmrSocket.onUnsubscribe(dev, this.subscriptions);
    if (this.inspectorConnectionId > -1) {
      // Notify inspector about client disconnection
      const agent = inspector(dev);
      if (agent !== null) bunFrontendDevServerAgentNotifyClientDisconnected(agent, dev.inspectorServerId, this.inspectorConnectionId);
    }
    const old = this.activeRoute;
    if (old !== null) {
      const routebundle = routeBundlePtr(dev, old);
      routebundle.activeViewers = (routebundle.activeViewers - 1) >>> 0;
    }
    const iterator: Pinned<Keys<Key, true>> = this.referencedSourceMaps.keys();
    for (let key: Key | null = iterator.next(ownNext_2); key !== null; key = iterator.next(ownNext_2)) dev.sourceMaps.unref(key);
  }

  static onEvent(this_: Pinned<HmrSocket> | null, ws: Any, event: Event): void {
    switch (event.kind) {
      case EventKind.Open:
        this_!.onOpen(this_!.dev!, ws);
        return;
      case EventKind.Message: {
        const message = event.first;
        if (failureOf(() => this_!.onMessage(this_!.dev!, ws, message), ThrownInvalidMessage) instanceof ThrownInvalidMessage) {
          anyWebSocketClose(ws);
          return;
        }
        return;
      }
      case EventKind.Close: {
        const dev = this_!.dev;
        const socket = take(this_);
        if (dev !== null) {
          dev.activeWebsocketConnections.removeMaybeHmrSocket(this_);
          socket.release(dev);
          return;
        }
        return;
      }
      case EventKind.Drain:
      case EventKind.Ping:
      case EventKind.Pong:
        return;
    }
  }
}

export function publish(self: DevServer, topic: HmrTopic, message: Bytes, opcode: Opcode): void {
  const s = self.server;
  if (s !== null) s.publish(hmrTopicUwsTopic(topic), message, opcode, false);
}

export function numSubscribers(self: DevServer, topic: HmrTopic): u32 {
  "use inline";
  const s = self.server;
  if (s !== null) return s.numSubscribers(hmrTopicUwsTopic(topic));
  return 0;
}

/**
 * Either of two conditions make this true:
 * - The inspector is enabled
 * - The user passed "console": true in serve options
 */
export function shouldReceiveConsoleLogFromBrowser(self: DevServer): boolean {
  "use inline";
  return inspector(self) !== null || self.broadcastConsoleLogFromBrowserToServer;
}

class ThrownInvalidMessage {
  constructor(readonly error: true) {}
}
