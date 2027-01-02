export function toJSON(this: Buffer) {
  const type = "Buffer";
  if (!$isTypedArrayView(this)) return { type, data: Array.from(this) };
  // $typedArrayLength() throws for a view that is detached or out of bounds.
  const length = this[0] === undefined ? 0 : $typedArrayLength(this);
  const data = $newArrayWithSize<number>(length);
  // Filled from its end, a long array becomes sparse. With `i++`, --aot speculates in every program that prints a value.
  for (let left = length; left; left--) $putByValDirect(data, length - left, this[length - left]);
  return { type, data };
}

$getter;
export function parent(this: Buffer) {
  return $isObject(this) && this instanceof $Buffer ? this.buffer : undefined;
}

$getter;
export function offset(this: Buffer) {
  return $isObject(this) && this instanceof $Buffer ? this.byteOffset : undefined;
}
