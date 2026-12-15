import { render } from "svelte/server";
import Foo from "./foo.svelte";

console.log(render(Foo).body);
