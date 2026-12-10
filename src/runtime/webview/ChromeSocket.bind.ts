import * as b from "../../codegen/bindgen-lib.ts";

/** To let go of it starts the closing handshake, and `did*` hear no more of it. */
export const ChromeSocket = b.native({
  rustPath: "crate::webview::chrome_socket::ChromeSocket",
  cpp: "Bun::CDP::ChromeSocket",
  calledFromCpp: {
    connect: { static: true, args: { url: b.string }, returns: b.self.nullable, capability: "heap" },
    send: { args: { text: b.string }, capability: "js" },
  },
  calledFromRust: {
    didOpen: { capability: "js" },
    didReceive: { args: { utf8: b.byteSpan }, capability: "js" },
    didClose: { args: { code: b.u16 }, capability: "js" },
  },
});
