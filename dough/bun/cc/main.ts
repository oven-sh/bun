"use dough";
import { compileC } from "./command.ts";

process.exit(compileC(process.argv.slice(2)));
