import { bench, run } from "../runner.mjs";
import { groupForEmitter } from "./implementations.mjs";

var id = 0;

groupForEmitter("single emit", ({ EventEmitter, name }) => {
  const emitter = new EventEmitter();

  emitter.on("hello", event => {
    event.preventDefault();
  });

  bench(name, () => {
    emitter.emit("hello", {
      preventDefault() {
        id++;
      },
    });
  });
});

groupForEmitter("1 on + 10_000 emits", ({ EventEmitter, name }) => {
  bench(name, () => {
    const emitter = new EventEmitter();
    let calls = 0;
    emitter.on("hey", event => {
      event.preventDefault();
    });
    for (let i = 0; i < 10_000; i++)
      emitter.emit("hey", {
        preventDefault() {
          calls++;
        },
      });

    if (calls !== 10_000) throw new Error(`Expected 10,000 calls, got ${calls}`);
  });
});

// for (let { impl: EventEmitter, name, monkey } of []) {
//   if (monkey) {
//     var monkeyEmitter = Object.assign({}, EventEmitter.prototype);
//     monkeyEmitter.on("hello", event => {
//       event.preventDefault();
//     });

//     bench(`[monkey] ${className}.emit`, () => {
//       var called = false;
//       monkeyEmitter.emit("hello", {
//         preventDefault() {
//           id++;
//           called = true;
//         },
//       });

//       if (!called) {
//         throw new Error("monkey failed");
//       }
//     });

//     bench(`[monkey] ${className}.on x 10_000 (handler)`, () => {
//       var cb = () => {
//         event.preventDefault();
//       };
//       monkeyEmitter.on("hey", cb);
//       for (let i = 0; i < 10_000; i++)
//         monkey.emit("hey", {
//           preventDefault() {
//             id++;
//           },
//         });
//       monkeyEmitter.off("hey", cb);
//     });
//   }
// }

// var target = new EventTarget();
// target.addEventListener("hello", event => {});
// bench("EventTarget.dispatch", () => {
//   target.dispatchEvent(event);
// });

// var hey = new Event("hey");

// bench("EventTarget.on x 10_000 (handler)", () => {
//   var handler = event => {};
//   target.addEventListener("hey", handler);

//   for (let i = 0; i < 10_000; i++) target.dispatchEvent(hey);
//   target.removeEventListener("hey", handler);
// });

await run();
