"use on demand";
import { type Bytes, kept, startsWith } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { errGeneric } from "../../../bun-core/output.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import { flush } from "../../../model/core/output.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";
import type { Graphs } from "./incremental-graph.ts";
import type { DevServer } from "./render.ts";
import { type FileKind, InsertionHandler } from "../router/index.ts";
import type { TinyLog } from "../router/tiny-log.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

export class GraphsAsInsertionHandler extends InsertionHandler {
  constructor(readonly it: Pinned<Graphs>) {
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

export const enum OpaqueFileIdOrOptionalKind {
  Id,
  Optional,
}
export type OpaqueFileIdOrOptional =
  | { readonly kind: OpaqueFileIdOrOptionalKind.Id; readonly value: u32 }
  | { readonly kind: OpaqueFileIdOrOptionalKind.Optional; readonly value: u32 | null };

export function opaqueFileIdOrOptionalFrom(v: u32 | null): OpaqueFileIdOrOptional {
  return { kind: OpaqueFileIdOrOptionalKind.Optional, value: v };
}

/**
 * The page and layout files of a route whose router type also runs them in the browser
 * (`clientPages`), as absolute paths. Empty for any other route.
 */
export class ClientPageFiles implements Value {
  constructor(
    readonly page: Bytes | null,
    /** From the inner-most layout to the root one. */
    readonly layouts: Pinned<Vec<Bytes>>,
  ) {}

  static default(): ClientPageFiles {
    return new ClientPageFiles(null, new Vec<Bytes>());
  }
}

/** The server matches its own routes first, so it never serves this page. */
function reportHiddenPage(routePath: Bytes, relPath: Bytes): void {
  errGeneric('The server has a route "{}", which hides the page {}', [asUtf8(routePath), asUtf8(relPath)]);
  flush();
}

/**
 * Reports each page that a route of the server hides: a route with the same path as a page
 * that has no parameter.
 */
export function reportPagesHiddenByServerRoutes(self: DevServer): void {
  const server = self.server;
  if (server === null) return;
  const keys = self.graphs.server.bundledFiles.inner.getKeys();
  const all = self.router.staticRoutes.inner.keys.all();
  const all2 = self.router.staticRoutes.inner.values.all();
  const count = Math.min(all.length, all2.length);
  for (let i = 0; i < count; i++) {
    const routePath = all[i];
    const routeIndex = all2[i];
    if (!server.hasRoute(routePath)) continue;
    const page = self.router.routePtr(routeIndex).filePage;
    if (page === null) continue;
    const buf = pinned(GenericPath.new());
    const relPath = relativePath(self, buf, keys[genericIndexGet<u32>(fromOpaqueFileId(page))]);
    reportHiddenPage(routePath, relPath);
  }
}

export function clientPageFiles(self: DevServer, routeIndex: u32): ClientPageFiles {
  let route = self.router.routePtr(routeIndex);
  if (!self.router.typePtrConst(route.type).clientPages) return ClientPageFiles.default();
  const keys = self.graphs.server.bundledFiles.inner.getKeys();
  const path = (id: u32): Bytes => kept(keys[genericIndexGet<u32>(fromOpaqueFileId(id))]);
  const filePage = route.filePage;
  const files = new ClientPageFiles(filePage !== null ? path(filePage) : null, new Vec<Bytes>());
  for (;;) {
    const id = route.fileLayout;
    if (id !== null) files.layouts.push(path(id));
    const parent = route.parent;
    if (parent === null) break;
    route = self.router.routePtr(parent);
  }
  return files;
}

export function toOpaqueFileId(index: u32): u32 {
  return genericIndexInit<u32>(genericIndexGet(index));
}

export function fromOpaqueFileId(id: u32): u32 {
  return genericIndexInit<u32>(genericIndexGet(id));
}

/** Returns posix style path, suitible for URLs and reproducible hashes. */
export function relativePath(self: DevServer, relativePathBuf: Pinned<GenericPath<Pinned<HeapBackend>>>, path: Bytes): Bytes {
  return routerGlueRelativePath(self.graphs.root, relativePathBuf, path);
}

/** `DevServer.relativePath`, given `Graphs.root`. */
export function routerGlueRelativePath(root: Bytes, relativePathBuf: Pinned<GenericPath<Pinned<HeapBackend>>>, path: Bytes): Bytes {
  if (!isAbsolute(path)) return path;
  if (path.length > root.length && path[root.length] === ch("/") && startsWith(path, root)) return path.subarray(root.length + 1);
  relativePathBuf.become(GenericPath.relative(root, path).intoPortable());
  return relativePathBuf.asSlice();
}
