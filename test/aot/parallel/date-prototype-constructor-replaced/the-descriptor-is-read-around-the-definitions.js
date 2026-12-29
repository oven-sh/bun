// The descriptor of Date.prototype.constructor is read in front of two definitions and behind each: a definition changes what it names and leaves the other attributes.
function Clock() {}
function shown() {
  const descriptor = Object.getOwnPropertyDescriptor(Date.prototype, "constructor");
  const value = descriptor.value === Date ? "the built-in" : descriptor.value.name;
  return [value, descriptor.writable, descriptor.enumerable, descriptor.configurable].join(" ");
}
console.log(shown());
Object.defineProperty(Date.prototype, "constructor", { value: Clock, writable: false });
console.log(shown(), new Date(0).constructor === Clock);
Object.defineProperty(Date.prototype, "constructor", { value: Date, writable: true, enumerable: true });
console.log(shown(), Object.keys(Date.prototype).join());
