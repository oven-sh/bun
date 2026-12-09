"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { nextMultipleOf } from "../../../../rust/integers.ts";
import { storedAll } from "../../../../rust/pointers.ts";
import { storedRecords } from "../../../../rust/records.ts";
import { finishInstaller, installAhead, isInstalling } from "../../../../rust/threads.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { int, load64, store64, subarray, u64 } from "dough";
import {
  SERIALIZER_HEADER_BYTES,
  SizeHint,
  ThrownInstallErrorError,
  ThrownSysErrorError,
  builderStringHash,
  errorFromSysErrorError,
  installErrorErrorName as errorName,
  serializerLoadByFileId,
  serializerReadAll,
  serializerSave,
  stringSlice,
} from "../../../ahead.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import type { Fd } from "../../../bun-core/util.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
} from "../../../collections/zig-hash-map.ts";
import { DependencyVersionValueKind, behaviorIsOptionalPeer } from "../../../install-types/resolver-hooks.ts";
import { invalid_package_id } from "../../../install/index.ts";
import type { ManifestCacheKey, PackageManifest, PackageVersion, Scope } from "../../../install/npm.ts";
import { packageManagerRealGet, verboseInstall } from "../../../install/package-manager.ts";
import type { TemporaryDirectory } from "../../../install/package-manager/package-manager-directories.ts";
import { flush } from "../../core/output.ts";
import { leaveRoom, passingRoom } from "../npm.ts";
import { byFirstThread } from "../../threading.ts";
import type { ExternalString } from "../../../semver/index.ts";
import type { VersionType } from "../../../semver/version.ts";
import type { File } from "../../../sys/file.ts";

const enum AheadKind {
  OnItsWay,
  Here,
  Taken,
}
type Ahead =
  | { readonly kind: AheadKind.OnItsWay }
  | { readonly kind: AheadKind.Here; readonly first: u64; readonly second: Pinned<PackageManifest> | null }
  | { readonly kind: AheadKind.Taken };

class Loading implements Value {
  constructor(
    readonly all: Inline<Pinned<HashMap<u64, Ahead, AutoHashContext, typeof OfAutoHashContext22>>>,
    public rowsSeen: usize,
    /** How many more have been in the cache than not */
    public luck: int,
  ) {}

  static default(): Loading {
    return new Loading(HashMap.default2(OfAutoHashContext22), 0, 0);
  }
}

const LOADING: Gc<Ref<Pinned<Loading> | null>> = new Ref<Pinned<Loading> | null>(null);

function SerializerLoading(): Pinned<Loading> {
  "use inline";
  if (LOADING.value === null) LOADING.value = Loading.default();
  return LOADING.value!;
}

/** For the dependencies that wait for their turn */
function loadAhead(cacheDir: Fd): void {
  const manager = packageManagerRealGet()!;
  const buffers = manager.lockfile.buffers;
  const wanted = pinned(new Vec<[u64, Pinned<Buf>, Pinned<Scope>]>());
  const end = Math.min(buffers.dependencies.length, buffers.resolutions.length);
  const loading = SerializerLoading();
  const old = loading.rowsSeen;
  loading.rowsSeen = end as usize;
  for (let row = old; row < end; row++) {
    const dependency = buffers.dependencies.room[row];
    const x = dependency.version.value;
    let name: Bytes;
    if (x.kind === DependencyVersionValueKind.Npm) name = stringSlice(x.value.name, buffers.stringBytes.bytes());
    else if (x.kind === DependencyVersionValueKind.DistTag) name = stringSlice(x.value.name, buffers.stringBytes.bytes());
    else continue;
    const id = builderStringHash(name);
    if (
      buffers.resolutions.room[row] === invalid_package_id &&
      !behaviorIsOptionalPeer(dependency.behavior) &&
      !SerializerLoading().all.containsKey(id, autoHashContextCtxHash_U64)
    ) {
      SerializerLoading().all.insert(id, { kind: AheadKind.OnItsWay });
      wanted.push([id, Buf.of(name), manager.options.scopeForPackageName(name)]);
    }
  }
  const count = Math.trunc((wanted.length + 4 - 1) / 4);
  for (let i = 0; i < count; i++) {
    const from = i * 4;
    const to = Math.min(i * 4 + 4, wanted.length);
    const some = subarray(wanted.room, from, to);
    installAhead(given => {
      const found = pinned(new Vec<[u64, u64, Pinned<PackageManifest> | null]>());
      found.reserve(some.length);
      for (const [id, name, scope] of some) found.push([id, scope.urlHash, serializerLoadByFileId(scope, cacheDir, name.bytes(), id)]);
      byFirstThread(() => {
        const packageManifests = found.all();
        for (const [id, from2, it] of packageManifests) {
          SerializerLoading().all.insert(id, { kind: AheadKind.Here, first: from2, second: it });
        }
      });
    });
  }
}

export function loadByFileId(scope: Pinned<Scope>, cacheDir: Fd, name: Bytes, fileId: u64): Pinned<PackageManifest> | null {
  if (!isInstalling()) return serializerLoadByFileId(scope, cacheDir, name, fileId);
  if (SerializerLoading().luck > 0) loadAhead(cacheDir);
  for (;;) {
    const ahead = SerializerLoading().all.get(fileId, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
    if (!(ahead !== null && ahead.kind === AheadKind.OnItsWay)) break;
    finishInstaller();
  }
  const insert = SerializerLoading().all.insert(fileId, { kind: AheadKind.Taken });
  let found: Pinned<PackageManifest> | null;
  done: {
    if (insert !== null && insert.kind === AheadKind.Here) {
      const from = insert.first;
      const it = insert.second;
      if (from === scope.urlHash) {
        found = it !== null && isSame(it.getName(), name) ? it : null;
        break done;
      }
    }
    found = serializerLoadByFileId(scope, cacheDir, name, fileId);
  }
  SerializerLoading().luck += found !== null ? 1 : -1;
  return found;
}

export function write(it: Pinned<PackageManifest>, registry: ManifestCacheKey, writer: Pinned<Buf>): true | ThrownInstallErrorError {
  const strings = it.externalStrings.length + it.externalStringsForVersions.length + it.externStringsBinEntries.length;
  const versions = it.versions.length * 56 + it.packageVersions.length * 248;
  writer.become(passingRoom(0x200 + it.stringBuf.length + versions + strings * 16 + it.bundledDepsBuf.length * 8));
  writer.addText(SERIALIZER_HEADER_BYTES);
  writer.add64(registry.urlHash);
  writer.add64(registry.urlLen);
  writer.resize(nextMultipleOf(writer.length, 8), 0);
  writer.add(
    storedAll([it.pkg], 120, (npmPackage, to, at) => {
      npmPackage.store(to, at);
    }),
  );
  writer.add64(u64(it.stringBuf.length));
  writer.add(it.stringBuf);
  writeArray_VersionTypeU64(writer, it.versions);
  writeArray(writer, it.externalStrings);
  writeArray(writer, it.externalStringsForVersions);
  writeArray_PackageVersion(writer, it.packageVersions);
  writeArray(writer, it.externStringsBinEntries);
  writeArray_U64(writer, it.bundledDepsBuf);
  return true;
}

export function loadByFile(scope: Pinned<Scope>, file: Pinned<File>): Pinned<PackageManifest> | null | ThrownInstallErrorError {
  const bytes = pinned(passingRoom(0));
  let x: usize;
  try {
    x = file.readToEndWithArrayList(bytes, SizeHint.UnknownSize);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
  }
  leaveRoom(bytes);
  let manifest: Pinned<PackageManifest> | null;
  if (bytes.length < SERIALIZER_HEADER_BYTES.length) {
    manifest = null;
  } else {
    const result = serializerReadAll(bytes.bytes(), scope);
    if (result instanceof ThrownInstallErrorError) return result;
    manifest = result;
  }
  return manifest !== null && manifest.versions.length !== 0 ? manifest : null;
}

function writeArray(out: Pinned<Buf>, array: Lasting<ExternalString[]>): void {
  const len = array.length * 16;
  out.add64(u64(len));
  if (len > 0) {
    out.resize(nextMultipleOf(out.length, 8), 0);
    const at = out.length;
    out.resize(at + len, 0);
    storedAll(
      array,
      16,
      (externalString, to, at2) => {
        externalString.store(to, at2);
      },
      out.room.subarray(at, out.length),
    );
  }
}

function writeArray_PackageVersion(out: Pinned<Buf>, array: Lasting<PackageVersion[]>): void {
  const len = array.length * 248;
  out.add64(u64(len));
  if (len > 0) {
    out.resize(nextMultipleOf(out.length, 8), 0);
    const at = out.length;
    out.resize(at + len, 0);
    storedRecords(
      array,
      248,
      (packageVersion, to, at2) => {
        packageVersion.store(to, at2);
      },
      out.room.subarray(at, out.length),
    );
  }
}

function writeArray_U64(out: Pinned<Buf>, array: Lasting<u64[]>): void {
  const len = array.length * 8;
  out.add64(u64(len));
  if (len > 0) {
    out.resize(nextMultipleOf(out.length, 8), 0);
    const at = out.length;
    out.resize(at + len, 0);
    storedAll(
      array,
      8,
      (bytes, to, at2) => {
        store64(to, at2, load64(to, at2) | bytes);
      },
      out.room.subarray(at, out.length),
    );
  }
}

function writeArray_VersionTypeU64(out: Pinned<Buf>, array: Lasting<VersionType<u64>[]>): void {
  const len = array.length * 56;
  out.add64(u64(len));
  if (len > 0) {
    out.resize(nextMultipleOf(out.length, 8), 0);
    const at = out.length;
    out.resize(at + len, 0);
    storedAll(
      array,
      56,
      (versionType, to, at2) => {
        versionType.storeU64(to, at2);
      },
      out.room.subarray(at, out.length),
    );
  }
}

/** To show a manifest to another thread takes longer than to write it. */
export function saveAsync(it: Pinned<PackageManifest>, registry: ManifestCacheKey, tempDir: TemporaryDirectory): void {
  const result = serializerSave(it, registry, tempDir);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (verboseInstall()) {
      const all = it.getName();
      const p = errorName(err);
      printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Error caching manifest for ${asUtf8(all)}: ${p}\n`);
      flush();
      flush();
    }
  }
}
