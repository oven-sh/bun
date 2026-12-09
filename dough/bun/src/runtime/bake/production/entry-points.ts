"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { givenUp } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import { type EntryPointMap, Side } from "../../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError } from "../../../bundler/error.ts";
import { flush } from "../../../model/core/output.ts";
import { GenericPath } from "../../../paths/path.ts";
import { type FileKind, InsertionHandler, fileKindCollisionNoun } from "../router/index.ts";
import type { TinyLog } from "../router/tiny-log.ts";

export class RouteScanAsInsertionHandler extends InsertionHandler {
  constructor(readonly it: Pinned<RouteScan>) {
    super();
  }

  getFileIdForRouter(a: Bytes, b: u32, c: FileKind): u32 {
    return this.it.getFileIdForRouter(a, b, c);
  }

  onRouterSyntaxError(a: Bytes, b: Pinned<TinyLog>): void {
    this.it.onRouterSyntaxError(a, b);
  }

  onRouterCollisionError(a: Bytes, b: u32, c: FileKind): void {
    this.it.onRouterCollisionError(a, b, c);
  }
}

/** Scans routes for `bun build --app`. Counts invalid routes so the build can fail. */
export class RouteScan implements Value {
  constructor(
    public entryPoints: Pinned<EntryPointMap>,
    public invalidRoutes: usize,
  ) {}

  getFileIdForRouter(this: Pinned<RouteScan>, absPath: Bytes, given: u32, given2: FileKind): u32 {
    "use inline";
    let result: u32;
    try {
      result = genericIndexInit(this.entryPoints.getOrPutEntryPoint(absPath, Side.Server));
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      givenUp();
    }
    return result;
  }

  onRouterSyntaxError(this: Pinned<RouteScan>, relPath: Bytes, fail: Pinned<TinyLog>): void {
    "use inline";
    fail.print(relPath);
    this.invalidRoutes++;
  }

  onRouterCollisionError(this: Pinned<RouteScan>, relPath: Bytes, otherId: u32, ty: FileKind): void {
    const p = fileKindCollisionNoun(ty);
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Multiple ${p} matching the same route pattern is ambiguous\n`,
    );
    printTintedTo(Destination.Stderr, c => `  - ${c.blue}${asUtf8(relPath)}${c.r}\n`);
    const self = pinned(
      GenericPath.relative(this.entryPoints.root, this.entryPoints.files.getKeys()[genericIndexGet<u32>(otherId)].getAbsPath()),
    );
    const p03 = self.asSlice();
    printTintedTo(Destination.Stderr, c => `  - ${c.blue}${asUtf8(p03)}${c.r}\n`);
    flush();
  }
}
