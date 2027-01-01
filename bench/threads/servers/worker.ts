// For reference: each has a cache of its own, and does the parts of a request one after the other.
import { makeCache, serve, work } from "./app";

serve(makeCache(), work, work);
