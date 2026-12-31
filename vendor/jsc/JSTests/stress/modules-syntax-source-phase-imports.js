//@ requireOptions("--useSourcePhaseImports=1")

function checkModuleSyntaxError(code) {
    let error = null;
    try {
        checkModuleSyntax(code);
    } catch (e) {
        error = e;
    }
    if (!error)
        throw new Error(`not thrown: ${code}`);
    if (!String(error).startsWith("SyntaxError"))
        throw new Error(`bad error for ${code}: ${error}`);
}

function checkScriptSyntaxError(code) {
    try {
        new Function(code);
    } catch (error) {
        if (error instanceof SyntaxError)
            return;
        throw error;
    }
    throw new Error(`not thrown: ${code}`);
}

checkModuleSyntax(`import source x from "mod"`);
checkModuleSyntax(`import source x from "mod";`);
checkModuleSyntax(`import source x from "mod" with { type: "json" };`);
checkModuleSyntax(`import source from from "mod";`);
checkModuleSyntax(`import source source from "mod";`);
checkModuleSyntax(`import source defer from "mod";`);
checkModuleSyntax(`import source as from "mod";`);
checkModuleSyntax(`import source async from "mod";`);
checkModuleSyntax(`import source fr\\u006fm from "mod";`);
checkModuleSyntax(`import\nsource\nx\nfrom\n"mod";`);
checkModuleSyntax(`import source x from "mod"; export { x }; export { x as default };`);

// Not source phase imports.
checkModuleSyntax(`import source from "mod";`);
checkModuleSyntax(`import source, * as ns from "mod";`);
checkModuleSyntax(`import source, { x } from "mod";`);
checkModuleSyntax(`import { source } from "mod";`);
checkModuleSyntax(`import { source as x } from "mod";`);
checkModuleSyntax(`import * as source from "mod";`);
checkModuleSyntax(`import s\\u006furce from "mod";`);

checkModuleSyntaxError(`import source "mod";`);
checkModuleSyntaxError(`import source x "mod";`);
checkModuleSyntaxError(`import source * as ns from "mod";`);
checkModuleSyntaxError(`import source { x } from "mod";`);
checkModuleSyntaxError(`import source x, { y } from "mod";`);
checkModuleSyntaxError(`import source x, * as ns from "mod";`);
checkModuleSyntaxError(`import source x y from "mod";`);
checkModuleSyntaxError(`import source from from from "mod";`);
checkModuleSyntaxError(`import source defer * as ns from "mod";`);
checkModuleSyntaxError(`import defer source x from "mod";`);
checkModuleSyntaxError(`import s\\u006furce x from "mod";`);
checkModuleSyntaxError(`import source x fr\\u006fm "mod";`);
checkModuleSyntaxError(`import source if from "mod";`);
checkModuleSyntaxError(`import source await from "mod";`);
checkModuleSyntaxError(`import source yield from "mod";`);
checkModuleSyntaxError(`import source let from "mod";`);
checkModuleSyntaxError(`import source eval from "mod";`);
checkModuleSyntaxError(`import source arguments from "mod";`);
checkModuleSyntaxError(`import source x from "mod"; let x;`);
checkModuleSyntaxError(`import source x from "mod"; import x from "mod";`);
checkModuleSyntaxError(`export source x from "mod";`);
checkModuleSyntaxError(`export source { x } from "mod";`);
checkModuleSyntaxError(`{ import source x from "mod"; }`);
checkScriptSyntaxError(`import source x from "mod";`);

for (let code of [
    `import.source("mod")`,
    `import.source("mod", {})`,
    `import.source("mod", {},)`,
    `import\n.\nsource\n("mod")`,
    `import.source("mod").then(() => {})`,
    `() => import.source("mod")`,
    `new (import.source("mod"))`,
    `import.source(import.source("mod"))`,
]) {
    new Function(code);
    checkModuleSyntax(code);
}

for (let code of [
    `import.source`,
    `import.source()`,
    `import.source(...["mod"])`,
    `import.source("mod", {}, {})`,
    `new import.source("mod")`,
    `import.source("mod") = 1`,
    `import.source("mod")++`,
    `[import.source("mod")] = []`,
    `import.source.call("mod")`,
    `import.s\\u006furce("mod")`,
    `import?.source("mod")`,
    `import.source\`mod\``,
    `import.sources("mod")`,
    `typeof import.source`,
]) {
    checkScriptSyntaxError(code);
    checkModuleSyntaxError(code);
}
