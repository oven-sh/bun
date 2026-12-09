"use on demand";
import { twoBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { ch } from "dough";

/**
 * `DevServer.ConsoleLog.Kind` — `enum(u8) { log = 'l', err = 'e' }`.
 * Discriminants MUST NOT change: `kind as u8` is sent across FFI to
 * `InspectorBunFrontendDevServerAgent__notifyConsoleLog`.
 */
export const enum ConsoleLogKind {
  Log = 108,
  Err = 101,
}

export type HmrTopicBits = u8;

/**
 * `DevServer.MessageId` — first byte of every server→client HMR frame.
 * Discriminants are the HMR wire protocol and MUST match the client
 * (`generated.ts`).
 */
export const enum MessageId {
  Version = 86,
  HotUpdate = 117,
  Errors = 101,
  MemoryVisualizer = 77,
  SetUrlResponse = 110,
  TestingWatchSynchronization = 114,
}

/**
 * `DevServer.HmrTopic`. Discriminants are the HMR wire protocol and MUST
 * match the client.
 */
export const enum HmrTopic {
  HotUpdate = 104,
  Errors = 101,
  BrowserError = 69,
  IncrementalVisualizer = 118,
  MemoryVisualizer = 77,
  TestingWatchSynchronization = 114,
}

/** `HmrTopic.maxCount` — `@typeInfo(HmrTopic).@"enum".fields.len`. */
export const HMR_TOPIC_MAX_COUNT: usize = 6;

/** All variants in declaration order. */
export const HMR_TOPIC_ALL: Lasting<HmrTopic[]> = [
  HmrTopic.HotUpdate,
  HmrTopic.Errors,
  HmrTopic.BrowserError,
  HmrTopic.IncrementalVisualizer,
  HmrTopic.MemoryVisualizer,
  HmrTopic.TestingWatchSynchronization,
];

/**
 * Maps the wire-byte discriminant back to the variant (`@enumFromInt`
 * with range-check). `null` for unknown bytes.
 */
export function hmrTopicFromU8(ch_: u8): HmrTopic | null {
  "use inline";
  switch (ch_) {
    case ch("h"):
      return HmrTopic.HotUpdate;
    case ch("e"):
      return HmrTopic.Errors;
    case ch("E"):
      return HmrTopic.BrowserError;
    case ch("v"):
      return HmrTopic.IncrementalVisualizer;
    case ch("M"):
      return HmrTopic.MemoryVisualizer;
    case ch("r"):
      return HmrTopic.TestingWatchSynchronization;
    default:
      return null;
  }
}

/**
 * uWS topic name for this HMR channel. The leading `0xFF` byte cannot
 * occur in WTF-8, so no topic string passed to `ServerWebSocket`
 * `subscribe()`/`publish()` or `Server.publish()` can ever name it.
 */
export function hmrTopicUwsTopic(self: HmrTopic): Bytes {
  return twoBytes(255, self);
}

/** Maps a topic to its packed `HmrTopicBits` flag. */
export function hmrTopicAsBit(self: HmrTopic): HmrTopicBits {
  "use inline";
  switch (self) {
    case HmrTopic.HotUpdate:
      return HMR_TOPIC_BITS_HOT_UPDATE;
    case HmrTopic.Errors:
      return HMR_TOPIC_BITS_ERRORS;
    case HmrTopic.BrowserError:
      return HMR_TOPIC_BITS_BROWSER_ERROR;
    case HmrTopic.IncrementalVisualizer:
      return HMR_TOPIC_BITS_INCREMENTAL_VISUALIZER;
    case HmrTopic.MemoryVisualizer:
      return HMR_TOPIC_BITS_MEMORY_VISUALIZER;
    default:
      return HMR_TOPIC_BITS_TESTING_WATCH_SYNCHRONIZATION;
  }
}

const HMR_TOPIC_BITS_BROWSER_ERROR: HmrTopicBits = 1 << 2;
const HMR_TOPIC_BITS_ERRORS: HmrTopicBits = 1 << 1;
const HMR_TOPIC_BITS_HOT_UPDATE: HmrTopicBits = 1 << 0;
const HMR_TOPIC_BITS_INCREMENTAL_VISUALIZER: HmrTopicBits = 1 << 3;
const HMR_TOPIC_BITS_MEMORY_VISUALIZER: HmrTopicBits = 1 << 4;
const HMR_TOPIC_BITS_TESTING_WATCH_SYNCHRONIZATION: HmrTopicBits = 1 << 5;
