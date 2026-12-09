"use dough";
// The compilers by themselves. The run that writes a host can leave its image at the end of a copy of this executable. See tools/ahead.sh.
import { forbidContact } from "dough";
import "../compilers.ts";
import { compilers } from "../host/translated.ts";

forbidContact(0);
process.exit(compilers.get(process.argv[2])!(process.argv.slice(3)));
