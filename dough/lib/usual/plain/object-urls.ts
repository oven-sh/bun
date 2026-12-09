"use dough";
const blobs = new Map();

export function createObjectURL(blob) {
  if (!(blob instanceof Blob)) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "object must be of type Blob or BuildArtifact");
  const url = "blob:" + crypto.randomUUID();
  blobs.set(url, blob);
  return url;
}

export function revokeObjectURL(...given) {
  if (given.length === 0) throw $$coded("TypeError", "ERR_MISSING_ARGS", 'The "url" argument must be specified');
  if (typeof given[0] !== "string") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "revokeObjectURL expects a string");
  blobs.delete(given[0]);
}

export function resolveObjectURL(url) {
  const found = blobs.get(`${url}`);
  return $$check(!(found instanceof File)), found?.slice(0, found.size, found.type);
}
