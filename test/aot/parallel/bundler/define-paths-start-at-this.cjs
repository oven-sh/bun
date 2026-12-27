// Flags: --define=this.one=1 --define=this.count=state.count --define=SELF=this --drop=this.log
// Reference: bun build --compile
// A top-level `this` that starts no defined path stays the exports.
globalThis.state = { count: 3 };
this.one = 5;
this.other = 6;
this.count++;
this.log(missing);
console.log(this.one, this?.["one"], state.count, typeof this.log, JSON.stringify(exports), SELF === exports);
