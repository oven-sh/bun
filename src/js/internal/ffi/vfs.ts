// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/ffi/vfs.js
// Set while a virtual file system is mounted. `load` gets the path of a copy if the library is in one.
type Loader = <T>(path: string, load: (pathOfCopy?: string) => T) => T;

export default { loader: null as Loader | null };
