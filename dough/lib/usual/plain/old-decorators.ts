"use dough";
// What Bun has in `bun:wrap` for `experimentalDecorators`
export function decorate(reflect, decorators, target, ...rest) {
  const isClass = rest.length === 0, key = rest[0], found = rest[1] === null ? Object.getOwnPropertyDescriptor(target, key) : rest[1];
  let made = isClass ? target : found;
  if (typeof reflect.decorate === "function") made = reflect.decorate(decorators, target, key, found);
  else for (let i = decorators.length - 1; i >= 0; i--) if (decorators[i]) made = (isClass ? (0, decorators[i])(made) : (0, decorators[i])(target, key, made)) || made;
  if (!isClass && made) Object.defineProperty(target, key, made);
  return made;
}

export function param(index, decorator) {
  return (target, key) => decorator(target, key, index);
}

export function metadata(reflect, key, value) {
  if (typeof reflect.metadata === "function") return reflect.metadata(key, value);
}
