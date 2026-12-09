"use on demand";
import { dropPendingRequestRefPtrHtmlBundleRoute } from "../members.ts";
import { type ServePluginsState, ServePluginsStateKind } from "./server-body.ts";

export function dropServePluginsState(servePluginsState: ServePluginsState): void {
  if (servePluginsState.kind === ServePluginsStateKind.Pending) {
    const plugin = servePluginsState.plugin;
    if (plugin !== null) plugin.drop();
    for (const htmlBundleRoute of servePluginsState.htmlBundleRoutes.all()) dropPendingRequestRefPtrHtmlBundleRoute(htmlBundleRoute);
  }
}
