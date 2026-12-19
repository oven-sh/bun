//@ runDefault("--useFTLJIT=0")
// The same lookups in code that DFG compiles. Only there a stored key without a hash gets to the comparison.
import "./map-get-equal-distinct-string-keys.js";
