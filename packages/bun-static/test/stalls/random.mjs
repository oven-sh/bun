import { runLanes } from "./lanes.mjs";

runLanes(undefined, () => void new Bun.Transpiler().transform("1"));
