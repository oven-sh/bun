const kBind: unique symbol = Symbol("kBind");
const kHandle: unique symbol = Symbol("kHandle");
const kOwnsEndpoint: unique symbol = Symbol("kOwnsEndpoint");
const kPrivateConstructor: unique symbol = Symbol("kPrivateConstructor");

export default { kBind, kHandle, kOwnsEndpoint, kPrivateConstructor } as const;
