// The same two classes, read off the module: its object of exports lets the constructors go, and then nobody knows the format.
import { CompressionStream, DecompressionStream } from "node:stream/web";

const text = "compression streams of node ".repeat(2000);
const gzip = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip") as any)).bytes();
const unpacked = await new Response(new Blob([gzip]).stream().pipeThrough(new DecompressionStream("gzip") as any)).text();
console.log("gzip", gzip[0], gzip[1], unpacked === text);
