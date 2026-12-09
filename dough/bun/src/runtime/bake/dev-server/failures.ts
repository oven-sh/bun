"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, only, pinned } from "../../../../rust/vec.ts";
import { Log } from "../../../ast/index.ts";
import { Loader } from "../../../ast/loader.ts";
import { encodeLen } from "../../../base64/index.ts";
import { encode, genericIndexEq, genericIndexGet } from "../../../bun-core/util.ts";
import { type BundleV2, Graph, Side } from "../../../bundler/bundle-v2.ts";
import type { DynamicBitSet } from "../../../collections/bit-set.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { __AssertStr } from "../../../model/const-format/pmr.ts";
import { errorWriter } from "../../../model/core/output.ts";
import { cloneLatin1 } from "../../../model/core/string.ts";
import { newOnce } from "../../../model/core/util.ts";
import { bunFrontendDevServerAgentNotifyBundleFailed } from "../../../model/runtime/bake/dev-server/inspector-agent.ts";
import type { Reply } from "../../../model/uws-sys/response.ts";
import { basename } from "../../../paths/index.ts";
import { routeBundlePtr, routeIndexAndRecurseFlagRouteIndex, routeIndexAndRecurseFlagShouldRecurseWhenVisiting } from "./bundle.ts";
import { trackResolutionFailure } from "./directory-watch-store.ts";
import { publish } from "./hmr-socket.ts";
import { type File, type InsertFailureKey, InsertFailureKeyKind, TraceDependencyGoal } from "./incremental-graph.ts";
import { HmrTopic, MessageId } from "./protocol.ts";
import type { DevServer } from "./render.ts";
import { DataKind, State } from "./route-bundle.ts";
import {
  OwnerKind,
  type OwnerPacked,
  type SerializedFailure,
  newOwnerPacked,
  ownerEncode,
  ownerPackedFile,
  ownerPackedSide,
} from "./serialized-failure.ts";
import { HTML_KEPT } from "./tables.ts";
import type { FrameworkRouter } from "../router/index.ts";
import { type RuntimeErrorError, errorName } from "../../error.ts";
import { InitFromBytesOptions, StaticRoute } from "../../server/static-route.ts";
import { anyFromOwnedSlice } from "../../webcore/blob.ts";
import { Opcode } from "../../../websocket/frame.ts";
import FILE_BAKE_ERROR_JS from "../../../text/bake.error.js" with { type: "text" };

export function encodeSerializedFailures(
  self: DevServer,
  failures: Lasting<Pinned<SerializedFailure>[]>,
  buf: Pinned<Buf>,
  inspectorAgent: VirtualMachine | null,
): void {
  let allFailuresLen: usize = 0;
  for (const fail of failures) allFailuresLen += fail.data.length;
  const allFailures = pinned(new Buf(allFailuresLen));
  for (const fail of failures) allFailures.add(fail.data);
  const failuresStartBufPos = buf.length;
  const len = encodeLen(allFailures.bytes());
  // Zero-extend then encode in place; `encodeLen` is an upper bound so
  // truncate to the actual encoded length afterward. Avoids the
  // `spare_capacity_mut` + `set_len` unsafe dance for a one-shot path.
  buf.resize(failuresStartBufPos + len, 0);
  const written = encode(buf.room.subarray(failuresStartBufPos, buf.length), allFailures.bytes());
  buf.truncate(failuresStartBufPos + written);
  // Re-use the encoded buffer to avoid encoding failures more times than neccecary.
  if (inspectorAgent !== null) {
    const failuresEncoded = buf.room.subarray(failuresStartBufPos, buf.length);
    // base64 output is pure ASCII.
    bunFrontendDevServerAgentNotifyBundleFailed(inspectorAgent, self.inspectorServerId, cloneLatin1(failuresEncoded));
  }
}

export function sendSerializedFailures(
  self: DevServer,
  resp: Pinned<Reply>,
  failures: Lasting<Pinned<SerializedFailure>[]>,
  inspectorAgent: VirtualMachine | null,
): void {
  const buf = pinned(new Buf(0x800));
  const pageTitle = "Build Failed";
  buf.addText(
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="UTF-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n<title>Bun - ',
  );
  buf.addText(pageTitle);
  buf.addText(
    '</title>\n<style>:root{color-scheme:light dark}body{background:light-dark(white,black)}</style>\n</head>\n<body>\n<noscript><h1 style="font:28px sans-serif;">',
  );
  buf.addText(pageTitle);
  buf.addText(
    '</h1><p style="font:20px sans-serif;">Bun requires JavaScript enabled in the browser to render this error screen, as well as receive hot reloading events.</p></noscript>\n<script>let error=Uint8Array.from(atob("',
  );
  encodeSerializedFailures(self, failures, buf, inspectorAgent);
  const pre = new __AssertStr(CONCAT_STR).x;
  const post = "</script></body></html>";
  buf.addText(pre);
  makeOnce(CELL, 0, () => FILE_BAKE_ERROR_JS);
  const s = CELL[0]!;
  buf.addText(s);
  buf.addText(post);
  StaticRoute.sendBlobThenDeinit(resp, anyFromOwnedSlice(buf), new InitFromBytesOptions(self.server, HTML_KEPT, 500));
}

const CONCAT_STR: string = '"),c=>c.charCodeAt(0));let config={bun:"1.4.6-canary.1"};';

export function markAllRouteChildren(router: Pinned<FrameworkRouter>, bits: Lasting<Pinned<DynamicBitSet>[]>, routeIndex: u32): void {
  let next: u32 | null = router.routePtr(routeIndex).firstChild;
  for (;;) {
    if (next === null) break;
    const route = router.routePtr(next);
    const index = route.bundle;
    if (index !== null) {
      for (const b of bits) b.set(genericIndexGet<u32>(index));
    }
    markAllRouteChildren(router, bits, next);
    next = route.nextSibling;
  }
}

export function prepareAndLogResolutionFailures(self: DevServer): void {
  // Since resolution failures can be asynchronous, their logs are not inserted
  // until the very end.
  const resolutionFailures = self.currentBundle!.resolutionFailureEntries;
  if (!resolutionFailures.isEmpty()) {
    const all = resolutionFailures.getKeys();
    const values = resolutionFailures.getValues<Log, Vec<Log>, Log>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const owner = all[i];
      const log = values[i];
      if (log.hasErrors()) {
        // `resolutionFailureEntries` keys are `OwnerPacked` (1-bit side + file).
        const index = ownerPackedFile(owner);
        if (ownerPackedSide(owner) === Side.Client) self.graphs.insertFailure({ kind: InsertFailureKeyKind.Index, value: index }, log);
        else self.graphs.insertFailureSideServer({ kind: InsertFailureKeyKind.Index, value: index }, log);
      }
    }
  }
  // Theoretically, it shouldn't be possible for errors to leak into dev.log
  if (self.log.hasErrors() && self.log.msgs.length !== 0) self.log.print(errorWriter());
}

/** A route that a bundle left without html must not reach the loaded state: fail its file instead. */
export function reportHtmlRoutesWithoutHtml(self: DevServer): void {
  for (const routeBundle of self.routeBundles.all()) {
    const data = routeBundle.data;
    if (data.kind !== DataKind.Html) continue;
    const html = data.value;
    if (html.bundledHtmlText !== null) continue;
    const fileIndex = html.bundledFile;
    const failedInThisBundle = (failure: Pinned<SerializedFailure>): boolean => {
      const owner = failure.getOwner();
      if (owner.kind === OwnerKind.Client) {
        const owner2 = owner.value;
        if (genericIndexEq(owner2, fileIndex)) return true;
      }
      return false;
    };
    switch (routeBundle.serverState) {
      case State.Unqueued:
      case State.DeferredToNextBundle:
        continue;
      case State.Bundling:
        // `finalizeBundle` answers this bundle's requests from the failures it added: re-add an older one.
        if (self.graphs.incrementalResult.failuresAdded.all().some(x => failedInThisBundle(x))) continue;
        break;
      default:
        // An earlier failure still gates the route, unless this bundle cleared it without delivering html.
        if (
          self.graphs.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)]
            .failed
        )
          continue;
        break;
    }
    const log = html.htmlBundle.value.bundle.value.noHtmlPageLog();
    self.graphs.insertFailure({ kind: InsertFailureKeyKind.Index, value: genericIndexGet<u32>(fileIndex) }, log);
  }
}

export function indexFailures(self: DevServer): void {
  // After inserting failures into the IncrementalGraphs, they are traced to their routes.
  if (self.graphs.incrementalResult.failuresAdded.length !== 0) {
    let totalLen: usize = 5;
    for (const fail of self.graphs.incrementalResult.failuresAdded.all()) totalLen += fail.data.length;
    totalLen += self.graphs.incrementalResult.failuresRemoved.length * 4;
    const gts = self.graphs.initGraphTraceState(0);
    const payload = pinned(new Buf(totalLen));
    payload.push(MessageId.Errors);
    payload.add32(self.graphs.incrementalResult.failuresRemoved.length);
    for (const removed of self.graphs.incrementalResult.failuresRemoved.all()) payload.add32(ownerEncode(removed.getOwner()));
    let i: usize = 0;
    for (;;) {
      if (i >= self.graphs.incrementalResult.failuresAdded.length) break;
      const added = self.graphs.incrementalResult.failuresAdded.room[i];
      i++;
      payload.add(added.data);
      const owner = added.getOwner();
      switch (owner.kind) {
        case OwnerKind.None:
        case OwnerKind.Route:
          unreachable();
        case OwnerKind.Server: {
          const index = owner.value;
          self.graphs.traceDependenciesSideServer(index, gts, TraceDependencyGoal.NoStop, index);
          break;
        }
        case OwnerKind.Client: {
          const index = owner.value;
          self.graphs.traceDependencies(index, gts, TraceDependencyGoal.NoStop, index);
          break;
        }
      }
    }
    // Note: iterate by index — the loop bodies need
    // `&mut this.routeBundles` / `&mut this.router`, which conflicts
    // with the `incrementalResult` iterator borrow.
    const end = self.graphs.incrementalResult.frameworkRoutesAffected.length;
    for (let i2 = 0; i2 < end; i2++) {
      const entry = self.graphs.incrementalResult.frameworkRoutesAffected.room[i2];
      const index = self.router.routePtr(routeIndexAndRecurseFlagRouteIndex(entry)).bundle;
      if (index !== null) routeBundlePtr(self, index).serverState = State.PossibleBundlingFailures as State;
      if (routeIndexAndRecurseFlagShouldRecurseWhenVisiting(entry))
        markAllRouteChildrenFailed(self, routeIndexAndRecurseFlagRouteIndex(entry));
    }
    const end2 = self.graphs.incrementalResult.htmlRoutesSoftAffected.length;
    for (let i2 = 0; i2 < end2; i2++) {
      const index = self.graphs.incrementalResult.htmlRoutesSoftAffected.room[i2];
      routeBundlePtr(self, index).serverState = State.PossibleBundlingFailures as State;
    }
    const end3 = self.graphs.incrementalResult.htmlRoutesHardAffected.length;
    for (let i2 = 0; i2 < end3; i2++) {
      const index = self.graphs.incrementalResult.htmlRoutesHardAffected.room[i2];
      routeBundlePtr(self, index).serverState = State.PossibleBundlingFailures as State;
    }
    publish(self, HmrTopic.Errors, payload.bytes(), Opcode.Binary);
  } else if (self.graphs.incrementalResult.failuresRemoved.length !== 0) {
    const payload = pinned(new Buf(5 + self.graphs.incrementalResult.failuresRemoved.length * 4));
    payload.push(MessageId.Errors);
    payload.add32(self.graphs.incrementalResult.failuresRemoved.length);
    for (const removed of self.graphs.incrementalResult.failuresRemoved.all()) payload.add32(ownerEncode(removed.getOwner()));
    publish(self, HmrTopic.Errors, payload.bytes(), Opcode.Binary);
  }
  self.graphs.incrementalResult.failuresRemoved.length = 0;
}

/** Note: The log is not consumed here */
export function handleParseTaskFailure(
  self: DevServer,
  err: RuntimeErrorError,
  graph: Graph,
  absPath: Bytes,
  log: Log,
  bv: BundleV2,
): void {
  let watchForRouteFile: boolean = false;
  const errName = errorName(err);
  if (errName === "ENOENT" || errName === "FileNotFound" || errName === "ModuleNotFound") {
    // Special-case files being deleted: the importers report them.
    if (graph === Graph.Server || graph === Graph.Ssr) {
      self.graphs.server.onFileDeleted(absPath, bv);
    } else {
      self.graphs.client.onFileDeleted(absPath, bv);
      // The html file of a route has no importer.
      const file = self.graphs.client.bundledFiles.get(absPath);
      if (file !== null && file.htmlRouteBundleIndex !== null) {
        // `failed` is cleared by the next successful bundle.
        watchForRouteFile = !file.failed;
        self.graphs.insertFailure({ kind: InsertFailureKeyKind.AbsPath, first: absPath, second: graph }, log);
      }
    }
  } else {
    const key: InsertFailureKey = { kind: InsertFailureKeyKind.AbsPath, first: absPath, second: graph };
    if (graph === Graph.Server || graph === Graph.Ssr) self.graphs.insertFailureSideServer(key, log);
    else self.graphs.insertFailure(key, log);
  }
  // `trackResolutionFailure` takes the graph lock itself.
  // Bundles the route again once its html file exists, like a failed import.
  if (watchForRouteFile) trackResolutionFailure(self, absPath, basename(absPath), Graph.Client, Loader.Html);
}

/** Return a log to write resolution failures into. */
export function getLogForResolutionFailures(self: DevServer, absPath: Bytes, graph: Graph): Log {
  let owner: OwnerPacked;
  if (graph === Graph.Client) {
    const idx = self.graphs.insertStale(absPath, graph);
    owner = newOwnerPacked(Side.Client, genericIndexGet(idx));
  } else {
    const idx = self.graphs.insertStaleSideServer(absPath, graph);
    owner = newOwnerPacked(Side.Server, genericIndexGet(idx));
  }
  const currentBundle = self.currentBundle!;
  const gop = pinned(currentBundle.resolutionFailureEntries.getOrPutAutoContext(owner, Log));
  if (!gop.foundExisting) gop.valuePtr.become(Log.init());
  return gop.valuePtr;
}

function markAllRouteChildrenFailed(self: DevServer, routeIndex: u32): void {
  let next: u32 | null = self.router.routePtr(routeIndex).firstChild;
  for (;;) {
    if (next === null) break;
    const route = self.router.routePtr(next);
    const { bundle, nextSibling } = route;
    if (bundle !== null) routeBundlePtr(self, bundle).serverState = State.PossibleBundlingFailures as State;
    markAllRouteChildrenFailed(self, next);
    next = nextSibling;
  }
}

const CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
