import * as b from "../../codegen/bindgen-lib.ts";

/** The promise reactions of `RequestContext<SSL, MUX>`, which C++ tells apart by their address. */
function reactions(mux: boolean, ssl: boolean) {
  const context = `HTTPRequestContext${mux ? "Mux" : ""}${ssl ? "TLS" : ""}`;
  const rustPath = `crate::server::request_context::RequestContext::<${ssl}, ${mux}>`;
  const reaction = (name: string, rustName: string, contextType: b.Type = b.nativePromiseContext(rustPath)) =>
    b.fn({
      export: `Bun__${context}__${name}`,
      args: { value: b.any, context: contextType },
      capability: "js",
      rustPath: `${rustPath}::${rustName}`,
    });
  return [
    reaction("onResolve", "on_resolve"),
    // After an upgrade the cell holds the server, which reports the rejection.
    reaction("onReject", "on_reject", b.nativePromiseContext(rustPath).withValue),
    reaction("onResolveStream", "on_resolve_stream"),
    reaction("onRejectStream", "on_reject_stream"),
  ];
}

export const [onResolve, onReject, onResolveStream, onRejectStream] = reactions(false, false);
export const [onResolveTLS, onRejectTLS, onResolveStreamTLS, onRejectStreamTLS] = reactions(false, true);
export const [onResolveMux, onRejectMux, onResolveStreamMux, onRejectStreamMux] = reactions(true, false);
export const [onResolveMuxTLS, onRejectMuxTLS, onResolveStreamMuxTLS, onRejectStreamMuxTLS] = reactions(true, true);
