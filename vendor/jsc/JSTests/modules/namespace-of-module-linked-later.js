import { shouldBe } from "./resources/assert.js";
import { ns as reexported } from "./namespace-of-module-linked-later/a.js";
import { during, read, same } from "./namespace-of-module-linked-later/b.js";
import * as direct from "./namespace-of-module-linked-later/c.js";

shouldBe(during, "1,ReferenceError,undefined,ReferenceError,true,false");
shouldBe(read(), "1,2,3,4,true,false");
shouldBe(reexported, direct);
shouldBe(same, direct);
shouldBe(Reflect.ownKeys(direct).map(String).join(), "constant,default,f,renamed,v,Symbol(Symbol.toStringTag)");
shouldBe(await import("./namespace-of-module-linked-later/c.js"), direct);
shouldBe(direct.renamed, direct.f);

for (const path of ["a", "b", "c", "a"]) {
    let error;
    try {
        await import(`./namespace-of-module-linked-later/failing-${path}.js`);
    } catch (e) {
        error = e;
    }
    shouldBe(error instanceof SyntaxError, true);
}
shouldBe(globalThis.failingModuleRan, undefined);
