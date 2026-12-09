"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { NOTHING } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, filled, vecOf } from "../../../rust/vec.ts";
import { BodySizeKind, CallbackKind, HTTPClientResult, NetworkTask, PooledSocket } from "../../ahead.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { HiveBitSet, type HiveRef } from "../../collections/index.ts";
import { dropAsyncHTTP, dropPackageManagerTaskTask, dropTarballStream } from "../../common/members.ts";
import { Store } from "../../http/signals.ts";
import type { Task } from "../../install/package-manager-task.ts";
import { InternalSocketKind } from "../../uws-sys/socket.ts";

function dropNetworkTask(networkTask: Pinned<NetworkTask>): void {
  const http = networkTask.http;
  if (http !== null) dropAsyncHTTP(http);
  const tarballStream = networkTask.tarballStream;
  if (tarballStream !== null) dropTarballStream(tarballStream);
}

export class HiveArray<T, CAPACITY extends number> implements Value {
  constructor(
    readonly used: Inline<Pinned<HiveBitSet<CAPACITY>>>,
    readonly slots: Inline<Pinned<Vec<T | null>>>,
  ) {}

  static newBoxed<T, CAPACITY extends Exact<number>>(capacity: CAPACITY): Pinned<HiveArray<T, CAPACITY>> {
    "use inline";
    return new HiveArray<T, CAPACITY>(HiveBitSet.initEmpty(capacity), vecOf(filled(capacity, null)));
  }

  at(this: Pinned<HiveArray<T, CAPACITY>>, index: u16): T | null {
    return this.slots.room[index];
  }

  claim<U extends boolean>(this: Pinned<HiveArray<PooledSocket<U>, CAPACITY>>): HiveSlot<PooledSocket<U>, CAPACITY> | null {
    const index = this.used.findFirstUnset();
    if (index === null) return null;
    const slot = new PooledSocket<U>(
      /* httpSocket */ { kind: InternalSocketKind.Detached },
      /* hostnameBuf */ new Uint8Array(128),
      /* hostnameLen */ 0,
      /* port */ 0,
      0,
      /* parkSeq */ 0n,
      false,
      0,
      /* sslConfigHash */ 0n,
      /* owner */ null,
      /* proxyTunnel */ null,
      /* targetHostname */ NOTHING,
      /* targetPort */ 0,
      /* proxyAuthHash */ 0n,
      /* h2Session */ null,
      /* poolId */ 0n,
      /* idleTimeoutSeconds */ 0,
      /* reuseDeadlineNs */ 0n,
      /* endpoints */ null,
    );
    this.used.set(index);
    this.slots.room[index] = slot as PooledSocket<U> | null;
    return new HiveSlot<PooledSocket<U>, CAPACITY>(slot);
  }

  put(this: Pinned<HiveArray<T, CAPACITY>>, value: T | null): boolean {
    const all = this.slots.all();
    const index = positionFrom(0, all.length, i => all[i] === value);
    if (index === null) return false;
    this.slots.room[index] = null;
    this.used.unset(index);
    return true;
  }
}

export class HiveSlot<T, CAPACITY extends number> implements Value {
  constructor(readonly slot: T) {}

  write<T extends { become(other: T): void }>(this: HiveSlot<T, CAPACITY>, value: T): T {
    "use inline";
    this.slot.become(value);
    return this.slot;
  }
}

export function fallbackGetInit(value: Pinned<HiveRef>): Pinned<HiveRef> {
  return value;
}

export function fallbackClaim(): HiveSlot<Pinned<NetworkTask>, 128> {
  return new HiveSlot<Pinned<NetworkTask>, 128>(
    new NetworkTask(
      /* http */ null,
      /* response */ new HTTPClientResult(
        /* body */ NOTHING,
        /* bodyOwned */ new Buf(),
        /* hasMore */ false,
        /* fail */ null,
        /* metadata */ null,
        { kind: BodySizeKind.Unknown },
        /* connectErrno */ null,
        /* proxyConnectResponse */ null,
      ),
      /* taskId */ 0n,
      /* urlBuf */ NOTHING,
      /* headerBuf */ NOTHING,
      /* retried */ 0,
      new MutableString(new Buf()),
      { kind: CallbackKind.LocalTarball },
      /* next */ null,
      /* tarballStream */ null,
      /* streamingExtractTask */ null,
      /* streamingCommitted */ false,
      /* signalStore */ new Store(false),
    ),
  );
}

export function fallbackPut(value: Pinned<NetworkTask> | null): void {
  dropNetworkTask(value!);
}

export function fallbackPut_PackageManagerTaskTask64(value: Task | null): void {
  dropPackageManagerTaskTask(value!);
}
