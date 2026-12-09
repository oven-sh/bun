"use dough";
// Names under `with`

export function subject(it) {
  if (it == null) throw new TypeError($$untold());
  return Object(it);
}

function holderOf(name, objects) {
  for (const it of objects) {
    if (!(name in it)) continue;
    const hidden = it[Symbol.unscopables];
    if (Object(hidden) !== hidden || !hidden[name]) return it;
  }
}

export function readUnder(name, objects, read) {
  const it = holderOf(name, objects);
  return it === undefined ? read() : it[name];
}

export function boundUnder(name, objects, read) {
  const it = holderOf(name, objects), found = it === undefined ? read() : it[name];
  return it === undefined || typeof found !== "function" ? found : (...given) => Reflect.apply(found, it, given);
}

export function deleteUnder(name, objects, remove) {
  const it = holderOf(name, objects);
  return it === undefined ? remove() : Reflect.deleteProperty(it, name);
}

export function placeUnder(name, objects, read, write) {
  const it = holderOf(name, objects);
  return {
    get value() {
      return it === undefined ? read() : it[name];
    },
    set value(next) {
      it === undefined ? write(next) : (name in it, Reflect.set(it, name, next));
    },
  };
}
