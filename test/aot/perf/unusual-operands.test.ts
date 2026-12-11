// An operation on an unusual operand may take so many times the instructions that it takes on a usual one.
import { join } from "path";
import { describeTwins, type Row } from "./twins";

const rows: Row[] = [
  ["main.js", "an array under names", "an array under negative indices", 3.5],
  ["main.js", "a map of one entry", "a map of no entries", 0.6],
  ["main.js", "a map of one entry", "a map of null", 0.5],
  ["main.js", "a map of one entry", "a set of null", 0.5],
  ["main.js", "the entries of a record", "the values of a namespace", 5],
  ["main.js", "the entries of a record", "the entries of a namespace", 5],
];

describeTwins("unusual-operands", join(import.meta.dir, "unusual-operands"), rows, file => file);
