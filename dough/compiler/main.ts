"use dough";
import { compileDough } from "./command.ts";

process.exit(compileDough(process.argv.slice(2)));
