import * as b from "../../../codegen/bindgen-lib.ts";

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const bytes = b.bytes({ from: ["buffer"] });
const text = b.string.utf8.optional;
const stat = { args: { index: b.u8 }, returns: b.u64.asBigInt } as const;

export const DTLSVerify = b.enumeration(["none", "optional", "required"]);

export const DTLSContext = b.class({
  rustPath: "crate::node::dtls::Context",
  refCounted: true,
  estimatedSize: true,
  construct: { args: { isServer: b.bool }, ...heap },
  internalFields: ["sni", "psk"],
  proto: {
    addCACert: { args: { pem: b.string.utf8 }, rustName: "add_ca_cert", ...heap },
    isServer: { getter: b.bool },
    loadDefaultCAs: { rustName: "load_default_cas", ...js },
    setALPN: { args: { protocols: bytes }, rustName: "set_alpn", ...heap },
    setCert: { args: { pem: b.string.utf8 }, ...js },
    setCiphers: { args: { ciphers: b.string.utf8 }, ...heap },
    setECDHCurve: { args: { curve: b.string.utf8 }, rustName: "set_ecdh_curve", ...heap },
    setKey: { args: { pem: b.string.utf8, passphrase: b.string.utf8.nullable }, ...js },
    setPSK: {
      args: { lookup: b.callable, identities: bytes, hint: b.string.utf8.optional },
      rustName: "set_psk",
      passThis: true,
      ...heap,
    },
    setSessionIdContext: { args: { id: b.string.utf8 } },
    setSNIContexts: {
      args: { entries: b.jsArray, callback: b.callable.optional },
      rustName: "set_sni_contexts",
      passThis: true,
      ...js,
    },
    setSRTP: { args: { profiles: b.string.utf8 }, rustName: "set_srtp", ...heap },
    setTicketKeys: { args: { keys: bytes }, ...heap },
    setVerify: { args: { verify: DTLSVerify } },
  },
});

export const DTLSEndpointOptions = b.dictionary(
  {
    mtu: b.u32.validateInteger(256, 65535).default(1200),
    ipv6Only: { type: b.bool.default(false), expected: ["boolean"] },
    reusePort: { type: b.bool.default(false), expected: ["boolean"] },
    udpReceiveBufferSize: b.u32.validateInteger(1, 0xffffffff).optional,
    udpSendBufferSize: b.u32.validateInteger(1, 0xffffffff).optional,
    udpTTL: { type: b.u32.validateInteger(1, 255).optional, rustName: "udp_ttl" },
    handshakeTimeout: b.u64.validateInteger(0, Number.MAX_SAFE_INTEGER).default(60000),
    maxSessions: b.u32.validateInteger(0, 0xffffffff).nullable.default(10000),
    maxSessionsPerHost: b.u32.validateInteger(0, 0xffffffff).nullable.default(1000),
  },
  { reportedAs: "options" },
);

export const DTLSEndpointHandle = b.class({
  rustPath: "crate::node::dtls::Endpoint",
  refCounted: true,
  finalize: true,
  thisValue: "this_value",
  construct: {
    args: { options: DTLSEndpointOptions, owner: b.object, dispatch: b.callable },
    passStructure: true,
    ...js,
  },
  internalFields: ["owner", "dispatch", "context"],
  proto: {
    address: { getter: b.any.returning("object", "undefined"), ...js },
    bind: { args: { host: b.string.utf8, port: b.u16 }, ...js },
    bound: { getter: b.bool },
    busy: { getter: b.bool, setter: true },
    close: {},
    connect: {
      args: {
        context: DTLSContext.withValue,
        host: b.string.utf8,
        port: b.u16,
        servername: b.string.utf8.optional,
        verifyHost: b.string.utf8,
        session: b.any,
      },
      returns: b.any.returning("object"),
      passThis: true,
      ...js,
    },
    destroyed: { getter: b.bool },
    listen: { args: { context: DTLSContext.withValue }, passThis: true, ...js },
    listening: { getter: b.bool },
    sessionCount: { getter: b.usize },
    stat,
  },
});

export const DTLSSessionHandle = b.class({
  rustPath: "crate::node::dtls::Session",
  refCounted: true,
  thisValue: "this_value",
  internalFields: ["owner", "dispatch", "context", "thrown"],
  proto: {
    alpnProtocol: { getter: text },
    cipher: { getter: b.any.returning("object", "undefined"), ...js },
    close: {},
    closing: { getter: b.bool },
    destroy: {},
    destroyed: { getter: b.bool },
    exportKeyingMaterial: {
      args: { length: b.u32, label: b.string.utf8, context: bytes.optional },
      returns: b.bufferSource,
      ...heap,
    },
    handshaking: { getter: b.bool },
    hasKeylogListener: { getter: b.bool, setter: true },
    hasMessageListener: { getter: b.bool, setter: true },
    open: { getter: b.bool },
    owner: { internalField: "owner", setter: true },
    peerCertificates: { returns: b.any.returning("object"), ...js },
    protocol: { getter: text },
    remoteAddress: { getter: b.any.returning("object"), ...js },
    reused: { getter: b.bool },
    send: { args: { data: bytes }, returns: b.u32, ...heap },
    servername: { getter: text },
    session: { getter: b.bufferSource.optional, ...heap },
    srtpProfile: { getter: text },
    start: { returns: text },
    stat,
    verifyError: { getter: text },
  },
});
