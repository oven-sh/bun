import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

test("cyclic imports with async dependencies should generate async wrappers", async () => {
  await using dir = tempDir("cyclic-imports-async", {
    "build.ts": `
      import { build } from "bun";
      build({
        entrypoints: ["src/entryBuild.ts"],
        outdir: "dist",
        format: "esm",
        target: "browser",
        sourcemap: "linked",
        minify: false,
      }).then(() => {
        console.log("Build completed successfully.");
      }).catch((error) => {
        console.error("Build failed:", error);
      })
    `,
    "src/entryBuild.ts": `
      const { AsyncEntryPoint } = await import("./RecursiveDependencies/AsyncEntryPoint");
      AsyncEntryPoint();
      export {};
    `,
    "src/RecursiveDependencies/AsyncEntryPoint.ts": `
      export async function AsyncEntryPoint() {
        const { BaseElement } = await import("./BaseElement");
        console.log("Launching AsyncEntryPoint", BaseElement());
      }
    `,
    "src/RecursiveDependencies/BaseElement.ts": `
      import { StoreDependency } from "./StoreDependency";
      import { BaseElementImport } from "./BaseElementImport";
      
      const depValue = StoreDependency();
      
      export const formValue = {
        key: depValue,
      };
      
      export const listValue = {
        key: depValue + "value",
      };
      
      export function BaseElement() {
        console.log("BaseElement called", BaseElementImport());
        return BaseElementImport();
      }
    `,
    "src/RecursiveDependencies/BaseElementImport.ts": `
      import { SecondElementImport } from "./SecondElementImport";
      export function BaseElementImport() {
        console.log("BaseElementImport called", SecondElementImport());
        return SecondElementImport();
      }
    `,
    "src/RecursiveDependencies/SecondElementImport.ts": `
      import { formValue } from "./BaseElement";
      export function SecondElementImport() {
        console.log("SecondElementImport called", formValue.key);
        return formValue.key;
      }
    `,
    "src/RecursiveDependencies/StoreDependency.ts": `
      import { somePromise } from "./StoreDependencyAsync";
      
      export function StoreDependency() {
        return "A string from StoreFunc" + somePromise;
      }
    `,
    "src/RecursiveDependencies/StoreDependencyAsync.ts": `
      export const somePromise = await Promise.resolve("Hello World");
    `,
  });

  // Build the project
  const buildResult = await Bun.spawn({
    cmd: [bunExe(), "build.ts"],
    env: bunEnv,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });

  await buildResult.exited;

  // Read the bundled output
  const bundledPath = join(dir, "dist", "entryBuild.js");
  const bundled = await Bun.file(bundledPath).text();

  expect(bundled).toMatchInlineSnapshot(`
    "var __asyncModules = 0;
    var __unwrappedAwaits = 0;
    var __unwrappedOrder;
    var __due = [];
    var __isRunningDue;
    var __nextUnwrappedOrder = () => __unwrappedOrder = (__unwrappedOrder ?? ++__asyncModules) + 0.000001;
    var __addDue = (module) => {
      var low = 0, high = __due.length;
      while (low < high) {
        var middle = low + high >> 1;
        if (__due[middle].order < module.order)
          low = middle + 1;
        else
          high = middle;
      }
      __due.splice(low, 0, module);
    };
    var __finishModule = async (module) => {
      var finish = (module) => {
        module.state = 3;
        for (var it of module.importers)
          if (it.state < 3 && !it.root?.error && !--it.waiting)
            __addDue(it);
        module.importers = [];
        if (__due[0]?.isUnwrapped)
          __due[0].settle[0]();
        module.settle?.[0]();
      };
      finish(module);
      if (__isRunningDue)
        return;
      __isRunningDue = 1;
      for (var it;it = __due.shift(); ) {
        if (it.state > 2)
          continue;
        if (it.isUnwrapped) {
          it.state = 3;
          it.settle[0]();
          do {
            var awaits = __unwrappedAwaits;
            await 0;
          } while (awaits != __unwrappedAwaits);
        } else if (it.isAsync)
          __runAsyncModule(it);
        else
          try {
            it.run();
            finish(it);
          } catch (e) {
            __failModule(it, e);
          }
      }
      __isRunningDue = 0;
    };
    var __failModule = (module, error) => {
      if (module.state > 2)
        return;
      module.error = [error];
      module.state = 3;
      for (var it of module.importers)
        if (it.isUnwrapped)
          __failModule(it, error);
      module.settle?.[1]();
      module.importers.forEach((it) => __failModule(it, error));
    };
    var __runAsyncModule = (module) => module.run().then(() => {
      if (module.state < 3)
        __finishModule(module);
    }, (e) => __failModule(module, e));
    var __loadModule = (module, stack) => {
      var index = module.index = module.lowest = stack.count++;
      module.state = 1;
      stack.push(module);
      for (var it of module.imports && module.imports() || []) {
        if (!it.run) {
          it();
          continue;
        }
        if (!it.state)
          __loadModule(it, stack);
        else if (stack.isUnwrapped && it.state == 2 && it.order > __unwrappedOrder) {
          it.order = __nextUnwrappedOrder();
          var place = __due.indexOf(it);
          if (place >= 0)
            __addDue(__due.splice(place, 1)[0]);
        }
        if (it.state < 2)
          it.lowest < module.lowest && (module.lowest = it.lowest);
        else if ((it = it.root).error)
          throw it.error[0];
        if (it.order && it.state < 3 && !it.isAsking) {
          module.waiting++;
          it.importers.push(module);
        }
      }
      var isBehindOthers = stack.isUnwrapped && __due.length;
      if (module.waiting || module.isAsync || isBehindOthers) {
        module.order = stack.isUnwrapped ? __nextUnwrappedOrder() : ++__asyncModules;
        if (!module.waiting)
          isBehindOthers ? __addDue(module) : __runAsyncModule(module);
      } else
        module.run();
      if (module.lowest == index)
        do {
          it = stack.pop();
          it.root = module;
          it.state = it.order ? 2 : 3;
        } while (it != module);
    };
    var __esmAsync = (imports, run, isAsync) => {
      var module = (isCall) => {
        var root = module.root || module;
        if (!root.promise) {
          root.promise = new Promise((resolve, reject) => root.settle = [resolve, () => reject(root.error[0])]);
          root.promise.catch(() => {});
          if (root.state)
            root.state > 2 && root.settle[+!!root.error]();
          else {
            var stack = [];
            stack.count = 0;
            stack.isUnwrapped = !isCall;
            try {
              __loadModule(root, stack);
              if (root.state > 2)
                root.settle[0]();
            } catch (e) {
              for (var it of stack) {
                it.root = it;
                it.error = [e];
                it.state = 3;
                it.settle?.[1]();
              }
            }
          }
        }
        if (isCall)
          return root.promise;
        if (root.state > 2) {
          __unwrappedAwaits++;
          return root.promise;
        }
        var importer = { isUnwrapped: 1, order: __nextUnwrappedOrder(), state: 2, waiting: 1, importers: [] };
        root.importers.push(importer);
        return new Promise((resolve, reject) => importer.settle = [resolve, () => reject(importer.error[0])]);
      };
      return Object.assign(module, { imports, run, isAsync, waiting: 0, importers: [] });
    };
    var __importAsync = async (module, get, importer) => {
      await 0;
      do
        await 0;
      while (__isRunningDue);
      importer = importer?.root || importer || {};
      importer.isAsking = 1;
      var promise = module(1);
      importer.isAsking = 0;
      await promise;
      return get?.();
    };

    // src/RecursiveDependencies/StoreDependencyAsync.ts
    var somePromise;
    var init_StoreDependencyAsync = __esmAsync(0, async () => {
      somePromise = await Promise.resolve("Hello World");
    }, 1);

    // src/RecursiveDependencies/StoreDependency.ts
    function StoreDependency() {
      return "A string from StoreFunc" + somePromise;
    }
    var init_StoreDependency = __esmAsync(() => [
      init_StoreDependencyAsync
    ], () => {});

    // src/RecursiveDependencies/SecondElementImport.ts
    function SecondElementImport() {
      console.log("SecondElementImport called", formValue.key);
      return formValue.key;
    }
    var init_SecondElementImport = __esmAsync(() => [
      init_BaseElement
    ], () => {});

    // src/RecursiveDependencies/BaseElementImport.ts
    function BaseElementImport() {
      console.log("BaseElementImport called", SecondElementImport());
      return SecondElementImport();
    }
    var init_BaseElementImport = __esmAsync(() => [
      init_SecondElementImport
    ], () => {});

    // src/RecursiveDependencies/BaseElement.ts
    function BaseElement() {
      console.log("BaseElement called", BaseElementImport());
      return BaseElementImport();
    }
    var depValue, formValue, listValue;
    var init_BaseElement = __esmAsync(() => [
      init_StoreDependency,
      init_BaseElementImport
    ], () => {
      depValue = StoreDependency();
      formValue = {
        key: depValue
      };
      listValue = {
        key: depValue + "value"
      };
    });

    // src/RecursiveDependencies/AsyncEntryPoint.ts
    async function AsyncEntryPoint() {
      await __importAsync(init_BaseElement);
      console.log("Launching AsyncEntryPoint", BaseElement());
    }

    // src/entryBuild.ts
    await Promise.resolve();
    AsyncEntryPoint();

    //# debugId=40F193596FC1092464756E2164756E21
    //# sourceMappingURL=entryBuild.js.map
    "
  `);

  // Check that there are no syntax errors like "await" in non-async functions
  // The bug would manifest as something like:
  // var init_BaseElement = __esm(() => {
  //   await init_StoreDependency();  // ERROR: await in non-async function
  // });

  // All __esm wrappers that contain await should be async
  const esmWrapperRegex = /var\s+(\w+)\s*=\s*__esm\s*\((async\s*)?\(\)\s*=>\s*\{([^}]+)\}/g;
  let match;

  while ((match = esmWrapperRegex.exec(bundled)) !== null) {
    const [fullMatch, varName, isAsync, body] = match;
    const hasAwait = body.includes("await ");

    if (hasAwait && !isAsync) {
      throw new Error(
        `Found await in non-async wrapper ${varName}:\n${fullMatch}\n\n` +
          `This indicates the cyclic import async propagation bug is present.`,
      );
    }
  }

  // Also verify the bundled code can execute without syntax errors
  const runResult = await Bun.spawn({
    cmd: [bunExe(), bundledPath],
    env: bunEnv,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(runResult.stdout).text(),
    new Response(runResult.stderr).text(),
    runResult.exited,
  ]);

  // Should not have syntax errors
  expect(stderr).not.toContain('await" can only be used inside an "async" function');
  expect(exitCode).toBe(0);
});
