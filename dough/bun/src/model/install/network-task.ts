"use on demand";
import { letGoOfBody, makeRoomForBody } from "../../../rust/bodies.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { NetworkTask } from "../../ahead.ts";
import { dropAsyncHTTP } from "../../common/members.ts";
import type { AsyncHTTP } from "../../http/async-http.ts";
import { BodySizeKind, type HTTPClientResult } from "../../http/index.ts";
import type { PackageManifest, Scope } from "../../install/npm.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { TarballStream } from "../../install/tarball-stream.ts";

/** The task that parses it inflates it. */
export function manifestRequest(
  it: Pinned<NetworkTask>,
  pm: PackageManager,
  name: Bytes,
  scope: Pinned<Scope>,
  loaded: Pinned<PackageManifest> | null,
  isOptional: boolean,
  isExtended: boolean,
): AsyncHTTP {
  const request = it.manifestRequest(pm, name, scope, loaded, isOptional, isExtended);
  let requestLives = true;
  try {
    request.client.resultCallback = request.client.resultCallback.withSecond(true);
    requestLives = false;
    return request;
  } finally {
    if (requestLives) dropAsyncHTTP(request);
  }
}

export function notify(it: Pinned<NetworkTask> | null, finished: AsyncHTTP | null, result: Pinned<HTTPClientResult>): void {
  let finishedLives = true;
  try {
    const x = result.metadata !== null;
    const bodySize = result.bodySize;
    if (result.hasMore && x && bodySize.kind === BodySizeKind.ContentLength) {
      const all = bodySize.value;
      if (all < TarballStream.minSize()) makeRoomForBody(it!.responseBuffer.list, all);
    }
    const last = result.bodyOwned.bytes();
    const isCopied = it!.streamingCommitted || (result.metadata === null && it!.responseBuffer.list.length !== 0);
    finishedLives = false;
    NetworkTask.notify(it, finished, result);
    if (isCopied) {
      letGoOfBody(last);
      return;
    }
    return;
  } finally {
    if (finishedLives && finished !== null) dropAsyncHTTP(finished);
  }
}
