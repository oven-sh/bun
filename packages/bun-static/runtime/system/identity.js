// The program tells a TLSSocket by its constructor or its prototype, which fails for one of the engine's. See refusalOfClient in engine.js.
// Spelled: \bTLSSocket\b((?<=\bconstructor\s*[!=]==?\s*([^\s;,]{1,60}\.)?TLSSocket)|\s*[!=]==?\s*[\w$.?]*\.constructor\b|\.prototype(\.isPrototypeOf\b|\s*[!=]=|(?![\w.[])(?<=([!=]=\s*|isPrototypeOf\.call\()([^\s;,]{1,60}\.)?TLSSocket\.prototype)))
