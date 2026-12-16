// A module is handed out to whoever requires it while its imports still run. Its functions can be called, though constants.mjs has not begun: its constants are in their dead zones.
// The compiler knows each of these names, so it marks no file as one that may be found by its name.
import "./require-of-a-name/importer.mjs";
import "./create-require-of-a-name/importer.mjs";
import "./import-meta-require-of-a-name/importer.mjs";
import "./require-of-a-name-put-together/importer.mjs";
import "./create-require-of-a-name-put-together/importer.mjs";
import "./import-meta-require-of-a-name-put-together/importer.mjs";
import "./a-hook-that-requires/hook.mjs";
import "./a-hook-that-requires/importer.mjs";
import "./two-files-deep/importer.mjs";
