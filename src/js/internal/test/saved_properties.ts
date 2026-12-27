// Remembers the own properties of objects that outlive a test file, and puts back what the file changed.

const shapesOf: (objects: object[]) => unknown[] = $newCppFunction(
  "TestEnvironment.cpp",
  "jsFunctionShapesOfObjects",
  1,
);
const indexesOfChanged: (objects: object[], shapes: unknown[]) => number[] = $newCppFunction(
  "TestEnvironment.cpp",
  "jsFunctionIndexesOfChangedObjects",
  2,
);
// Also deletes a property that isn't configurable.
const deleteOwnProperty: (object: object, key: PropertyKey) => boolean = $newCppFunction(
  "TestEnvironment.cpp",
  "jsFunctionDeleteOwnProperty",
  2,
);

// Test files can patch builtins after this module is evaluated, so only use what's captured here, $-private names,
// index loops and null-prototype descriptors.
const { getPrototypeOf, getOwnPropertyDescriptor, defineProperty, isExtensible } = Object;
const { ownKeys } = Reflect;

type Properties = Map<PropertyKey, PropertyDescriptor>;
type Predicate = (object: object, key: PropertyKey) => boolean;

function getDescriptor(object: object, key: PropertyKey): PropertyDescriptor | undefined {
  const descriptor = getOwnPropertyDescriptor(object, key);
  return descriptor && ({ __proto__: null, ...descriptor } as PropertyDescriptor);
}

// `current` inherits from Object.prototype, which a test file may have added to.
function isSame(current: PropertyDescriptor, saved: PropertyDescriptor) {
  const x = $getByIdDirect(current, "value");
  const y = saved.value;
  return (
    (x === y ? x !== 0 || 1 / x === 1 / y : x !== x && y !== y) &&
    $getByIdDirect(current, "get") === saved.get &&
    $getByIdDirect(current, "set") === saved.set
  );
}

// Walks `roots`, the properties of globalThis if it's one of them, every function reachable from those, and their prototypes.
export default function saveProperties(
  roots: object[],
  isTracked: Predicate = () => true,
  isLeftAlone: Predicate = () => false,
) {
  const objects: object[] = [];
  const savedProperties: Properties[] = [];
  const savedPropertyCounts: number[] = [];
  const seen = new $Map<object, true>();
  // Nearly all of the objects are untouched by a test file. Native code tells which ones may not be.
  let shapes: unknown[];
  let alwaysComparedCount: number;

  function save(object: object) {
    if (seen.$has(object)) return;
    seen.$set(object, true);
    const properties: Properties = new $Map();
    const index = objects.length;
    $arrayPush(objects, object);
    $arrayPush(savedProperties, properties);
    $arrayPush(savedPropertyCounts, 0);
    const keys = ownKeys(object);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!isTracked(object, key)) continue;
      const descriptor = getDescriptor(object, key);
      if (!descriptor) continue;
      properties.$set(key, descriptor);
      savedPropertyCounts[index]++;
      const { value, get, set } = descriptor;
      if (
        typeof value === "function" ||
        (typeof value === "object" && value !== null && (object === globalThis || key === "prototype"))
      )
        save(value);
      if (get) save(get);
      if (set) save(set);
    }
    const prototype = getPrototypeOf(object);
    if (prototype) save(prototype);
  }

  function restoreProperties(object: object, properties: Properties, size: number) {
    const keys = ownKeys(object);
    let found = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const saved = properties.$get(key);
      if (saved) found++;
      if (isLeftAlone(object, key)) continue;
      if (!saved) {
        if (isTracked(object, key)) deleteOwnProperty(object, key);
        continue;
      }
      const current = getOwnPropertyDescriptor(object, key)!;
      if (isSame(current, saved)) continue;
      if (!$getByIdDirect(current, "configurable")) {
        if (saved.configurable) {
          if (!isExtensible(object)) continue;
          deleteOwnProperty(object, key);
        }
        // Some builtins have a read-only property that gives a new value each time it's read.
        else if (!$getByIdDirect(current, "writable")) continue;
      }
      defineProperty(object, key, saved);
    }
    if (found === size) return;
    properties.$forEach((saved, key) => {
      if (!getOwnPropertyDescriptor(object, key)) defineProperty(object, key, saved);
    });
  }

  function saveShapes() {
    shapes = shapesOf(objects);
    alwaysComparedCount = indexesOfChanged(objects, shapes).length;
  }

  for (let i = 0; i < roots.length; i++) save(roots[i]);
  saveShapes();

  return function restore() {
    const changed = indexesOfChanged(objects, shapes);
    for (let i = 0; i < changed.length; i++) {
      const index = changed[i];
      try {
        restoreProperties(objects[index], savedProperties[index], savedPropertyCounts[index]);
      } catch {}
    }
    // A property that was deleted and put back is in another slot.
    if (changed.length !== alwaysComparedCount) saveShapes();
  };
}
