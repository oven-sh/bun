import { cores } from "./app";
import "./worker";

for (let i = 1; i < cores; i++) new Worker(new URL("./worker.ts", import.meta.url));
