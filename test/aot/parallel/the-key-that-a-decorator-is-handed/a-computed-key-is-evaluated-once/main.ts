const log: string[] = [];
function note<T>(word: T): T {
  log.push(String(word));
  return word;
}
function mark(_target: unknown, _key: string, _more?: unknown) {
  log.push("mark:" + _key);
}
function told(): string {
  return log.splice(0).join(",");
}
const K = {
  get a(): "a" {
    return note("a");
  },
  get b(): "b" {
    return note("b");
  },
  get c(): "c" {
    return note("c");
  },
};
class StaticField {
  @mark static [K.a]: unknown = note("value");
  static other = note("other");
}
console.log("static field    ", told());
class StaticFieldWithoutValue {
  @mark static [K.a]: unknown;
  static other = note("other");
}
console.log("without a value ", told());
class InstanceField {
  @mark [K.a]: unknown = note("value");
  other = note("other");
}
console.log("instance field  ", told());
new InstanceField();
console.log("  constructed   ", told());
class Method {
  @mark [K.a]() {}
  static other = note("other");
}
console.log("method          ", told());
class StaticMethod {
  @mark static [K.a]() {}
  static other = note("other");
}
console.log("static method   ", told());
class Getter {
  @mark get [K.a]() {
    return 1;
  }
  static other = note("other");
}
console.log("getter          ", told());
class Two {
  @mark static [K.a]: unknown = note("first");
  static [K.b]: unknown = note("plain");
  @mark static [K.c]: unknown = note("second");
}
console.log("two and one     ", told());
export {};
