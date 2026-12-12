import * as b from "../../../codegen/bindgen-lib.ts";
import { SocketAddress } from "../../socket/SocketAddress.bind.ts";

const js = { capability: "js", throws: true } as const;
const objectIfOpen = { returns: b.any.returning("object", "undefined"), ...js } as const;
const certificate = { returns: b.any.returning("Buffer", "undefined"), ...js } as const;
const address = { returns: b.any.returning("SocketAddress", "undefined"), capability: "js" } as const;
// The state lies in a buffer that the library reads through a DataView.
const writesState = { writes: ["TypedArrayElements", "ExternalState"] } as const;

/** `internalBinding("quic").Endpoint` of Node. */
export const QuicEndpoint = b.class({
  rustPath: "crate::node::quic::QuicEndpoint",
  thisValue: "this_value",
  construct: { passStructure: true, args: { options: b.any }, capability: "js", throws: true, length: 0 },
  proto: {
    address,
    closeGracefully: { capability: "js", passThis: true },
    connect: {
      ...objectIfOpen,
      args: { address: SocketAddress, options: b.any, sessionTicket: b.any },
      passThis: true,
    },
    listen: { ...js, args: { options: b.any }, passThis: true },
    markBusy: { args: { busy: b.bool.loose }, ...writesState },
    releaseSocket: { capability: "js" },
    setSNIContexts: { ...js, args: { entries: b.any, replace: b.bool } },
  },
});

export const QuicSession = b.class({
  rustPath: "crate::node::quic::QuicSession",
  thisValue: "this_value",
  proto: {
    applicationOptions: { returns: b.any.returning("object"), ...js },
    destroy: { ...js, args: { options: b.any } },
    getAlpnProtocol: { returns: b.any.returning("string", "null"), ...js },
    getCertificate: certificate,
    getEphemeralKey: objectIfOpen,
    getLocalAddress: address,
    getPeerCertificate: certificate,
    getRemoteAddress: address,
    getServername: { returns: b.any.returning("string", "boolean", "null"), ...js },
    gracefulClose: { ...js, args: { options: b.any } },
    localTransportParams: objectIfOpen,
    openStream: { ...objectIfOpen, args: { direction: b.any, body: b.any }, passThis: true },
    remoteTransportParams: objectIfOpen,
    sendDatagram: { ...js, args: { data: b.any }, returns: b.any.returning("bigint") },
    updateKey: { returns: b.bool },
  },
});

export const QuicStream = b.class({
  rustPath: "crate::node::quic::QuicStream",
  thisValue: "this_value",
  proto: {
    abortForDestroy: { args: { stopSendingCode: b.any, resetCode: b.any }, capability: "js" },
    attachSource: { ...js, args: { source: b.any } },
    destroy: { ...js, args: { error: b.any } },
    endWrite: { capability: "js" },
    getPriority: { returns: b.u32 },
    getReader: { returns: b.self, passThis: true },
    initStreamingSource: { capability: "heap", throws: true, ...writesState },
    pull: { ...js, args: { callback: b.any } },
    resetStream: { args: { code: b.any }, returns: b.bool, capability: "js" },
    sendHeaders: { ...js, args: { kind: b.any, headers: b.any, flags: b.any }, returns: b.any.returning("boolean") },
    setPriority: { ...js, args: { priority: b.any } },
    setWakeup: { args: { callback: b.any }, capability: "js" },
    stopSending: { args: { code: b.any }, capability: "js" },
    write: { ...js, args: { batch: b.any }, returns: b.any.returning("number", "undefined") },
  },
});
