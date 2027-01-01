// A module is handed out to whoever requires it while its imports still run. Its functions can be called, though constants.mjs has not begun: its constants are in their dead zones.
// One name that the compiler cannot know marks every file of the program as one that may be found, so these stand apart from module-required-while-its-imports-run.
import "./require-of-an-unknown-name/importer.mjs";
import "./create-require-of-an-unknown-name/importer.mjs";
import "./import-meta-require-of-an-unknown-name/importer.mjs";
