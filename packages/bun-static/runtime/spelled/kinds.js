// File has the prototype of Blob, so only the engine can tell the two apart.
// Spelled, without the system library: \bFile\b

if (__mixed)
  addUnlisted("File", Symbol.hasInstance, function (o) {
    if ($is(o, "host")) return !!engine("instanceof", o, this);
    return this !== File && Object.prototype.isPrototypeOf.call(this.prototype, o);
  });
