import { ns } from "./a.js";

function get(name) {
    try {
        return String(ns[name]);
    } catch (error) {
        return error.name;
    }
}

export function read() {
    return [ns.f(), get("constant"), get("v"), get("default"), "f" in ns, "missing" in ns].join();
}

export const during = read();
export { ns as same };
