// module.syncBuiltinESMExports() does nothing in an executable: the build has bound the named imports of a built-in module.
import path, { basename } from "node:path";
import { syncBuiltinESMExports } from "node:module";
path.basename = () => "patched";
syncBuiltinESMExports();
console.log(path.basename("/a/b"), basename("/a/b"));
/* Output:
patched b
*/
