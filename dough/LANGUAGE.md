# Writing Dough

Dough is TypeScript that the compiler can prove things about. A file starts with `"use dough";`. It must pass `tsc --strict` and the
Dough checker. With its types erased it is JavaScript and is to mean the same, so every program can be run two ways and the two must agree
(`tests/HOLES.md` says where they are known not to).

What the checker cannot prove is tested when the program runs. A failed test is a **trap**: a message with the position, then an
abort. A trap is not an exception and cannot be caught.

## Numbers

| type                                     | is                                                              |
| ---------------------------------------- | --------------------------------------------------------------- |
| `number`, `f64`                          | a double                                                        |
| `int`                                    | an integer in [-2^53, 2^53), never -0                           |
| `u8 i8 u16 i16 u32 i32`, `Int<lo, hi>`   | an integer in that range                                        |
| `i64`, `u64`                             | 64 bits; `bigint` in JavaScript, so literals are written `1n`   |
| `const enum`                             | its range                                                       |

- Integers flow into wider ranges and into `number` freely. Into a narrower integer range they flow with a check (a trap if out of
  range), unless the prover finds that it fits. A `number` that may have a fraction becomes an integer only by `x as int` (traps if it is not one), `x | 0`,
  `x >>> 0`, `x & m`, `Math.trunc/floor/ceil/round` (then checked for range), or by the narrowing `isInt32(x)`.
- `let i = 0` is an `int`, and becomes a `number` if a `number` is ever assigned to it. `/` and `**` give `number`.
  `Math.trunc(a / b)`, `Math.floor(a / b)` and `(a / b) | 0` on integers are integer divisions.
- An intermediate integer may leave [-2^53, 2^53), where JavaScript rounds. It is checked before anything is computed with it.
- `-x`, `x * y`, `x % y` and a division can be -0 in JavaScript. It is `error[zero]` if such an integer gets to where the sign shows: a `number`, `unknown`, `Object.is`.
  `0 + x` and `0 - x` are never -0.
- **A module that names no integer type has JavaScript's numbers.** `let i = 0` is a `number` there, and arithmetic rounds, divides by zero and gives -0 as it does in JavaScript.
- `number` says what a value means, and not how it is kept. The compiler follows all numbers of the program through variables, fields, parameters, results, elements and type arguments
  (`compiler/wholes.ts`). A place that only ever holds integers within 2^53 becomes an integer of that range, and the program is checked again with these types, so nothing of this is believed.
  What only counts in steps up to 256 is taken to stay below 2^53, and traps there. So does, in ordinary TypeScript, what goes by larger steps and ends as an index, and a product at 2^48 that ends as one, unless it is shown, goes round, or is compared with something and either made of numbers from outside or a square that nothing has tested before. A loop whose doubles cannot be known to be whole is written twice, and tests when it begins and after a round
  which form can go on (`compiler/twins.ts`). In ordinary TypeScript a number from `any` or from text that an index is computed from, by sums, products and remainders with nothing known to have a fraction,
  is supposed to be an `i32` other than -0, and traps where it is first kept if it is not. That goes for all items of a list only if none is read by a constant index or shown, else for the names that a pattern gives them. After a lesson it stays a double, and so it does as long as the program itself asks whether it is of use (`isNaN`, `Number.isInteger`, a lower and an upper bound, `includes`, `list[i] ?? x`).
  An element, a field, a parameter or a result of ordinary TypeScript that cannot be known to be whole, and is mostly used as if it were, is kept as a word: the integer itself below 2^51, else the bits of the double, moved out of the way.
  What is done with it is written for both cases, so nothing is supposed and nothing traps (`compiler/mostly.ts`). `f64` is a `number` that stays a double. `DOUGH_GUESSES=all` tells what has been found. None of this is done for a program that contains the engine, or for what ordinary TypeScript gets of `bun/` and `engine/`.
- Where an integer is needed, as an index or a length, a `number` is taken with a check. It is `error[fraction]` if the result of `/`, a literal with a fraction or `Math.sqrt` and the like can get there.
  `slice`, `at`, `indexOf` and the like cut any number as JavaScript does.
- `letters("xy")` is a `Lasting<Uint8Array>` that lies in the executable. A store to it traps.
- `ch("x")` is the code of a character. It takes a literal of one code unit and is a constant like `120`, also as a `case`.
- `usize` is the range of lengths. An index of that type needs no test against 0. `isInside(i, n)` is `i >= 0 && i < n` in one test.
  A `T[]` has fewer than 2^31 elements.
- A `string` has fewer than 2^31 units. `+`, templates and `join` trap there, but throw a `RangeError` in a program that contains the engine. `textPlus(a, b)` always traps, and so does `brief(() => ...)`, in which nothing else may throw: they are for texts that are short by the way they are made, where nothing may throw.
- `u64` arithmetic traps on overflow, unless it is wrapped: `wrapU64(a * b + c)`. Convert with `u64(x)`, `i64(x)`, `int(x)`.
  `mulHigh(a, b)` is the upper half of a product. Stores to typed arrays wrap as in JavaScript.
- A `number` has one NaN, so `floatOf(bits)` looks at what it is given. `rawOf(bits)` and `rawOf32(bits)` do not: a `raw64` or `raw32`
  keeps all its bits while it is only passed around, and `bitsOf`, `bitsOf32` give them back. `+ - * /`, a sign, `rawSqrt` give a
  `raw64` and `Math.fround` a `raw32`, of which the bits are left open if it is a NaN. Numbers flow into them. The way back is
  `numberOf(x)` or `x as int`. They have `< <= > >=` and `rawEquals`, but no `===`, `typeof` or truth, and they are no `unknown`.

## Types that are not written

Bun's type checker proposes, the compiler checks. `bun check --hints f.ts` says what TypeScript has inferred (`f.ts.hints`, or `DOUGH_HINTS`). Where the compiler lacks a type, it takes the hint as if it had
been written there: results, parameters, `[]` and `null` that get their types later, type arguments, and what `Partial`, `Omit`, `typeof`, `A & B` or a conditional type come to. What TypeScript has
narrowed without a proof is tested when it is used. A hint is not trusted: one that is wrong is dropped, leads to an error, or fails its test.
With hints, an ordinary module (see below) can also have `this` and accessors in object literals, `x.m.bind(x)`, classes in functions, classes as values (`new C()`, `x instanceof C`, static members and
`x.constructor`, among the classes that the program has), functions with properties, and variables that a function keeps before they have a value. A cast that only changes the name of a type means nothing there, as in JavaScript: `(x as T).name` is `undefined` for what has no `name`, and a parameter
of type `unknown` has the type of what is passed. What the language lacks is an error only in a function that is called, or in a constant that is used or does something; `/* @__PURE__ */` before a call is believed there.
A function has the `this` that it is called on, a method is a value and can be assigned to, and a constant symbol names a member.
Overloads, and a union of function types, are one function type that takes what any of them takes. A type parameter of a function value stands for all that it can, and so does one of a class of which
the instances are mixed (`List<never>` for a `List<T>`, `Hash<any>`). A variable that is cast down to a subclass is tested when that matters.

## Where values live

**A module that names no integer type and none of `Own`, `View`, `Gc`, `Box` and the like leaves this to the compiler.** Its values start out inside of one owner, as the table says. A type of which
a value cannot have one, as it is shared, compared, kept beyond a view or contains itself, is taken for `Gc<T>` throughout, and the program is checked again. If it is small, and nothing changes its values
or tells them apart, it is copied instead, and so is a small class that nothing extends (not in a guest). An object type or an interface for which
other types are passed becomes the union of them all, `Dog[]` is an `Animal[]` throughout if one is taken for the other, a tuple that is used as an array is one, and a function is checked for the wider object that it gets. What would be an error about ownership so costs an allocation.
`"use owners"`, after `"use dough"`, asks for the errors. `DOUGH_GUESSES=1` shows what stood in the way.

| written as                                                                         | lives                        | copied?                  |
| ---------------------------------------------------------------------------------- | ---------------------------- | ------------------------ |
| `class C`, strings, closures that escape                                           | in the collected heap        | the reference is         |
| `T[]`, `Map`, `Set`, typed arrays, `Box<T>`                                        | inside its one owner         | no: moved or viewed      |
| object types, tuples, `class C implements Value`                                   | inside its one owner         | if all fields are readonly and can be copied |
| `Gc<T>`                                                                            | `T` in the collected heap    | the reference is         |
| `Pinned<T>`                                                                        | `T` in the collected heap, alone or inside of what is there | the address is |
| `Inline<A, n>`, for a typed array `A`                                              | elements and all in its owner | no: moved or viewed     |
| `Lasting<A>`, for an array `A`, typed or not                                       | collected, never resized     | address and length are   |
| `Fixed<T>` (`fixed(n, v)`, `fixedOf(list, from, to)`)                              | collected, never resized     | the reference is         |
| `Tail<Fixed<T>>`                                                                   | allocated with its object    |                          |
| `Weak<T>`, `WeakPairs`                                                             | a table that keeps nothing alive: an element, or a key with its value, may turn null | `weak(n)`, `weakPairs(n)`, `soft(n)`: not before all is collected |
| `class C implements Resource`                                                      | must be used up exactly once | no                       |

- A parameter **views** its argument. To keep a value that cannot be copied, the parameter is `Own<T>`; parameter properties are so
  by themselves. Function values count: a callback that is stored needs `Own<(x: T) => U>`.
- `const v = this.list` is a view. Any number of views may read and write. A view dies when what it views is replaced
  (`this.list = ...`) or, for a view of an element, when the array changes its length. Using a dead view is an error, also if a
  function called in between _can_ do it. Anything that can run JavaScript can do a lot. Take the view again after the call, index
  through the field each time (`this.list[i]`), or work on a copy (`.slice()`).
- `for (const x of this.list)` holds a view of the array (not of its elements' storage: pushing while iterating is fine).
- `const old = this.list; this.list = [];` moves the old array out.
- A field of a class, an element and a `Box` cannot hold a view. A result can: `View<T>`.
- A typed array that is given to a `Lasting<A>` is left to the collector. That passes for a view which does not die, can be stored anywhere, and its `subarray` is
  lasting too: what Rust has as a slice of an arena. `f<A extends Uint8Array>(a: A): View<A>` takes both kinds and returns the kind it got.
- So is a `T[]` that is given to a `Lasting<T[]>`, if a `T` can be copied. It has the methods that keep the length, and `subarray(a, from, to)`, `copyOver(to, at, from)`, `swap`,
  `offsetWithin` and `isSamePlace` from `"dough"`. `lastingOf(n, v)` makes one. `enlarged(a, n, v)` makes a copy with at least `n` elements, and how many is left open.
  `widened(a, n)` and `widenedBytes(a, n)` are for the room of a list: all bits of the new elements are 0, or as they have been left if a `T` has no addresses, and they have to be written before they are read. That is not checked, and is safe, as 0 is. A `T` holds no `Cpu`. `widenedWith(a, n, blank)` takes any `T` that can last, and moves the elements out of `a`, whose addresses are cleared. `nearby<T>(bytes)` and
  `nearbyBytes(bytes)` are such room on the stack, cleared, or empty where it cannot be there.
- `Inline<Uint8Array, 8>` is Rust's `[u8; 8]`: nothing is allocated, and the length is a constant. It is the whole type of a field, a variable, a parameter or a result.
  `new Uint8Array(8)`, `new Uint8Array(list)` and `other.slice()` make one where that type is expected; the length has to be right. It passes for a view.
- `Pinned<T>` refers to an object type, a `Value`, a `T[]`, a `Map` or a `Set` that has one owner and stays where it is. It passes for a view which does not die, can be stored, and has `===`.
  It is no `unknown`, not `Weak` and not for guests, and `T` holds no view, secret or resource. A `T` that is given to it gets a cell without a header.
- A field `readonly f: Inline<Pinned<T>>` of a class has the `T` inside. `x.f` is a `Pinned<T>` if `x` is an object or a `Pinned`, and a view otherwise. A method can declare `this: Pinned<C>`.
  `readonly f: Inline<Lasting<A>, n>` is like that for an array of elements that can be copied, or pinned if they own no buffer. `[...]`, `new Array(n).fill(v)` and `other.slice()` make one.
- A list in a field of the type `Lodging<T[]>`, where a `T` is a word that can be copied, can begin inside its owner. A class that extends the owner's, `implements Lodges` and is not extended has nothing but
  a private field `room: Inline<Lasting<T[]>, n>`, with an even `n`, and a constructor that says `super(...)`, `this.room = [a, b]` and `lodge(this.list, this.room, length)`. The list has to be `[]`, and gets the first
  so many. It moves out when it grows beyond `n`, and is a list like any other, but that only its class takes it out of the field, which traps while it is inside: a `slice()` can be taken.
- In a `Lasting<T[]>` of such a `T`, the elements cannot be replaced, and `a[i]` is a `Pinned<T>`. `oneAt(p)` has `p` as its only element.
- `f<S extends Exact<boolean>>(isStrict: S)` has an instance for `f(true)` and one for `f(false)`, in which the parameter is a constant: Rust's const generics.
- In a conditional type, `infer` looks into `Pinned` and `Lasting`. A class `C` can be kept in a field of type `typeof C`, which takes no room, and a static method without `this` is a function like any other. `InstanceType<C>` is what it makes.
- A method can ask more of the parameters of its class than the class does: `clone<V extends { clone(): V }>(this: Row<V>)`. `x.m!()` calls what is optional in a bound, and there in the instance.
- A `Map` or `Set` in a union with other values than constants is put in a `Box` by the compiler, so that `null | number | Json[] | Map<string, Json>` is small. `type Nest = Nest[]`, which is made of nothing but itself, is refused.
- `Gc` and `Box` hold what has one owner. A value that is copied passes only for a type that is copied too and has the same fields.
- A `readonly` field is assigned once, by the constructor of its class. The constructor sets a `Tail` to `fixed(parameter, value)`. A `Tail<Fixed<T>, n>` is at least `n` long, whatever the parameter says (not as JavaScript).
- `T extends Zero` has a value of which all bits are 0. `private`, `protected` and `#x` are enforced. The fields of a literal that is enumerated are written in the order of its type (`error[order]`).
- A value, and all that a function keeps on the stack, has a limit (`error[type]`, `error[frame]`). So has the depth of instances of a generic (`error[infer]`).
- Arrays are invariant. An empty array needs a type. `slice`, `concat`, `filter`, `fill` and the keys of a `Map` need elements that
  can be copied. `a[i]` traps if `i` is out of bounds, also for `i === a.length`: use `push`.

## Resources

A `Resource` is used up by a method whose `this` is `Own<...>`, or by `using`. Such a method has to use up the resources in the fields of `this`.

- A variable of type `R | null` or `R | Errno` owes nothing where it is known not to be an `R`.
- A field can hold one. It can only be assigned where it is known to hold none, or right after its value was taken:
  `const fd = this.fd; this.fd = null; fd?.[Symbol.dispose]();`. A view of it dies like any other, so it cannot be used after a call that can close it.
- Arrays, maps and `Fixed` cannot hold one. Put an object around it.
- Not checked: that a collected object has released what it holds before nothing refers to it any more.

## Narrowing is the proof language

`instanceof`, `typeof`, `=== null`, discriminants, comparisons of integers and `check(condition)` establish facts. A fact about a
mutable field or variable ends when something can write it, calls included. Bind it first: `const next = this.next; if (next !== null) ...`.
A fact about a variable holds in an arrow function that does not escape if nothing assigns the variable once the function has been made.
A test of an assignment, as in `(c = next()) !== null && c > 0`, says something about the variable.
`x!`, `x as T` and type predicates are tested when they run. `unknown` is a JavaScript value: a primitive or a reference to an
instance of a class. Arrays, maps and functions do not fit in it without a class around them.

## Functions

- Recursive functions and methods that are overridden need a result type. Methods that are overridden cannot be generic.
- Generics are instantiated for each type. `typeof x === "number"` and `instanceof` on a type parameter are decided at compile time.
- `f<A extends T[]>(...args: A)` takes its arguments as a tuple, without allocating, and `for...of` over it is unrolled. So is `map((x, i) => ...)` on a tuple, which makes a tuple. `i` is a constant.
- A parameter `Each<T>` takes whatever `for...of` finds a `T` in: an array, a `Fixed`, a typed array, a `Set`. There is an instance for each. It erases to `Iterable<T>`.
- A closure that does not escape costs nothing: it is inlined or passed as a view of the frame.
- An instance, a closure, a `Gc<T>`, what is given to a `Pinned<T>` or a short array that is given to a `Lasting<A>` is on the stack if the compiler finds that nothing leads to it once the call has ended: it is only passed down, put in other such objects,
  or returned to a caller of which the same is true. That changes nothing but the speed. `DOUGH_HEAP=1` puts all in the heap.
- `async` functions and generators need a result type and cannot take views. A generator returns no value. What is awaited is a `Promise` or cannot be one: no `unknown`, no thenable.
- A function may return something where `void` is expected. That is dropped, so it is `error[void]` to look at or await the result of a call which may lead there.
  A program with a loop of its own calls `drainMicrotasks()` to have them go on.
  A rejection that nothing handles ends the program with status 1. `for...of` and patterns close the iterators that they leave early.
- A call has as many arguments as the function has parameters (`error[arity]`).
- Directives, first in the body: `"use inline"`, `"use noinline"`, `"use cold"`, `"use total"` (it is an error if any check is
  left in it), `"use no alloc"`, `"use no js"`, `"use no throw"`, `"use no throw if short"` (but where a text gets too long), `"use no context"` (it can run on a thread that has no heap and no variables), `"use threaded"` (the loop of an interpreter),
  `"use table"` (a `switch` on the last parameter, of which each case returns a call with the others: it becomes a table of addresses).
- `DOUGH_DOUBTS=bun/net/,bun/http/` makes the compiler list the checks that are left in the modules whose paths contain one of these, and in what they call in lib/: all the places where they can trap.
- `"use total"` counts what primitives require, globals that may be unset, and recursion that does not pass `stackGuard` first. It does not count memory.
  `requires(condition)` at the start of a function is for the caller to prove.
- A global or a field cannot be read before it is set; the checker follows calls through module initializers and constructors. Constants, classes and enums of a module count:
  where the order is not proved, it is tested.
- A module that begins with `"use on demand"` says that it does not matter when its variables are made, or whether. That is not checked. If it does more than declare names, it is made as a whole. A thread begins with those that it can get at without calling a function
  that says `"use gate"` (which includes `"use standstill"`, and `"use among threads"` if it says nothing else). The first call of such a function makes those to which it leads, and it is a trap if that takes another such call.
  With `"use gates"`, each case of a `switch` in the function is a gate for the calls that follow, and with `"use gates for arrows"` each arrow function that is written in it is one. If one says `"use gates like this"`, so are all of its type that say nothing, take no view and are only called as values. A function that does nothing but say `"use all gates"` makes the rest, like `makeConstants`. `withThreads` begins with that, and it is a trap to ask an addition for a function before that. With `DOUGH_DOUBT_GATES=1` each use of such a variable is checked.
- A function that says `"use tool"` is a gate. The compiler lists the functions to which nothing but such gates lead (`.tools`), the linker puts them last (`--at-the-end`), and `tools/cut-off.ts` takes them out of an
  executable. Then `hasTools()` is false, the variables that only they need are not made, and it is a trap to call the gate. So it does with the long texts that only they name, which are then no atoms. An image may hold what tools have made: nothing is mapped where they were, so it is a trap to call a method or a closure of theirs.

## Tasks

`parallel(items, task)` means `items.map(task)`, and `parallelFor(count, task)` the same for the numbers below `count`. Other threads run the tasks while this one waits, which
is allowed because the order cannot be observed: a task reads what existed before, and writes only what it has made or been given.

- `parallelOwn(items, (item: Own<T>, i) => ...)` moves the items into the tasks. `a = parallelParts(a, size, (part, from) => ...)` lends each a part of a typed array.
- It is `error[task]` if a task assigns a global, calls the system, reads the clock, calls code that is added later, or changes what it has captured. Behind a call whose target depends on the object, that is a trap.
- A write is free if nothing of its type can be reached from what existed before, or if the function has made the object. Otherwise the owner is tested, with a trap.
  `willWrite(bytes)` has that done there and then, which spares the rounds of a loop that follows.
- A function that says `"use alone"` may do all that, and traps if a task calls it.
- `parallelOrAlone(count, task)` means `parallelFor` and takes any task. One that is about to do what a task must not, or throws, is given up, and so are all after it: nothing that
  they have done can be seen. This thread runs it again, alone, and goes on from there. The results have to be copyable. While it is tried, a task sees what was there before
  all, so it must not trap or go on for ever for want of what an earlier one does.
- A task may assign `let x: PerThread<T> = null` (or a number or a boolean, `T` copyable): Rust's `thread_local!`. Each thread has its own, which has that first value when the tasks begin.
  What a task finds there depends on which tasks its thread has run, so it is for pools and caches. That is not checked. As it can lead to what they have returned,
  a task that is given up takes the results of its thread with it, and these tasks run again.
  It can also be a value made of numbers, an `Inline` typed array (`new T(length)`), which has what the last task has left in it, or an array or typed array that begins empty and holds nothing but these.
- The first exception in the order of the items is thrown. Tasks within tasks run one after the other.

`const crew = beside(task)` is a queue of items, which have to be copyable. `crew.give(item)` puts one in, `crew.take()` takes the oldest out and means `task(item)`, there and then,
and `crew.size` counts them. `crew.during(run)` means `run()`, but meanwhile other threads work ahead, and this one goes on.

- It takes any task. One that is about to do what a task must not, looks at the clock, throws, traps or makes too much is given up, and `take()` runs it. So it does if the item leads to shared bytes.
- What tasks can load is marked: what the item, the function and the variables that it names lead to, by way of the fields that its code loads. All that `run` and `task` can call
  tests before it writes to such a field or element. If it is marked, the others stop wherever they are, and what has not been taken is done again. Nothing shows but the time.
  If that happens again and again, or the tasks are too small to be worth it, this thread does more and more of them alone.
- The marks of an item go when it is taken, but for what another item has led to as well. A `Pinned` and a part of a `Lasting` array are marked without what is around them, in
  steps of 8 bytes. A write to such an array counts for all of the `subarray` that it goes through.
- What a function that says `"use alone"` loads is not marked. `standstill(run)` means `run()`. Nobody works ahead meanwhile, so what it calls needs no tests. Once a function that says
  `"use standstill"` (which includes `"use alone"`) has been called, nobody does until the `during`, `take()` or `takeAny()` around it is left. Nor does anybody
  during a `parallel`, a collection or the `during` of another crew. It is `error[task]` if code that is added later can be called without that.
- Where code makes, looks into or passes on what can be a `Stack` or an instance of a class that `implements Alone`, a task that is only tried (of a crew, of `parallelOrAlone`) is given up,
  and this thread is as after a call of `"use standstill"`. So what comes after that place is not tested, and what it loads is not marked, whatever function of the same type a task calls.
- A `PerThread` that can be copied has its first value whenever another thread begins with an item. `DOUGH_DUMP=:beside` lists what is called by way of what, and which fields are loaded where.
- `crew.takeAny()` takes out any item, and `crew.isReady` tells whether it can do so without waiting for another thread. After `crew.expect()`, the descriptor from `bell()` becomes
  readable when it can. As JavaScript it is the oldest, and at once. Like the clock, these depend on how long things take.

`eager(task)` is such a crew whose tasks do not wait with their system calls, as far as these are about files, the clock and random numbers. What it means for memory is the same. But from
`give()` on, the calls of a task may be made at any time, in between those of others, as with `fs.promises`, and even if the item is never taken.

- What changes something is done once: up to the last such call, a task that is run again is given the answers that it has got. It is a trap if it then leaves out a call that has changed something, makes it with other
  arguments, or makes a new call before it, which takes a write to what it has loaded or a `PerThread` that it goes by. What has failed or only looked (`stat`, `pread`...) can be left out, and a buffer that a read of bytes has
  not filled can have another size.
- An `Atomic` holds a `u64`, for `load`, `add`, `exchange` and `compareExchange`. These count as system calls, unless the task has made it.
- For other calls (locks among them), for the descriptors 0 to 2, and beyond 64 MB of answers it is given up, and `take()` goes on from there. Until then it stands still, so a task must not
  wait for what a later one has begun, like a lock that is made of an `Atomic` or of a file.

## Isolates

An isolate is a thread with a heap of its own, which evaluates a module and all that it imports anew. It means a `Worker`.

```ts
import server from "./server.ts" with { type: "file" }; // export default function (parent: Own<Port<Reply, Request>>): void
using port = isolate(server); // Port<Request, Reply>
```

- `port.send(message)` takes the message away. `receive()` waits, and is null once the other end is closed or its isolate has ended. `poll()` does not wait. `doze(time)` waits so long, or until the other end calls `rouse()`. After
  `expect()`, the descriptor from `bell()` becomes readable when there is news. `channel<A, B>()` makes two more ports, and `port.ticket()` fits in a message.
  A `Broadcast<T>` sends to all others of the same name: `send(make)` calls `make` for each, so it must have no effects, and it traps to get another `T`.
- There is room for a million channels, 65,000 `Broadcast`s, 16 million messages and half a million waiters. More is a trap, and `isCrowded()` tells before.
- A message holds what has one owner, strings and numbers. It is `error[message]` if its type leads to an instance of a class, a function, `Gc`, `Fixed`, `Lasting`,
  `unknown`, an `Atom` or a secret. Buffers of numbers of more than 32 KB are moved, strings of that size are shared, the rest is copied.
- `sharedBytes(n)` is a `Uint8Array` over a `SharedArrayBuffer`, and `alsoShared(bytes)` one more owner of the same. `sharedInPlace(bytes)` shares those that there are,
  if they are more than 32 KB: `isShared` tells. `atomicLoad`, `atomicExchange`, `atomicAdd`,
  `compareExchange`, `waitFor`, `notify` and `Waiting` are `Atomics`. A task cannot be given such bytes to write.
- `process.exit` and an exception that is not caught end the isolate, and so does `port.terminate()` from outside. That ends the isolates that it has started, and
  closes its ports and descriptors, and those in messages that nobody will read. `atOnce(() => ...)` puts it off. Otherwise an isolate waits for those that it has started.
- If the system has no thread to spare, the port `isOver` from the start. Tasks make do with the threads that there are.

## Threads

`withThreads(all => ...)` runs the function, and then waits for the threads that `all.start(work)` has started. They share the heap, and may read and write all that they get at.
`start` says false if there is no thread to be had, and then it is for the caller to do the work. As JavaScript it always says so. `inThreads(count, i => ...)` does both.

- The meaning as JavaScript is for programs whose output does not depend on who runs when. **A race is to give one of the values that have been stored, a trap, or a loop without an end, and never
  a value that is not of its type**: a slice, a string, a function or a union is loaded and stored at once, and nothing is taken for granted of what is not in a variable. The parts of a
  `Value` or a tuple can come from different stores, and so can the numbers in the members of a union, which are then made to fit. Of two threads that `push` to one array either can lose.
- `Atomics` works on the elements of typed arrays. `Ordered` and `Relaxed` do so as well for `Lasting` and `Inline` arrays of booleans, numbers and references: `load`, `store`, `exchange`,
  `compareExchange`, and for integers of a fixed width `add`, `sub` (which trap where `+` and `-` do), `and`, `or`, `xor`. What a thread stores is seen after all that it has stored before. What
  `Ordered` loads comes with all that was stored before it, and `catchUp()` says that of what has been loaded so far. Without these a load may be done once for a whole loop.
- `waitWhile(words, i, value, ns)` sleeps until `wakeUp(words, i, count)`. A loop that waits otherwise calls `spin()`, or it keeps the collector from running.
- A global that threads assign is a `PerThread<T>`, or a `ForAll<T>` if they share it. Otherwise it is `error[thread]`, or a trap behind a call whose target depends on the object.
  The thread that has been there first may assign a global at which no other looks, and move a `Resource` into or out of a field at which no other looks.
  It is a trap if another thread gets to a function that says `"use first"`, or by a call whose target depends on the object to one where the compiler has expected none.
  `"use alone"` does not keep the first thread out of such a function.
  In `const a: PerThread<Uint32Array> = new Uint32Array(8)` a thread finds what another has left.
- While `withThreads` runs it is a trap to get to: a generator that another thread has begun (but for one that has ended, where it may work), `"use alone"` without `"use among threads"` or `"use first"`, tasks, isolates, `fork`, JavaScript, code that is added later,
  moving a `Resource` into or out of the heap, and system calls other than those for files, sockets, processes, the clock and waiting. `DOUGH_DUMP=:threads` lists these places.
  With `all.alone(run)` the first thread waits until the others have ended, and then `run` may do all that.
- Only the first isolate has threads, not in a task, and not without AVX2. An exception that ends a thread is thrown by `withThreads`. It is a trap if that is no `Error`.
- While a thread lives, what has one owner is left to the collector, or leaks if that does not see it.
- What no other thread can get at, going by its type, costs what it costs without threads. `DOUGH_DUMP=:shared` lists the types that are shared, and by which way.
- What can be called with threads and without is written twice, as the code for threads is slower. A module that begins with `"use among threads"` is only written for them.

## Vectors

`u8x16 u16x8 u32x4 u64x2`, the same with 256 and 512 bits (`u8x32`, `u64x8`...), or `U8<W> U16<W> U32<W> U64<W>` for a width `W` that is a type parameter. `u128` is one
lane. They are values without members, operators or identity. What can be done with them is imported from `"dough"`: `simd.ts` says what each function means, and
`nucleus/simd.h` has its instruction. `load` and `store` take a typed array of integers, and their bounds are proven or checked like an index.
`loadU32s`, `storeU32s` and the like do the same for a `Lasting<u32[]>`. `loadSplat32` and `splatOfU32s` put one number into all lanes.
`prefetch(d, bytes, at)` is a hint, which reads nothing and cannot fail, wherever `at` is. `either(c, a, b)` and `either64` choose without a branch.
`addWords subWords doubleWords mulWords` and `wrapAddWords wrapSubWords` reckon with tuples of a few `u64`, the least first, in one chain of carries.

- Every processor has to have what Bun asks for (x86-64-v2). The program tests that when it starts.
- A `Cpu<W, F>` proves that the processor has vectors of `W` bits and what `F` names (`"avx2" | "avx3" | "avx512" | "aes" | "sha"`). Only the tests make one: `simd128()` always,
  `simd256() early512() simd512() aes128() aes256() aes512() sha128()` or null. `at128(d)` and `at256(d)` give a narrower one. `DOUGH_CPU_WITHOUT=avx512,aes` makes the tests say no.
  `"avx3"` is AVX-512 as Skylake has it (F, BW, DQ, VL, CD), which a vector of 512 bits proves. `"avx512"` adds what Ice Lake and Zen 4 have (VBMI2, IFMA, BITALG, VPOPCNTDQ, VNNI):
  `DOUGH_CPU_WITHOUT=vbmi` takes that away, `avx512` both. As JavaScript the tests ask the processor as well.
- `fused(d, a, b, c)` is `a * b + c` on doubles, rounded once, and `fusedFloats` on lanes with single precision. It needs `"avx2"`, which includes FMA.
- What makes a vector out of something else, or needs a feature, takes a `Cpu`. `d.bytes` is a constant.
- A function is compiled for what its **arguments** prove: a `Cpu`, a wide vector, a value with such a field, or the arguments of the function that a closure is written in.
  It is `error[cpu]` to need more. So the function that tests cannot use the feature itself: `const d = simd256(); if (d !== null) return kernel(d, bytes);`.
  A function with more features is never inlined into one with fewer. A parameter `Cpu<W>` takes one that proves more, and the function is compiled again for it.
- `widest(d => ...)` and `widestAes(d => ...)` make the tests. The closure is compiled for each width, as is any that is given for a parameter of a generic function type.
  Processors with only `"avx3"` slow down for a while after 512 bits, so `widest` gives them 256. `wideFor(length, d => ...)` gives them 512 while long runs of it take a good part of the time, and proves no more than `"avx3"`
  to anybody. `widestFor` has both. `toAligned(d, bytes)` says where long loops had better start.
  `withAes(d)`, `withAvx2(d)`, `withAvx3(d)` and `withAvx512(d)` cost nothing: they go by the type of `d`, and the other case is left out.
- Some arguments are part of the instruction, and have to be constants once functions are inlined (`error[constant]`).

## Secrets

`Secret<T>` is a `T` on which neither time nor addresses may depend. `T` is an integer, a boolean, a vector, a typed array of integers or a `Fixed` (the elements are secret,
the length is not), or a value made of those. It erases to `T`. What is computed from a secret is secret. It is `error[secret]`

- to branch on one (`if`, `?:`, `&&`, loops, `switch`, `check`), to index with one, to divide it, to shift by it, to take `Math.min`, `max` or `abs`, to make it a `number`;
- to leave a check on one that can trap: wrap the arithmetic (`| 0`, `>>> 0`, `wrapU64`, `int(x & 0xffn)`), or have the prover find that it fits;
- to put one where the type is not secret, in `unknown`, or in a list (which leaves copies behind when it grows), or to pass it to a primitive that is not `Blind`.

`declassify(x)` is the way out. `conceal(bytes)` makes a secret copy, and `fillRandomly(bytes)` fills from the system. A comparison gives a `Secret<boolean>`, which
`mask32` and `mask64` turn into all ones or zero. They and `opaque(x)` keep the C compiler from knowing that the value has two cases, or it may branch on it.

- Fields, globals and the results of functions say `Secret`. Local variables are inferred.
- A function that is given a secret for a parameter that is not declared as one is compiled and checked again for that, and its result is secret if what it returns is.
  So one `multiply` serves signing and verifying, and code that branches on its argument cannot be called with a secret. `new C(secret)` of a value class is a `Secret<C>`.
- A view of what is public cannot pass for a view of secrets, which could be written. `Readonly<Secret<Uint8Array>>` takes both, and cannot be written through.
- A secret typed array is zeroed when its owner drops it. If the owner is an object, that is when the collector finds it dead, and so for the object if it has secret fields.
  Registers and the stack are not zeroed.

## Beside JavaScript

A program that the host (`engine/main.ts`) runs may import modules that say `"use dough"`. Before it links them, the host has all that it has found checked and compiled together,
and loads the result, a *guest*. The complete executable has the compilers and the library in it, and another host looks for `$DOUGHC` and `$DOUGH_CC`. If the checker refuses, nothing runs.
The result is kept in `$DOUGH_CACHE`, which has to be the user's own with mode 700, below directories that nobody else can change, by the text of the modules and by which files their names have led to. A module is the file that is behind all links, as for the loader.
With `DOUGH_NATIVE=0`, in a `Worker`, without a compiler, without such a directory (under Bun, one in `$TMPDIR` is tried), or if a module that is found later needs one that has been loaded,
the modules run as TypeScript. So do the compiler and the engine themselves. A program that starts in Dough and is fine by itself, but no guest (see below), is compiled to an executable,
which takes the place of the process, unless there are flags or preloads. `DOUGH_TELL=1` says which it was, and what JavaScript cannot use.
`bun dough check module.ts` only checks. `bun dough build program.ts` makes the executable, which has no engine in it.
JavaScript gets the exports of the modules that it has imported by then. Those of a module that only Dough has imported throw.

What crosses is tested against the declared type, and a `TypeError` is thrown if it does not fit. Nothing is converted: `"1"`, `1.5` and `-0` are no `int`.

| Dough | JavaScript |
| --- | --- |
| numbers, `boolean`, `string`, `null`, `undefined`, `unknown`, literals, enums | the same word |
| `u64`, `i64` | a BigInt that fits |
| an instance of a class | the same object. Its fields are properties, and a write is tested |
| a parameter `Uint8Array` | a view of the same bytes. If the function can run JavaScript, the buffer cannot be detached meanwhile, and one that is resizable is refused |
| a result `Uint8Array` | JavaScript gets the bytes |
| `Own<Uint8Array>`, `Gc<Uint8Array>`, a `readonly` field, an exported constant | both have the bytes, and the buffer can never be detached. What is `Own` has to be the whole of its buffer |
| `v as Uint8Array` | a view, which is stale after anything that can run JavaScript |
| a function | a function. It is the same one each time that it crosses |
| an interface | an instance of a class that implements it, or else an object, whose methods are looked up when they are called |
| `Promise`, `Generator`, `Each<T>` | a promise, an iterator, whatever can be iterated |
| arrays, tuples, object types | the original or a copy, see below |
| `Map`, `Set` | a copy |
| `Gc` of an object type, array, tuple, `Record`, `Map` or `Set` | the same object, see "face" below |

- Anything else does not cross. Such an export throws when it is used, and so does a field that has one owner, but `console.log`, `JSON.stringify`, `structuredClone` and deep equality get a copy.
- A function to which arrays or objects are lent is compiled once more, with all that it passes them to, to work on the originals (`compiler/seeing.ts`). That does what TypeScript does, in the same order.
  A property or an item is tested when it is read. What does not fit throws then, after what has been done so far, and what is never read does not. A property has to be the object's own and to have a value.
  So arguments can overlap, callbacks can change them, and JavaScript can get a view: as the result, or as an argument of a callback that is not kept. It gets the original. What native code keeps is
  handed over or pinned, see below, at that moment. None of this can be done if a variable has views of native data too, if a view is put in a closure that is kept or passed to a constructor, a virtual
  method, a generator or an `async` function, or for `slice`, `splice`, `shift` and the like. Copies are made then, and where they pay: if the function goes through an array in nested loops.
- A copy is made of plain data only: no holes, accessors, proxies, inherited properties or other methods. What could tell it from the original throws.
  - Lent: what the function does to the copy is done to the original when it returns. It is refused if it also runs JavaScript, if it changes which objects are in the copy, or if the arguments overlap.
    If it only reads, the original is compared whenever JavaScript returns to native code, which traps if there is a change. That costs nothing for an array that has been left alone, and a look at each object.
  - Not made, where a function only asks an array of numbers, strings, instances and the like for its length, reads items or replaces them, outside of nested loops (`compiler/looking.ts`). An item is tested
    when it is got to. One that does not fit throws then, after what has been done so far, and one that is never got to does not.
  - Handed over (`Own`, a field, the result of a function of JavaScript, `v as T`): native code owns it, and any use of the original throws.
  - A value that native code copies (see above) is pinned if it is kept, returned or passed on: any change throws. So is what JavaScript gets of one, unless it is new.
  - What is handed over, pinned, spread or enumerated has to have just the fields of its type, in that order.
- What is `Gc` has a face (`compiler/faces.ts`, `engine/faces.ts`): a plain object, array, map or set, always the same one, whose fields, items and entries are the native ones. A write is tested. All that is in it has to be
  `Gc` as well, or to have no identity. Only of a tuple there is a new copy each time, which cannot be changed. What JavaScript gives for one is adopted: all of it is tested, with what it shares and where it contains itself, and then it becomes the face, or else all stays as it was.
  It has to be plain data, with no prototype but the usual one or none, not frozen if native code assigns to a field of that name, and not the face of another type. Further properties stay, unless native code spreads it or asks with `in`.
  To delete or redefine what is not optional, to freeze an array or to change a prototype throws. An array on which JavaScript keeps working, or in which it leaves a gap, is borrowed (`engine/borrowed.ts`): it is like any other until native
  code that gets at such arrays goes on, and is tested then. For as long as it does not fit, that throws. In a module that leaves it to the compiler where values live, whatever would be refused, handed over,
  pinned or watched here is taken for `Gc`. An argument that a function only uses is lent all the same, and stays what it is.
- JavaScript can add properties to an instance, unless native code asks with `in` or `for...in` what it lacks. It cannot extend the class, change a prototype or a constructor, delete, redefine or freeze a field, hide a method, write what is `readonly`
  or `private`, or call what is `private`. A class that extends one of JavaScript's, `Error` for one, is an ordinary class of JavaScript with native methods. It is used like what follows.
- What a module imports from JavaScript, and a global that the library lacks, is `unknown`, or has the type that its `.ts` or `.d.ts` file or a `declare` gives it. `unknown` can be used like `any`:
  members, calls, `new`, operators, `for...of`, `await` and patterns mean what they mean in JavaScript. Results, fields and constants that have a type are tested when they are read, but fields and
  constants that would be copied stay `unknown`. Of an instance of a class of JavaScript only this is known: it is an object. `instanceof` is asked. Arguments are given away, so a view has to be copied.
- A function is refused if it uses `this` and functions of its type are called on what cannot be passed (in an ordinary module a view or what has one owner, else all), or if it takes more than its type says and those are given to `map` and the like. An instance passes for an
  interface if its class says `implements`.
- A function that can run JavaScript can do whatever any export, method or write to a field does. Views and proofs do not outlast a call of it, as for any other effect. Two typed arrays can be the same bytes.
  `"use no js"` is an error if that can happen.
- `"use script"` in an exported function: it is checked, and Dough calls native code, but JavaScript gets the function as it is written, so that it is compiled together with its callers and callbacks.
  Nothing is tested or copied then. It can refer to functions, enums and literal constants of its module, which come along, and to what is imported from `"dough"` or from JavaScript (`error[script]`).
- A trap leaves all native functions up to where JavaScript has called, without running `catch`, `finally` or `using`, and is thrown there: an `Error` with the code `ERR_DOUGH_TRAP`, or a `RangeError` if
  the stack is used up or an array too long. An `async` function rejects its promise. So a bad request fails, and the server goes on. That is safe because every field has a value of its type
  at any place that can trap: it is an error if one can while a value has been moved out of a field, or while a constructor has given `this` away and not set all fields. What the functions owned is left to the collector.
  Running out of memory ends the process.
- A guest is a program of its own. It shares the heap and the strings with the host, and can call what `engine/guest.ts` offers, through the library only. The host has been checked with closures that may take up any offer,
  the guest with models of the offers that may come in by any door (`lib/guest/host.ts`). System calls, tasks, isolates, and the directives but for `inline`, `noinline`, `cold`, `table`, `total`, `script` and `no ...` are not for guests.
- Where native code neither agrees nor traps: `===`, and what goes by it, tells a copy from the original. What has been handed over has another prototype, and a `Map` or `Set` is empty for who applies
  the methods of the prototype to it. A function that comes from a closure has no `name`. A built-in function that is called on what cannot be passed gets no `this`.
  The methods of built-in prototypes are taken to be the original ones. What only inherits from the prototype of a class of Dough is no `instanceof` it. To set an optional field of a lent copy to `undefined` does not add it to the original.
  A face that is made has the optional fields that are not `undefined` by then, in the order of the type.

JavaScript that is compiled from a profile (`engine/aot-guests.ts`) goes by what the guest says of itself (`compiler/sketch.ts`). A field is a test of the class and a load or a store. A call tests the
arguments, unless they are known, and passes them as they are. Of an object type with a few numbers and the like it passes the fields, if they are only read. A face is passed as it is, and a `number` behind it is a load or a store, also in plaits. A small function is opened in place
(`compiler/drawing.ts`), one with loops if it takes or gives an array or calls JavaScript, whose function or method is then opened in its turn. Its checks are proved again there, or tested. It works on the
arrays of JavaScript themselves, also while it calls back, and makes arrays and objects for its results as a literal would (`engine/helpers.ts`), so one that is taken apart at once is never made.

### In Bun

`bun --preload runtime/bun/preload.ts app.ts` does the same with Bun's C compiler, and `runtime/bun/build.ts` makes an executable. There are two heaps, of which the native one has at most 4 GB.
What would be opened in place is translated to JavaScript, with its checks (`compiler/translation.ts`), and left to Bun's compilers. That reads properties as JavaScript does, so also by getters and
from prototypes. Anything else is a call of C, which has to call back for each property of an original.

- Strings are copied. An instance has an object that stands for it, with accessors of its own for the fields. `getOwnPropertyDescriptor` shows them. It takes no other properties, it cannot be used through
  a `Proxy` or as a prototype, and freezing it does nothing. It is replaced if only native code refers to it, so a `WeakMap` can lose it. A cycle through both heaps is never collected.
- A buffer of Bun's cannot be made to stay. If it is lent, native code traps where it finds it detached. `Own` copies and detaches it: its elements are `undefined` from then on, and anything else throws.
  `Gc` takes only what native code has made. `ArrayBuffer.prototype.transfer.call` detaches that, and native code goes on with the bytes.
- What is pinned is frozen, so sloppy code and `Reflect` fail to change it without an exception. An array that has been handed over is longer by one. Comparing a lent array takes a look at each element.
- A `Gc` of an object type, array, `Map` or `Set` does not cross. A field that has one owner throws for all but `console.log`. What a function does with `this` and its arguments is judged by its text.
- `runtime/bun/bridge.ts`, `faces.ts`, `compiler/translation.ts` and `nucleus/bun.h` are trusted. They count on Bun's representation of numbers, and on where an object has its structure and its first property. A trap in the host ends the process.

## Writing an interpreter that can be specialized

An interpreter is also the template of its compiler. All of this erases, or means nothing as JavaScript.

- `isSpecialized()`, `isProfiled()` and their like are `false` in the program as it is written. `unexpected()` is where a copy hands over to the interpreter.
- `declare readonly plan: Ghost<u32[]>` is a field that only the specializer can answer for. It takes no room, has more than one possible value, and any use of it traps.
- `readonly ways: Hinted<u8> = 0` takes no room either, and is 0 (or `false`) where the specializer has no answer. It cannot be read before the constructor of its class is through,
  and the keys of such an instance cannot be listed. No member of a subclass has the name of either.
- `"use open"`: a copy may take the body in place of the call. `"use repeatable"`: calling it again does no harm, so an instruction can start over after it.
  It is taken to change only what it makes, unless it says `"use rearranging"` too.
  `"use values"`: the arguments need not go through the stack. `"use replaceable"`: the specializer writes the body. `"use early"`: a method `at(i)` whose result stays the same, so it is asked before the loop.
  These are believed, so only `engine/` and `runtime/` may say them. `"use open"` is a hint.
- `isClear(word, bits)` asks whether promises hold. In a copy it is a look at the counter of that copy.
- A class that `implements Staged` gets subclasses from the specializer. An instance goes through *stages*, each of which adds a field: `stageOf`, `isAtStage`, `advance`, `fieldAt`, `setField`,
  `fitsField`, `fieldInOrder`, `leaveStage`. A field has a valid value of its type at all stages, so a wrong claim about a stage reads a wrong value and nothing else.
- `promiseCode`, `promiseMark`, `promiseKind`, `guessCode`, `planFor` pass what a profile says to the specializer (`promiseMark` of what comes out of a list also says that the field which has led to the owner of the list leads there from it too). The checker of copies does not believe them.

## Woven code

The cases of an interpreter are also *stencils*: pieces of machine code with holes. `weave` copies them one after the other and fills the holes, so that nothing is left to decode
and to dispatch. Only `bun/cc` makes stencils. Elsewhere, and as JavaScript, `weave` returns null and the rest means nothing. `tests/agree/woven.ts` has it all, `engine/weave.ts` uses it.

- `"use woven"` goes with `"use threaded"`. The function captures nothing, is only called as a value, has one `windowAt`, and begins each round with `pc = anywhere(pc)`, `ops = unitsIn(ops)`,
  tests that only depend on `pc` and `ops.length`, `const a = ops[pc + 1]` and a `switch` on `ops[pc] & 255` or `caseOf(ops[pc])`. Cases from 256 to 511 can only be woven.
- `weave(f, plan, units)` returns a function like `f`, the *cloth*, or null. The plan has eight words for each *stitch*: the stencil and seven units, two in a word; the place, plus 2^31 if
  it is where the interpreter comes in; the stitches that `pc += n`, `pc = ` two units and a long way lead to. All else finds its stitch by the place, or the interpreter takes a step.
- Case `c` has the stencils `16c`, which only does what is usual, `16c + 4`, all that needs no call, `16c + 8`, all, and below 256 `16c + 15`, which goes the long way at once.
  With `k` more, up to 3, it takes the register that unit `k` names from the stitch before, which has to give it.
  After all cases: a step of the interpreter, a stitch that gives the register of its first unit, and the beginning of `f`, which can only be the first stitch.
  `traitsOf(f, stencil)` is 0 if there is none, or has in its bytes: `n`, the first of the two units, `k`, and whether it gives (1) and can go the long way (4).
- `wear(cloth)`: from the next round on the function is in the cloth and has its units, which may be more than it had. If that is not a cloth, it is in the interpreter.
- `sewn(list, i)` is `list[i]` at the time of weaving, of the list that `yarn(n, list)` has named for the `n`th such variable. Nothing else may mention the variable. The code only keeps the element alive while it runs.
- `usually(x, c)` is `c` in a stencil. `early(k, x)` is unit `k` of the first stitch. The checker knows nothing of either but the type.
- From `atLength()` on a stencil goes the long way, if it has not changed anything yet. `aside()`: this is seldom, but needs no long way. `farAside()` says so for copies too.
- `hold(list, x)` keeps `x` in a register, for one such list. `held(list)` is what has last been held in this call, or the element that unit 3 of the beginning names, or the first after `wear`.
- `takeStep()`, on the long way: the instruction at the next place is run as the interpreter would, whatever has been woven for it.
- `weaveAhead(f, plan, units, ticket)` makes a cloth for another isolate, if it can, and leaves it under a number from 1 to 256 that is free. Nothing is sewn in yet. An isolate that does so weaves nothing for itself.
  `takeCloth(f, ticket, isWanted, units)` returns it with the lists that `yarn` has named and with these units, which have to be as many, or null. It has to have woven before, and to be the only one that takes from that isolate.
- `unweave(cloth)`: it is not going to be called or worn again. Whoever is in it can finish.
- A task cannot run such a function. `wear` comes after `ops` has been set, and nothing else sets it. The elements of a list are references, `unknown` or words of 64 bits, and `usually` takes no views.

## Braids

A braid is woven from the cases of an interpreter whose registers are plain words. It keeps them in registers of the processor, the *spools*, from one stitch to the next, and calls and returns
as the processor does. Only `bun/cc` makes the stencils. Elsewhere, and as JavaScript, `braid` and `formOf` return 0, no gate is open and the rest means nothing.
`tests/agree/braided.ts` has it all, `engine/wasm/braid.ts` uses it.

- `"use braided"` goes with `"use threaded"`, and a program has one such function. It returns nothing, has nothing to do after its loop, has a case that only returns, and catches what its cases throw. It gets its instructions with
  `atLeast(unitsIn(list), n)`, begins each round as for woven code, but with tests that only depend on `pc`, and keeps one `Window<u64>` that changes
  and one view of bytes, the memory, for which each round begins with `mem = anyLength(mem)`.
- All its windows are on one list. `windowAbove(w, n, last)` and `windowBelow(w, n, first)` move one and trap beyond the limit, `fitsAbove` asks first, `startIn(w, list)` is where it begins.
  `windowBeside(w, by)` begins there on a `Stack` that is no shorter, for `by = distance(list, stack)` from before the loop, which is good for nothing else.
  The stack is a constant, or cases use it. Its elements are never in spools.
- A case that calls nothing on its usual way has a stencil for each *form*. `formOf(f, stencil)` is 0 after the last, or has three bits for each of the units 1 to 4: the register that it names is in
  the window (0), in a spool for words (1), in one for floats as a double (2) or a single (3), where that of unit 1 is (4), zero (5), the number in the units 6 and 7 (6), or with the next one in a spool for floats (7),
  if it is only got at by `wideAt(w, i)` and `setWide(w, i, vector)`. From case 320 on all that can be in a spool is.
  From bit 12 on: the case, from 22 and 26 which of the units name what is read and written, in bit 30 whether it is for far memory, and in bit 31 whether for a *small* address. `traitsOf` is as for woven code.
  A spool for words is small if its upper half is clear. `formOf(f, 65536 + stencil)` has in three bits the unit whose spool has to be, or 7 if none is afterwards, in bit 3 whether that of unit 1 is afterwards,
  and from bit 4 on the units whose spools have to have been for that.
  A spool for words can have an object, of one class for all: `grasp(w, i, object)` puts it there, for unit 1, and `grasped(w, i)` is what it has had at first. Elsewhere both are traps.
  From bit 8 on are the units whose spools have to have one, and bit 12 says that that of unit 1 has afterwards.
  After all cases: 1021 has the interpreter run the instruction at its place, 1022 jumps unless it has got to the place in the units 1 and 2, and 1023 leaves the rest to the interpreter.
- `caseAmong(unit)` is `caseOf` for 2048 cases. `case among(first, n):` stands for `n` cases from 256 on with the same text, in which `chosen()` is the constant from 0 to `n - 1` that tells them apart.
  `numberFrom(unit)`, in a case that only computes words of the window, and has one instruction on vectors with a constant: that is taken from the unit.
- `braid(f, plan)` returns a number for `unbraid`, or 0. The plan is as for `weave`. A unit that names a spool has its number, one of eight. What is changed must not have two names.
  The highest byte of the first way of a stitch has a bit for each spool that is small there, that of the second for each that has an object. That has to follow from what each stitch that leads there says. Behind a door none is.
  That of the third is a number of stitches from this one on: nops put them behind the next multiple of 64 if they then reach over one less.
  A stitch without a stencil is a *row*, or with 2^31 in its place a *door*: it opens the gate of that number to the stitch that it names first.
  Numbers that fit one byte are put in one. On processors that decode anew what lies around a jump that reaches a multiple of 32, nops ahead of a stitch keep its jumps off these.
- There is a *gate* for each multiple of 8 below 2^21. `shut(f, gate)` makes it lead to the interpreter, which goes on at the place of that number, and `leadLike(gate, other)` to where the other leads. To go through one that is not `isMade` is a trap.
- At the end of the round: `descend(gate, window)` calls, `descendAside(window)` calls its second way (and does nothing in the interpreter), `passOn(gate)` jumps, `ascend(x)` returns to the last that has called, with `x` in the first spool of either kind if it is the interpreter that does,
  and `byRow(n)` goes where row `n` says, counted from the one that is its second way, or else the third way. `isNested()`: there is somebody to return to. If not, `ascend` does nothing in the interpreter, and ends the function in a braid.
  `stay()`: the interpreter does not go back to the braid after this instruction. It returns whether it would have. An exception forgets all who have called.
- `farBytes()` is an empty view of 5 GB of shared addresses, and `moreOf(bytes, n)` a longer one. What lies beyond cannot be touched. A stencil for far memory takes the memory to have that length,
  so tests fall away. If it touches what is not there, or the memory is not far, it goes through gate 0.
- A task cannot run such a function.

## Plaits

A plait is a braid whose spools have types. The function is never run as it stands: it is the list of what a stitch can do. To call it is to go through a gate. Only `bun/cc` makes the stencils.
Elsewhere, and as JavaScript, `plait` and `needsOf` return 0, and it must not be called. `tests/agree/plaited.ts` has it all, `engine/plait/` uses it.

- `"use plaited"` goes with `"use threaded"`, and a program has one such function. It takes a gate, a `Window<unknown>`, a `u16` (the *depth*), a `u32` and six values, and returns a value or throws.
  Each round begins with `pc = anywhere(pc)` and `depth = anyLevel(depth)`. Nothing else lasts from one case to the next but the window and what does not change.
  What is ahead of the loop does not run, so it must not look at globals, and tests ahead of the `switch` only depend on `pc`. A case leaves `pc` alone, and reads `code[pc + 1]` to `code[pc + 7]`.
- `spools<T>()` is a *bank*: a view of the spools as `T`, which is `unknown` (the first bank), `i32`, `u32`, a word of 64 bits, `number`, `raw64` (into which a `number` fits), `string`, a class or a `Fixed`. The types are numbered from 1 in that order, and 0 is
  any bits. A case names a spool by one of the units 1 to 4, and either reads or writes it. There are eight for words and eight for floats. At a gate the first six have the values, which a case may read by a constant.
- `sewnAs<T>(unit)` is the element of list 0 that the unit names, as `unknown`, `string` or a class.
- `spread(bytes)` and `spreadList(list)` take a field of what a spool has. Where the elements begin goes to the spool of unit 1, how many they are to that of unit 2, and both are marked with the number in unit 5.
  `regroup(n)` counts the bytes of unit 2 by 2, 4 or 8. `spreadAs<Lasting<A>>(unit)` is the array again, with the count that unit 4 names, which must have the same mark. Only its length and its elements can be got at.
  The types from 57 on are for these: counts by 1, 2, 4, 8 bytes, then the beginning of values, doubles, bits. They are lost at each stitch that does more than compute, load and store (bit 7 of what it does is not set).
  A case that comes by the element at the place in the unit after the beginning, a `u32`, on all ways onward marks that spool if unit 5 is not 0 or the form is sure, and has each form once more, proven (bit 23), for a place with the mark, without a count.
- `takeFraction(value)` and `takeNumber(value)` say whether it is held as a double, or is any number, and not NaN. Then the spool of unit 1 gets it. `takeTwo(all, i, all[i])` and `takeTwoNumbers` do the same for the elements `i - 1` and `i` of a `Fixed`, and the units 1 and 2. `takeTwoOf(list, i)` and `takeTwoNumbersOf` do it for the elements `i` and `i + 1` of a list of words, if it has them.
- `putTwoNumbers(all, i, all[i], a, b)` stores `a` at `i - 1` and `b` at `i` of the `Fixed<unknown>` that unit 1 leads to, with `i` in unit 5, which is not 0. `putTwo` only does if the last 21 bits of neither are zeros. They say whether they have: not while the collector marks, unless it is `told`.
- `settle(i, bytes)`, ahead of `plait`, says whether these are part of a buffer of bytes in the heap, and then names them by a number below 16. `settled()` puts where they begin in the spool of unit 1. Their number is in unit 5, and how long they are at least, below 2^31, in 6 and 7.
  The mark is 240 more than the number, and it is never lost. A case that looks at bits with `spreadAs` has each form once more, sure, for these, with the count in the units 4 and 5.
- At the end of the round: `branch()` goes to the target, `callThrough(gate, n)` calls with the first six spools, puts the result where unit 1 says and goes to the target if there is an exception, `jumpThrough(gate, n)` jumps,
  `goBack(x)` returns, `byRow(n)` goes where row `n` after the stitch says, or the last. `giveUp()` takes the third way at once, with nothing written. A case that throws goes to the target, where `takeThrown()` gets the exception.
  `handed()` is the `n` of who has called, as long as all stitches since the gate have asked for it.
- A case has *quick* forms, which call nothing, and if it may need more a *long* one, which is a call. A quick form takes the third way where it would need a call or says `atLength()`. The long form starts over.
  A case that has no long form and does not give up has nowhere to go, and `bun/cc` stops with an error if it takes a call, unless the program audits itself or is trained: then what sews has to do without it.
  A quick form that makes a list and then one object looks ahead of both whether there is room for the object.
  A case that begins with `atLength()` and neither gives up nor branches may also have a *bare* form, after which all spools are lost. It counts as long, with 7 from bit 11 on.
  `needsOf(f, stencil, 5)` is 0 after the last, or has the case, in bit 10 whether it is long, from bit 11 the unit whose spool is that of unit 1, from 14 the unit for which the number in the units 6 and 7 stands,
  in 17 whether it gives up, in 18 whether it branches, in 19 whether it is *sure* and from 20 the unit that is *kept*. The words 0 to 4 have, a byte for each unit, the types that it reads, writes and finds sewn in (two words), and where the units are, which it spoils and what else it does.
- A quick form that calls nothing and has to do with floats or shifts has a twin for processors with AVX2 and BMI2, which is taken in its place.
  So has a short form of woven code that boxes a number or shifts.
- A case that takes the element at unit 5 of a spool that is a `Fixed`, or of its `Tail`, has each quick form once more, sure, without the test of the length. It needs a spool that has shown so much *room*.
  The other forms show it, if they begin with the test and do not branch. Room is moved, kept and fetched with the type. From 64 elements on it is noted in eights, up to 568: what is shown is rounded down, what is needed up. An instance has room for the least length of its `Tail`, and one that the case has just made for its length, if that is a constant (the first byte of word 2). The last byte of word 4 has the unit less one, with 8 if it shows room and 16 if it needs it.
- One class can say `implements Badged`. It has a `Tail`, and nothing extends it. An instance has a *badge* of 16 bits, at first 0, whose five low bits say how long the tail is at least. `award(x, badge)` sets it, or 0 if the tail
  is shorter. `badgeOf(x)` reads it, and may say 0 at any time. A store to a field of a type `Sheds<T>`, of any class, takes it off. These three are for all code.
  In a case, `showing<T, V>(v, y, z)` is `v` if it has the badge in unit 7, and gives up otherwise. It has to be all that unit 1 gets, which has then shown that much room. `isShowing` and `seemsShowing` only ask.
  `pinOn(x, y, z)` sets that badge on what unit 1 has, which needs the room, or on the one thing that it gets. Unit 6 is filled in. If `v` is no instance, `showing` and `seemsShowing` may be very slow in a quick form.
- `valueInField(v, c, d, y, z, x)`, `intInField`, `truthInField`, `numberInField` (without `x`) and `putIntInField(v, c, d, y, z, it)`, `putTruthInField`, `putNumberInField` are about the field number z of those that are set at the
  stage y. They give up unless `v` is at that stage, or at c or d. With a constant in the place of these two, only y is looked for, and with 0 it may be very slow if `v` is no instance. In the plan all three name stages for which `entryInOrder` says the same, and that it is of the form.
  A field for values, in the first 512 bytes, is written by `boxIntInField`, `boxedInField` and `wholeInField` (a number or an integer, or what unit 5 says, as below), if `takenBy` says so, by `putAnyInField`, if it `takesAll`, and by `putCellInField(v, c, d, y, z, x, it)`, which looks for y only. It gives up
  unless `isTakenBy` holds of `it`, or `it` is what unit 5 says in the plan: 10 undefined, 2 null, 6 false, 7 true, 0 nothing. With `isOne`, only the first of the classes will do. `putOtherInField(v, c, d, y, z, x)` writes what unit 5 says. The units from 3 on are filled in, and the case does nothing else with them.
  `beAtStage(v, c, d, y)` only looks. `goToStage(v, c, d, y, z)` takes it from y to z, if it has room for the fields, and z counts as all three. A case has one of these, on all ways onward, and `v` is what unit 2 has if it writes unit 1, else what unit 1 has. If the upper byte of unit 5 is a number below 128, the spool has type 56 afterwards,
  with that number for room. All stitches that have the number name the same three stages. The sure forms ask for type and number, and do not look.
  `bornAtStage<T>(c, d, y, z)` is new, at y, and has the last stage z, which has a field. `T` is the class that is `Staged`, whose own fields are whole numbers or addresses that may be 0, and are. Unit 1 gets it, with the number, and told. The proven forms ask for that too, and have no barrier.
- `tellOf(x)` lets the collector hear of the instance that unit 1 has, which has a `Tail` of elements of up to 8 bytes. The spool is then *told*, and so is one that gets what the case has just made, until a stitch does more than compute, load and store.
  That is moved, kept and fetched with the room, as its bit 7. Where ways meet without a declared state, it holds if it does on all. `told(x)` is `x`, and needs it. There is no barrier for a store to a field of it, or to the element at unit 5, which is below 32.
- A case that has no long form, and neither calls nor leaves, has each quick form once more for each unit that it reads, with that unit kept: it names a word of the frame.
- The form of a case from 1024 on has 1024 less, and bit 24. From case 1008 to 1023: move (a word, a float), keep in the *frame*, fetch from it, swap, open a frame of up to 111 words, close it, jump, trap, copy within the frame. A call needs a frame of an odd size, and to leave needs none.
  `valueIn(i)`, `wordIn(i)` and `floatIn(i)` look at a spool, or from 8 on at a word of the frame, and `valueIn` traps if that is not known to be a value. `stackPlace()` is where the frame is, to be compared with `stackPlaceHere()`.
- `plait(f, plan, declared)` returns a number for `unbraid`, or 0. The plan is as for `braid`. `declared` has *states* of 256 bytes: the types of the spools for words, of those for floats and of the frame, its size at 127, and from 128 on the room of each.
  The place of a stitch is one more than the number of its state, or 0, and with 2^30 it is put aside. What is reached from behind has to have a state. A plan whose types do not fit is a trap.
- `plaitAhead(f, plan, declared, ticket)` and `braidAhead(f, plan, ticket)` are like `weaveAhead`, and say whether it has been done. `takePlait(ticket, isWanted)` opens the gates of the caller and returns what `plait` or `braid` does.
- The gates are not those of braids. `bar(f, gate)` makes one lead to case 0, which gets the six values and has to go back.
- `fraction(x)` is `x`, with the hint that it is not whole. A task cannot call such a function.

## Landings

Copies that are values of a `Landing<F>` can touch far memory without tests (`compiler/landing.ts`, `engine/aot-wasm.ts`). Only `bun/cc` compiles them.

- `F` takes up to five objects or `u64` and returns `u64`. Any function of that type can be a value of it. A task cannot call one.
- `aimAt(bytes, fault)` names the far memory for such calls, until the collector runs. `isAimedAt(bytes, isNow)` asks for that, or for the memory of the call that is under way.
- If a copy touches what is not there, that call throws `fault`. The frames in between are of copies, which own nothing and are only called by each other. Their handlers do not run.

## Ordinary TypeScript

An ordinary module of a program that imports nothing from `"dough"` gets more of JavaScript (`lib/usual/`, `compiler/usual.ts`, `loose.ts`, `sugar.ts`). It does what JavaScript does, traps, or is refused.
`lib/usual/parts.txt` says which words of a program bring in which file, so that nothing grows a program that does not use it.

- `Record<string, V>` and index signatures, computed keys, `delete`, `in`, `for...in`, spread, rest, `Object.*`. An object type whose optional fields or order of keys the program can see gets a hidden list of its keys.
- `any`, `any[]` and `Record<string, any>` can be read, written and called. What is done is written out for each type that the value can have. What none of them has traps. What a class that is not ordinary keeps private is not there, or traps.
- `==`, `var`, static blocks, tagged templates, `arguments.length`, namespaces of constants and functions, `yield*`, generators that return or are sent values, async generators, `for await`, `await` at the top, `await using` in blocks.
- A field that can be seen before the constructor sets it, and what begins as `null!` or `undefined as any`, can hold that, and is tested where it is used. `x!` lets pass what is expected anyway, and so does `a?.b!`.
- What literals make for a record to which keys are assigned is made as a record.
- If an executable is refused in spite of all guesses, it gives up only the types that are in the way. A type of lists, tuples, maps or objects whose values meet `any` is opened: wherever the program has it, it has the form that `any` can look into. A statement of a module that is refused all the same is loosened: it is compiled like JavaScript, and what it hands to the others is checked. All else keeps its types and its speed. A function in `any` stays the same function. This step is left out if a prototype of the library is changed or passed on, or `[Symbol.iterator]` is assigned to, and it traps where such a prototype is changed by another way.
- What is global, or a module of Node, is called through its object if the program may change it. To change what is called by its name all the same traps.
- If that is refused too, it is tried without its types (`compiler/untyped.ts`): all is `any` but names of numbers, texts and booleans, and these too if a cast lies about them. Literals make records and lists of `any`. If that is refused too, classes become functions with prototypes (`compiler/opened.ts`, `lib/usual/objects.ts`). What is added to a list, a function or another object of the library, and the prototype that it is given, are kept beside it. As a last resort local functions are variables of `any` too. A compiler that traps goes on with the next of these steps. They are also preferred if text is parsed into a class or into another type that JSON cannot make, if a record is asked by a computed key in a program that writes a name that all objects have and does not ask for own properties, if a list, a map or a record is expected out of `any` where only others have gone, or if something could not be done with a list or a record of `any`. `DOUGH_UNTYPED=m`, `=k`, `=1` and `=2` begin with them, `=0` forbids them, `DOUGH_STAY=1` does not go on.
- A `declare` field that nothing assigns does not exist. A cast of a new array to an array of less copies it, with tests. An array that begins empty and is only filled at places that nothing counts has holes, and so have all of its type once it gets to where one of them is wanted.
- What is not in an array or a record is `undefined` where the program looks prepared for that, for names in array patterns, and in an executable for constants and variables that stay in their function, for operands, at an index that may have a fraction and for what has been seen to be missing. It is tested when a value is needed. Elsewhere it traps. A list, a map, a record, a tuple, a promise, a generator and the parameters and results of function types get room for it if it is likely, or if it is no number and room is cheap: not for keys, nor in lists of what is no address. A number that is missing is `NaN` where that is compared, tested or shown, and where it is a double anyway. A function that gets or returns one is compiled once more for that. A field, a list or a map that keeps what is computed from one holds doubles, unless that is needed as a position or for its bits. A store at the end of a list of numbers or texts adds to it. One before its start is dropped if the index looks as if it could be negative, and what could see the property traps. An enum that gets numbers which may be no members of it is `number`. A parameter of a function type gets room for nothing if some function of the type does without it, and so do the numbers, texts and booleans of a function that becomes `any`. What is `any` and is cast, declared or passed as a primitive or a list stays `any` where the program asks what it is or only shows it. A typed array takes no notice of a store outside of it.
- A union of literals or an enum to which the program casts text or numbers is taken for text or a number. A cast to one literal is no cast. A cast that only serves to ask `typeof` or the truth of a member looks at the value itself. A type that `JSON.parse` is taken for, and that a text in the program does not fit, is `any`.
- What a `try` can get to throws a `TypeError` for members of `null` and `undefined` and for calls of what is no function, and a `RangeError` for lengths that are out of range. If its message is not known, reading that traps. A program that speaks of `RangeError` or of the stack gets one at a depth of 45,000 calls.
- A class that is given to a constant, or that a function makes of its arguments and of nothing else (a mixin), is declared where that happens, at the top of a module.
- An `Iterable` or an `ArrayLike` is an array, or what else is passed for it. An `Iterator` is a generator, or what the program has written in its place. An array that is cast to one with narrower elements stays what it is.
- A local that a function can use before it is declared is tested then, and throws a `ReferenceError`; so does a global, where a `try` may see that. A literal that is declared `any` and changed by its name is made as a record or a list of `any`.
- Typed arrays of all kinds can lie in one `ArrayBuffer`. What is read from a `BigInt64Array` is a `bigint`.
- A generic function in an object literal has an instance for the types of each call, like one that is called by its name.
- A function that is called through `any` tests whether it gets what its parameters say, and has an instance for that and one for anything. Where it says a list, it traps for what is none.
- `Map` and `Set` can be extended. The typed arrays, the errors, `Array`, `Map`, `Set` and `Date` are values like the classes of the program.
- `new Array(n)` and `[, x]` have `undefined` for their holes. What treats holes in another way takes `undefined` for a hole if holes have been made in arrays of such elements, and traps if `undefined` has been put into one as well. In an array of `any` it traps on `undefined`.
- `bigint`, regular expressions, `Date`, `Symbol`, `JSON.parse` (into the type that is expected, with tests), promises with Bun's order of jobs, timers, `console`, and parts of `process`, `Bun`, `Buffer`, `fs`, `path`, `os`, `events`, `util`, `assert`, `crypto`, `url`, `timers/promises`, `async_hooks`, `perf_hooks`, `querystring`, `string_decoder`, `zlib`, `stream`, `readline`, `net`, `dns`, `child_process`, `diagnostics_channel`. `URL`, `AbortController`, `EventTarget`, `Reflect`, `DisposableStack`. `Headers`, `Request`, `Response`, `Blob`, `FormData`, the streams of browsers, `fetch`, `WebSocket`, `MessageChannel`, `Atomics`, `crypto.subtle`.
- Without types, a loop is written twice. If its names hold what the type checker says when it begins, the copy that relies on it runs. Fields, items and methods are first looked for where the type checker expects them.
- A program that makes a `Proxy` is compiled without its types. So is one that silences TypeScript (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`), but for names of numbers, texts and booleans.
- With `DOUGH_HYBRID=1`, what would lose all its types first tries to keep some (`Program.mixesOpen`). JavaScript, `plain/` and files that run late have none. Beside them nothing is taken for a type unless a test has shown it: the place that gets such a value takes anything, a function gets a second instance, and a class or a type that they may get hold of is opened. A program that seems to change a prototype of the library does not try; to change one all the same traps.
- What a module asks about globals (`typeof process`) is answered by the compiler, and a constant that only names a global is replaced by it.
- Some modules of Node are ordinary JavaScript in `lib/usual/plain/`. `modules.txt` says which file has which name, and `compiler/plain.ts` leads imports there. They are compiled like the program, with classes as functions, so a program that needs one begins with that step.
  What has `!` in `modules.txt` takes the place of what the library has if the program wants more than that, as when `readline` may get a terminal. `plain/@name.ts` stands for `engine/host/js/name.js`, and `plain/host-name.ts` takes its place.
  A program with a server of its own that names no other place is taken to talk to that server: it gets no name servers, and `fetch` and `Bun.serve` get no TLS unless it says `https`. To need them all the same traps.
  What takes an engine is refused: a worker or a child process that runs another script, `ipc`, options of `Bun.serve` that the library does not have.
  Sockets and processes of Node stand on `node-io-raw.ts`. `fetch`, `WebSocket`, `Bun.serve` and `Bun.$` stand on the loop of `bun/net`, which `polling.ts` gives its turns. What calls back from there only notes what has happened.
  A program that keeps no types gets the streams of `plain/`. To show what is inside a stream traps.
  Hashes and ciphers are streams in a program that seems to pour something into them. `map`, `filter` and their like are methods of streams in a program that calls them on one.
- Without types, the globals and static members in `lib/usual/globals.txt` are values, and those that a program assigns to are variables (`compiler/globals.ts`). Those that only browsers have (`lib/usual/browser.txt`) are not defined, as in Bun. A method of the library that is read by a computed key is a function with its name; it traps when it is called, unless the program names it or calls by such keys.
- `Error` in `bun/` is that of `lib/error.ts`, whatever the program gets. What extends it must be caught in the library.
- `import.meta` and `process.argv` tell where the executable is. `require` of a module of Node by a name that is written out is an import.
- Files are found as Bun finds them (`node_modules`, `exports`, `imports`, `paths`), when the program is compiled, and run in Bun's order (`compiler/resolve.ts`, `files.ts`). JavaScript, CommonJS, a module as a value, and a file that runs when it is asked for take the types away. `import()` and `require()` of a name that is computed have what the text of the file gives away; if it gives nothing away, a file that has not been compiled is read and interpreted when it is asked for (`plain/loader-late.ts`). What a JavaScript file wants of Bun and the library lacks is a trap (`plain/names.txt`). Code that is not strict, `experimentalDecorators` and `useDefineForClassFields: false` mean what they mean in Bun, started where the `tsconfig.json` of the main file is.
- `eval` and `Function` of a text that is computed take the types away and bring an interpreter (`plain/interpreter.ts`). It has the core of the library and what texts in the program name; to ask for more is a trap. `node:vm` stands on it; a context has twins of the library's objects (`plain/vm-realms.ts`). So does what cannot be compiled even without types: the smallest part around it that stands for itself is interpreted (`compiler/handed-over.ts`; `DOUGH_UNTYPED=2 DOUGH_HAND_OVER=n` does that at every n-th character).
- The library converts what has no type to what a parameter wants, as JavaScript's own functions do. Node's functions throw: their parameters have names that begin with `$` (`lib/usual/asked.ts`).
- `Intl` and `toLocaleString` know the languages that `tools/usual-intl.ts` lists. It makes `lib/usual/intl-*.txt` of what Bun answers, as `tools/usual-collation.ts` makes `collation.txt`. They trap on other languages that Bun has, on other calendars, and on `era` and `dayPeriod`. An executable has the languages that its text names. Collation knows the ranges of characters that its tool lists, and traps on others.
- `$asMade(x, use)` makes an instance of `use` for each type that `x` may have been made as, and one for all functions without types. `$asMade(x, use, "Record toJSON", otherwise)` does so only for these kinds, and for what has these members.
- What the library keeps beside an object is in a `$Ties`, which lets go of it with the object.
- A class of the library that has `$hasMore` can be extended, and its instances cannot be listed or shown. An error takes properties that its class does not have. So do object types and instances to which a cast or an `any` assigns such a key: they get a hidden record. To list their keys traps if the order cannot be told.
- A cast to a tuple that is taken apart at once is no cast. Else the tuple type is kept as an array. A record that is cast to an object type stays a record. An array that comes out of `any` may have been made for more than its type says: what is read from it is tested.
- Functions of JavaScript itself convert arguments of the type `any`, or that a cast hides, as they do there. A result whose type is computed and comes out as `never` is `any`, and so is a type that cannot be found.
- Last resorts, for a program that the type checker has accepted and that fits no other way: a case of `any` that does not compile traps, a hint or a written type at the place of the error is dropped, and the object types at fault are taken for `any` in all the program.
- Refused: to compare functions or iterators of a type for which others stand in. To give more arguments to a function than its type has traps if it is one that takes more.
- Unlike JavaScript: `stack` has one line, an uncaught error is printed without the source.

So does an ordinary guest of the host (not of Bun, nor with `DOUGH_USUAL=0`). A program becomes one if it cannot become an executable.

- What the library lacks is asked of JavaScript, which also has `console`, timers, regular expressions, `Date`, `Symbol`, `bigint` and weak references.
- An object type that a value of JavaScript is cast to, or a type that cannot cross, is `any` wherever it is written (`Left.blurred`). Its values are objects of JavaScript. A class that such a value is cast to has no type arguments.
- What is refused all the same is left to JavaScript: the function, the method, the initializer or the statement, else the class, else the module (`compiler/left.ts`). Its text goes in the stub of the module. So does a class whose prototype is used. `DOUGH_TELL=1` says what and why, `DOUGH_LEAVE=0` refuses. A broken contract, or a hand in the library, is always refused.
- If nothing else helps, or the compiler itself goes wrong, the modules run as TypeScript.
- They also do so while they are compiled, which nobody waits for (but with `DOUGH_WAIT=1`). What has been compiled is rehearsed by a shadow. Where it traps, or refuses a value, the types have not told the truth: that is written down, and it is compiled again (`compiler/lessons.ts`, not with `DOUGH_LEARN=0`). From then on the compiler doubts more, if the TypeScript has been seen to read what is not there. So it is if it prints something else than as TypeScript, and what takes longer is given up. If the program computes, an executable is tried that counts on finding an element wherever it has found one so far, and kept if it is much faster. If there is no executable, those are tried that believe ever fewer types (`DOUGH_UNTYPED`), until one is right and faster than all else, or right and slower. What has been weighed by a short run is weighed again once the program has computed. In the end all is given up if the tiers make the TypeScript faster.
- A rehearsal has the arguments and the variables of one run, its input if that is a file, and four seconds. Another run can trap all the same. That is written down, and no later run traps there. If the program has done nothing so far but to look at files, to read its input from a file, a pipe or a socket, and to print (16 MB each at most), the process begins again as TypeScript: the input is given once more, and what has been printed is expected again and not printed twice. If it has done more, or does not do the same again, it ends with `trap:` and the code 134, which it cannot catch. What is thrown and never caught is shown in the same way, as native code is not in the traces of errors.
- What a rehearsal writes is kept in memory (`bun/sys/pretence.ts`), also by an executable that mentions such a function and not `chdir` (`lib/usual/pretending.ts`).
- Bun moves a constant that is used once to where it is used, so a function may have no name. The host tells the compiler which (`DOUGH_NAMES`, `compiler/called.ts`). Without that, to ask for a doubtful name traps.
- To cross takes time. What is mostly busy with JavaScript is left to it as well (`compiler/weigh.ts`, not with `DOUGH_WEIGH=0`).
- The text of a function of a guest is not kept. To ask for it throws.

## Not in the language

But for the above: aliased conditions (`const ok = x !== null; if (ok) x.y`), local classes, computed keys in object literals, index signatures,
`delete`, `==` except against `null`, the rest of an object, `yield*`, top-level `await`, `namespace`, decorators, `eval`, getters on
object literals, changing built-in prototypes, `var`, static blocks, `accessor`, async generators, `for await`, `await using`, `declare` outside of `lib/` and of guests (but for a `Ghost`), `return x` in a
constructor, a quoted name for a method, an accessor or a static field, keys that begin with `#`, `@@`, `get `, `set ` or `static `, and those by which the library knows its own classes (`$items`, `$next`, see `isOfLibrary`). `compiler/subset.ts` has the list. `instanceof`, `in`, `for...in`, `typeof` and `Array.isArray` are refused where the native value cannot tell.

## The library

`import.meta.main` is known when the program is compiled.

`lib/` is the part of JavaScript's library that Dough programs see, written in Dough on the primitives of `lib/primitives.ts`
(`$name`, usable only in `lib/`; each is a macro `P_name` in `nucleus/runtime.c`). A method must
mean what it means in JavaScript, or trap. `String.prototype.charCodeAt` traps out of bounds, `toLowerCase` and `toUpperCase` know
only ASCII. `lib/globals.ts` lists the names that programs see. `"" + x` needs a primitive or a class with `toString`. `console.log` takes primitives and short lists of them.
`Narrow` and `Wide`, the units of a string, cannot be where strings are.
`loadAddition` is for the first isolate. What brings nothing but code and texts can be loaded by any (`loadForAll`), and then has a number, by which each isolate that has all that it names can put it to use (`takeUpAddition`).
But for the first, that takes an isolate whose function says `"use additions"`.
`makePattern(server)` before `preserve` has the modules of that isolate run ahead of time, so that it can begin with a copy of what they make. They must not ask for anything outside, or hold a resource or a secret.
`wordOfAll` and `swapWordOfAll` get at words that all isolates see.

The texts that an addition brings stay in its file. `addedText` copies a part, and a `Sealed` reads units, copies and atoms from one.
`withUtf8`, `withLatin1`, `withUnits` and `withKeptUnits` (which may take units for wide that are not) hand a copy of the units of a string to a closure. The copy is left out at a call where nothing that the view can get to
is written through or asked for its address (`compiler/lends.ts`). `DOUGH_COPIES=1` lists the calls that do copy.
`makeLatin1(length, fill)` lends the units of a new string, which are zero. `latin1InBlocks` takes them from vectors, in order, and so need not clear them first.
`guard(table, tag)` has a `Weak<T>` keep its elements after all. `lonely()` returns `tag` after a collection in which nothing else has led to one of them, the first apart, and 0 if there is nothing to tell.

`heapLeft()` is how many bytes the last collection has left, `heapInUse()` has those made since too, `heapInBuffers()` is what the last full one has left of what is not an instance, and what is young of that. `priceMemory(n)` says that it is worth `n` microseconds to do without a MB, 1000 at first, `expectToLast()` that what has just been made is not worth another look, `expectTables(true)` that long lists made from now on are there to be addressed, so that they get small pages, and those of numbers do not count. After `economize(n, bytes = 0)` the young get no more than `n` times the room of what survives, or `bytes`. `collectFirstAfter(bytes)` says how much room they have in the first rounds. While `reserveSparsely(true)` holds, what is long takes memory as it is written to. `nanoseconds()` only goes forward.
  Who is going to wait for up to `ms` asks `untilIdle(ms)`, and if that is not -1 and nothing has happened after so many, calls `tidyUp()`.
`inOneGo(bytes, run)` means `run()`, and tells the collector to wait until that has returned or has allocated so many bytes. `endOneGo(bytes, beginOneGo(bytes))` is the same in two calls, and leaves a few MB more. `inAHurry(isSure, run)` has it take memory in large pages early, or from the start. `expectJobs()` tells it that little is going to be left of what the next threads make.
`wipeNativeStack()` means nothing, and makes it forget what functions that have just returned have referred to. Nor does `bringInPages(name)`: see `lib/written.ts`.
`survey()` collects, and lists what is left: the size of each object, what it leads to, and the value it is, if it is one.
`tuneCollector(announces, quiet)` has collections told on stderr, and sets after how many quiet ms what is empty is given back.
`abandoned(bytes)` means nothing, and tells it that about so much has just become garbage.
`offsetWithin(whole, part)` is where one view starts in another, or -1. `hasLatin1(bytes, at, s)` is whether the bytes from `at` on are the code units of `s`, and `latin1Word(s, at)` is eight of them in a `u64`.

`dieOf(signal, target)` takes the handler of the signal away before it sends it, and so does not return.
A system call is a line of `lib/calls.ts`: `declare function send(fd: Descriptor, bytes: Uint8Array, flags: Bits<0x8040, 0x4000>): Call<44>`. The types say what goes in
the registers: a view is its address and its length, `Struct<A, n>` the address of at least `n` elements, and so on. There is no type for an address. A result is never more than the length
of the first `Uint8Array`, and it is negative for an error. Programs get the calls as `sys` from `"dough"`, but for those that begin with `$`. `Descriptor` is a resource. After `toNumber()` it stays with its isolate, and `Descriptor.lend(number, fd => ...)` and `Descriptor.close(number)` get at it, until `Descriptor.fromNumber(number)`.
A `Filling` is new bytes that are written from the first to the last, by `add`, `addText` or `read`. They are not cleared before, and only what has been written can be seen. It fits in a message.
`readUtf8(fd, at, size)` reads into a string.
`staleBytes(n)` is `new Uint8Array(n)` that is not cleared: it shows what the heap had there. It is for what is then written whole, and for `Buffer.allocUnsafe`.
`staleU16(n)`, `staleU32(n)` and `staleU64(n)` are the same for `lastingOf(n, 0)`.
`setToSend(to, from)` is `to.set(from)` for bytes that another isolate is going to read next: they are written past the cache.
`shortened(bytes, n)` takes them and returns the first `n`, which are not copied and go on taking up all the room.
`Datagrams` has the memory, and the tables of addresses in it, for `recvmmsg` and `sendmmsg`. A `Parcel` has the same for bytes that bring a descriptor along.

`import text from "./file" with { type: "text" }` makes a string literal of a file. In place of an empty `outlines.txt` comes what spares a parser the first look at the scripts beside it (`compiler/outline.ts`),
of `stored.txt` their compiled code if `engine/aot.ts` builds the program (`engine/stored.ts`), of `stamp.txt` what tells that program whether it still compiles them like the one that it builds,
and of `kit.txt` the files that it names.
What JavaScript has no name for is imported from `"dough"`. Its meaning as JavaScript is in `dough.ts`, the native one in `lib/`, and
`lib/dough.ts` lists it.
