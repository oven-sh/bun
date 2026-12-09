"use on demand";
import { countWaiting, isHeldBody, letGoOfBody } from "../../../rust/bodies.ts";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, startsWith } from "../../../rust/bytes.ts";
import { finishHashing, newHashing } from "../../../rust/calls.ts";
import { Ref, USIZE_MAX, caught } from "../../../rust/core.ts";
import { feedLater, whenFed } from "../../../rust/hashing.ts";
import { isInstalling } from "../../../rust/threads.ts";
import { pinned } from "../../../rust/vec.ts";
import { offerWindow } from "../../../rust/zlib.ts";
import { letters } from "dough";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { OF_TEXT_TABLE, READ_TAR_TABLE } from "../../common/tables.ts";
import { Encoding } from "../../http-types/encoding.ts";
import { type Decompressor, DecompressorKind, UnfinishedStream, decompressorDecompressChunk } from "../../http/decompressor.ts";
import { ThrownHttpErrorError } from "../../http/error.ts";
import { HTTPRequestBodyKind } from "../../http/httprequest-body.ts";
import type { HTTPResponseMetadata } from "../../http/index.ts";
import { HTTPStage, InternalState, InternalStateFlags } from "../../http/internal-state.ts";
import { ChunkedDecoder } from "../../http1/chunked.ts";
import { ResponseParser } from "../../http1/response.ts";
import type { ExtractTarball } from "../../install/extract-tarball.ts";
import { TAG_SHA512 } from "../../install/integrity.ts";
import {
  JobKind,
  TarballSourceKind,
  type Task as InstallPackageManagerTaskTask,
  taskCallback,
} from "../../install/package-manager-task.ts";
import { IS_VERIFIED } from "./integrity.ts";
import { leaveRoom, passingRoom } from "./npm.ts";
import { byFirstThread } from "../threading.ts";
import { Batch, threadPoolSchedule } from "../threading/thread-pool.ts";
import { uniqueIntoRaw } from "../../ptr/index.ts";
import type { Task as ThreadingThreadPoolTask } from "../../threading/thread-pool.ts";

export function inflated(metadata: HTTPResponseMetadata, body: Bytes): Pinned<Buf> | null {
  if (!startsWith(body, READ_TAR_TABLE) || metadata.header(letters("content-encoding")) === null) return null;
  const whole = pinned(new MutableString(passingRoom(4 * body.length)));
  const result = caught(
    () =>
      decompressorDecompressChunk(
        new Ref<Decompressor>({ kind: DecompressorKind.None }),
        Encoding.Gzip,
        body,
        whole,
        USIZE_MAX,
        true,
        UnfinishedStream.Reject,
      ),
    ThrownHttpErrorError,
  );
  if (!(result instanceof ThrownHttpErrorError)) {
    leaveRoom(whole.list);
    return whole.list;
  }
  using state = pinned(
    new InternalState(
      ResponseParser.default().moved(),
      /* metadata */ null,
      InternalStateFlags.new().moved(),
      /* transferEncoding */ Encoding.Identity,
      Encoding.Gzip,
      ChunkedDecoder.default(),
      { kind: DecompressorKind.None },
      /* decodedBody */ MutableString.initEmpty().moved(),
      /* compressedBody */ MutableString.initEmpty().moved(),
      /* compressedBodyConsumed */ 0,
      /* totalDecompressed */ 0,
      /* compressionRatio */ null,
      /* contentLength */ 0,
      /* keepaliveReuseMs */ null,
      body.length,
      /* requestBody */ OF_TEXT_TABLE,
      /* originalRequestBody */ { kind: HTTPRequestBodyKind.Bytes, value: NOTHING },
      /* requestSentLen */ 0,
      /* partialRequestHead */ new Buf(),
      /* fail */ null,
      /* connectErrno */ null,
      /* dnsHostname */ null,
      /* requestStage */ HTTPStage.Pending,
      /* responseStage */ HTTPStage.Pending,
      /* certificateInfo */ null,
    ),
  );
  state.decompressBytes(body, true, USIZE_MAX, UnfinishedStream.Reject);
  return pinned(state.decodedBody.list.taken());
}

/** Tarballs are hashed several at a time. Manifests lead to more work. */
export function intoBatch(it: InstallPackageManagerTaskTask): Batch {
  const raw = uniqueIntoRaw(it);
  raw!.threadpoolTask.owner = raw!;
  const task: Pinned<ThreadingThreadPoolTask> | null = raw!.threadpoolTask;
  const job = raw!.job;
  let tarball: Pinned<ExtractTarball> | null;
  let body: Bytes;
  if (job.kind === JobKind.Extract && job.source.kind === TarballSourceKind.Network && job.source.value !== null) {
    const jobTarball = job.tarball;
    const network = job.source.value;
    tarball = jobTarball;
    body = network.responseBuffer.list.bytes();
  } else if (job.kind === JobKind.PackageManifest) {
    const network = job.network;
    tarball = null;
    body = network.responseBuffer.list.bytes();
  } else {
    return Batch.of(() => {
      taskCallback(task);
    });
  }
  const tarball2: Pinned<ExtractTarball> | null = tarball;
  const size = body.length;
  const held: Bytes = isHeldBody(body) ? body : OF_TEXT_TABLE;
  countWaiting(size);
  const run = (): void => {
    taskCallback(task);
    byFirstThread(() => {
      countWaiting(0 - size);
      letGoOfBody(held);
    });
  };
  if (tarball2 === null) return Batch.ofWhatIsUrgent(run);
  if (tarball2.skipVerify || tarball2.integrity.tag !== TAG_SHA512 || !isInstalling()) return Batch.of(run);
  const hashing = newHashing("SHA512");
  feedLater(hashing, body);
  whenFed(hashing, (): void => {
    const digest: Bytes = zeros(64);
    finishHashing(hashing, digest);
    const isVerified = isSame(digest, tarball2.integrity.value);
    threadPoolSchedule(
      Batch.of((): void => {
        const localkey = IS_VERIFIED();
        localkey.value = isVerified;
        offerWindow(true);
        run();
        offerWindow(false);
        const localkey2 = IS_VERIFIED();
        localkey2.value = false;
      }),
    );
  });
  return Batch.ofWhatComesLater();
}
