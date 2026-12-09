"use dough";

/** A constant of C. */
export function identityOf(text: string): string {
  let one = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    one = (Math.imul(one, 31) + text.charCodeAt(i)) | 0;
    other = Math.imul(other ^ text.charCodeAt(i), 16777619);
  }
  return "(" + (one >>> 0) + "ull<<32|" + (other >>> 0) + "ull)";
}
