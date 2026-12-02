// As in zlib with INFLATE_STRICT.
import { inflate, type Stream } from "./inflate";
import { replay } from "./replay";

replay<Stream>("inflate", 253, inflate);
