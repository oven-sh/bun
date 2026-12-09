"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { type GraphTraceState, TraceImportGoal } from "./index.ts";
import type { DevServer } from "./render.ts";
import { clientPageFiles, fromOpaqueFileId } from "./router-glue.ts";

/** For a framework route. An HTML route is traced from its `bundledFile` in the client graph. */
export function traceAllRouteImports(self: DevServer, routeIndex: u32, gts: Pinned<GraphTraceState>, goal: TraceImportGoal): void {
  let route = self.router.routePtr(routeIndex);
  const routerType = self.router.typePtrConst(route.type);
  // Both framework entry points are considered
  self.graphs.traceImportsSideServer(fromOpaqueFileId(routerType.serverFile), gts, TraceImportGoal.FindCss);
  const id = routerType.clientFile;
  if (id !== null) self.graphs.traceImports(fromOpaqueFileId(id), gts, goal);
  // The route file is considered
  const routeId = route.filePage;
  if (routeId !== null) self.graphs.traceImportsSideServer(fromOpaqueFileId(routeId), gts, goal);
  // For all parents, the layout is considered
  for (;;) {
    const id = route.fileLayout;
    if (id !== null) self.graphs.traceImportsSideServer(fromOpaqueFileId(id), gts, goal);
    const p = route.parent;
    if (p === null) break;
    route = self.router.routePtr(p);
  }
  // A router whose pages also run in the browser: their client graph copies.
  const clientPages = clientPageFiles(self, routeIndex);
  const page = clientPages.page;
  const all: Lasting<Bytes[]> = page !== null ? [page] : [];
  const bytess = clientPages.layouts.all();
  for (const path of all) {
    const index = self.graphs.client.getFileIndex(path);
    if (index !== null) self.graphs.traceImports(index, gts, goal);
  }
  for (const path of bytess) {
    const index = self.graphs.client.getFileIndex(path);
    if (index !== null) self.graphs.traceImports(index, gts, goal);
  }
}
