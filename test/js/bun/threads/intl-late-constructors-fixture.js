import { runInNewContext } from "node:vm";

// Makes an instance, and so the prototype. Returns the first read of the constructor.
function createPrototype(name) {
  if (name === "localeCompare") {
    "ä".localeCompare(name, "de");
    return () => Intl.Collator;
  }
  if (name === "toLocaleString") {
    Temporal.Duration.from({ hours: 1 }).toLocaleString();
    return () => Intl.DurationFormat;
  }
  // A new.target without a prototype gives the instance that of its own realm.
  const [otherIntl, newTarget] = runInNewContext("[Intl, function () {}.bind()]");
  const { [name]: constructor } = runInNewContext("Intl");
  Reflect.construct(constructor, ["en", name === "DisplayNames" ? { type: "region" } : {}], newTarget);
  return () => otherIntl[name];
}

const constructor = new Thread(createPrototype(process.argv[2])).join();
const descriptor = Object.getOwnPropertyDescriptor(constructor.prototype, "constructor");
console.log(JSON.stringify({ ...descriptor, value: descriptor.value === constructor }));
