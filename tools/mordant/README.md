### Mordant

Lints that find code where the type system is not enforcing the invariants the code depends on.

---

Mordant is a lint pack for Rust. It finds rules your code depends on but its types do not enforce, such as two flags that must never both be true, and suggests the type that would. A lint that cannot prove its claim stays silent.

It lives in the Bun repository and knows nothing about Bun: what a lint has to be told about a project is in that project's `mordant.toml`.

## Install

Mordant links the compiler, so it is built and run with the nightly in [`rust-toolchain`](rust-toolchain), which has to be able to compile your code:

```sh
rustup toolchain install nightly-2026-11-14 --component rustc-dev,llvm-tools-preview
cargo +nightly-2026-11-14 install --locked --git https://github.com/oven-sh/bun mordant
cargo +nightly-2026-11-14 mordant --workspace
```

## Run on Bun

```sh
bun run rust:mordant          # build mordant, then lint the workspace
bun run rust:mordant --fix    # apply the fixes Mordant is sure of
bun run rust:mordant:test     # mordant's own tests. BLESS=1 rewrites the expected messages
```

## Configure

Settings go in a `[mordant]` table in `mordant.toml` at the workspace root:

```toml
[mordant]
disabled = ["unit_mismatch", "group:duplication"]
parallel-params-enabled = true

[[mordant.forbidden-reach]]
from = "sched::pick"
never = ["std::vec::Vec::push"]
```

`disabled` takes a lint name or a whole family. A few lints are off until their `*-enabled` key is set. The keys are documented in [`src/lib.rs`](src/lib.rs) and [`world/src/lints/mod.rs`](world/src/lints/mod.rs), those of `pending-errors` in [`world/src/pending/rules.rs`](world/src/pending/rules.rs).

## Baseline

A baseline records how many findings each lint has in each file, so a run says nothing about a file until it has more than that:

```toml
[mordant]
baseline = "mordant-baseline.toml"
```

```sh
MORDANT_BASELINE_WRITE=1 cargo mordant --workspace
```

In one file, branches that change neighbouring lines conflict. If the name is that of a directory (`mkdir mordant-baseline`, `baseline = "mordant-baseline"`), it gets a small file for each lint and file. Commit the `.keep` in it, so that git keeps the directory when the last finding is fixed.

The baseline holds a count, not which findings. So a file that goes over shows every finding of that lint, with the count the baseline allows: the new one is among them.

Regenerate and commit it after fixing a finding. When any crate goes over the baseline, `cargo mordant` prints one closing error and exits with status 101, so a CI job fails on the run itself. It also lists those crates in `target/mordant/over-baseline.txt`, rewritten on every run that gets that far, including one where cargo compiles nothing again, and deleted when no crate is over:

```sh
cargo mordant --workspace --keep-going
```

A count that is too high lets a fixed finding come back. `--deny-stale-baseline` fails the run on such a count and shows the line to change, and `--lower-baseline` changes it. Both take what the run does not build for gone, so give them every `--target` and feature that the baseline covers:

```sh
cargo mordant --workspace --keep-going --deny-stale-baseline
```

## Lints

There are 87, in families. Each family is a lint group, so `#![allow(mordant_naming)]` silences every naming lint. `cargo mordant --list` describes each in a line, and [`ui/`](ui) has examples.

| Family         | Group                 | Lints |
| -------------- | --------------------- | ----- |
| State          | `mordant_state`       | `options_as_enum` `bool_cluster` `runtime_typestate` `always_unwrapped_option` `derived_field` `field_valid_only_when` `bool_beside_option` `option_bool_as_enum` `bool_tags_result` `parallel_vecs` `parallel_params` `stringly_state` `number_as_enum` `tuple_wants_struct` `some_still_unchecked` `null_means_absent` `padded_option` |
| Checks         | `mordant_checks`      | `unchecked_construction` `defaulted_failure` `unchecked_input_len` `guard_blind_to_action` `stale_across_reentry` `error_collapsed_to_bool` `narrowed_two_ways` `cast_bypasses_from` `sentinel_integer` `bound_checked_only_in_debug` `tested_then_unwrapped` `tested_then_indexed` `tested_then_asserted` `found_then_looked_up` |
| Errors         | `mordant_errors`      | `stringly_error` `stringified_error` `discarded_error` `unread_error_variant` `error_never_returned` `failure_as_success` `pending_error_dropped` `pending_error_panics` `error_wrapper_escapes` `promise_abandoned` `result_let_go` `failed_write_let_go` `error_taken_as_absent` `listing_ends_on_error` |
| Enums          | `mordant_enums`       | `wildcard_over_own_enum` `param_wider_than_callers` `return_wider_than_body` `enum_collapsed_to_bool` `bool_named_like_variant` `unhandled_variant` |
| Duplication    | `mordant_duplication` | `same_match_twice` `reimplemented_helper` `duplicate_body` `generic_body_not_generic` `const_param_copies_code` `forgotten_field` `one_sided_call` `repeated_condition` |
| Naming         | `mordant_naming`      | `bare_bool_args` `arg_named_like_other_param` `interchangeable_aliases` `index_of_other_kind` `unit_mismatch` `bool_picks_one_of_two` |
| Keys and locks | `mordant_keys_locks`  | `key_not_identity` `insert_then_unwrap` `lock_order` `lock_taken_twice` |
| Comments       | `mordant_comments`    | `stale_safety_comment` `stale_panic_message` |
| Unsafe         | `mordant_unsafe`      | `safe_fn_returns_shared_mut` `unsafe_send_covers_more_than_pointers` `freed_while_borrowed` `leaked_on_exit` `not_ended` `trusted_without_proof` |
| Size           | `mordant_size`        | `compressible_embed` `wide_table` |
| Unused         | `mordant_unused`      | `unused_pub` `never_read` `never_set` `variant_never_arrives` `made_then_dropped` `dropped_by_default` |
| Custom         | `mordant_custom`      | `forbidden_reach` `forbidden_effect` |

### Workspace lints

Most lints see one crate at a time. The ones that `cargo mordant --list-workspace-lints` names see every crate and every `--target` of the run at once: each compilation records its types and control flow, and the lints in [`world/`](world) read the records once cargo is done.

They take a `pub` item of a library to have users that they cannot see, unless its package has `publish = false` or `mordant.toml` has `closed-workspace = true`. Code under a `cfg`, feature or profile that the run does not build is not seen, and neither are tests. The `mordant_unused` ones read such code as text, and stay quiet about a name that it mentions. They do not follow a panic, and they take a `debug_assert!` at its word. `#[expect]` acts as `#[allow]` for these lints.

`forgotten_field` needs no configuration. It can be told which functions have to let go of everything of some types, and which fields it should not ask for:

```toml
[mordant]
fields-left-out-on-purpose = ["Table::shared"]

[[mordant.full-resets]]
by = ["Table::turn_over"] # writes each field
of = ["Table"]            # of these types
holding = ["Seat"]        # that owns one of these
```

`forbidden_effect` is told what has an effect, and which functions must never have it. `reenter` is what `reentry-points` names:

```toml
[mordant.effects.by]
allocate = ["Vec::push", "Box::new*"]

[[mordant.effects.never]]
in = ["on_signal", "wire::decode::**"]
effects = ["allocate", "reenter"]
stops-at = ["Log::put"] # writes into reserved space
```

`not_ended` is told which values have to be ended. Unlike the other lints, it also reports a value that goes to code it cannot read. It does not follow panics or raw pointers:

```toml
[mordant]
must-end-types = ["Receipt"]
must-end-keepers = ["Queue::put"]      # ends it later
must-end-empty-fns = ["Receipt::none"] # makes an empty placeholder
```

## Proofs

`cargo mordant prove` checks what attributes promise about a function, for every input. It reads MIR and asks [z3](https://github.com/Z3Prover/z3).

```rust
#![feature(register_tool)] // and stmt_expr_attributes, for loops and statements
#![register_tool(mordant)]

#[mordant::requires(client.connected)]
#[mordant::ensures(*client == Client { connected: false, ..old(*client) })]
fn disconnect(client: &mut Client) {
    client.connected = false;
}
```

Calling `disconnect` twice is now an error, and so is changing another field. Other builds ignore the attributes, so there is no new dependency and no generated code.

```sh
cargo mordant prove   # every workspace member that registers the tool
bun run rust:prove    # the same on Bun, for Linux, Windows and macOS
```

It needs the `rust-src` component, `panic = "abort"` in the profile, and the z3 that [`z3.txt`](z3.txt) pins, in `PATH` or `MORDANT_Z3`. `bun run rust:prove` installs the component and z3.

The prover is new, and nothing proves the prover. [`ui_proof/`](ui_proof) has programs that it accepts (`proved_*`) and rejects.

### Attributes

| Attribute          | On                 | Meaning |
| ------------------ | ------------------ | ------- |
| `requires(p)`      | function           | Each caller that isn't `trusted` must prove `p`, also one without attributes. |
| `ensures(p)`       | function           | `p` is true on return. `result` is the return value and `old(e)` is `e` at entry. A parameter passed by value has its value at entry. |
| `invariant(p)`     | struct, enum, loop | `p` is true of every value, or before every iteration. Code that builds the value or writes a field must prove it. |
| `decreases(e, ..)` | function, loop     | Proves termination. `e` is never negative and drops before the loop repeats or the function recurses. Several values are ordered lexicographically. |
| `by(..)`           | statement          | Hints for the solver: `assert!`, lemma calls and `let`, separated by `;`. Each `assert!` and each lemma's `requires` is proved. |
| `trusted("why")`   | function           | The body isn't checked, and the other attributes are assumed. Without `requires` or `ensures`, a proved function can't call it. |
| `leaf`             | function           | It writes only through its `&mut` parameters and keeps no pointer to them. It writes no cell and runs no callback. |

An attribute is false if it panics, overflows, indexes out of bounds, divides a negative `Int` or divides by one that isn't positive. Names in the attributes of a function resolve outside its body. An attribute can't shadow a variable. Other attribute macros go above them.

`trusted_without_proof` counts `trusted` functions in the baseline, except in proof modules, under `#[allow]` or under a `cfg` that the lint run doesn't enable.

### Specifications

What doesn't fit in an attribute goes in a `#[cfg(proof)] mod proof`. Add `cfg(proof)` to the `check-cfg` list of `unexpected_cfgs`.

```rust
#[mordant::requires(bytes.len() < 1 << 32)]
#[mordant::ensures(int(result) == proof::sum(bytes.view(), bytes.view().len()))]
fn sum(bytes: &[u8]) -> u64 {
    let mut sum = 0;
    #[mordant::invariant(int(sum) == proof::sum(bytes.view(), iterations()))]
    for &byte in bytes {
        #[mordant::by(proof::sum_is_small(bytes.view(), iterations()))]
        let byte = u64::from(byte);
        sum += byte;
    }
    sum
}

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    /// A specification function has no `ensures`.
    #[mordant::decreases(count)]
    pub fn sum(bytes: Seq<u8>, count: Int) -> Int {
        if count <= 0 || bytes.len() < count {
            int(0)
        } else {
            sum(bytes, count - 1) + int(bytes[count - 1])
        }
    }

    /// A lemma has an `ensures` and returns nothing.
    #[mordant::requires(0 <= count)]
    #[mordant::ensures(sum(bytes, count) <= 255 * count)]
    #[mordant::decreases(count)]
    pub fn sum_is_small(bytes: Seq<u8>, count: Int) {
        if count > 0 {
            sum_is_small(bytes, count - 1);
        }
    }
}
```

| From [`mordant_ghost`](ghost/src/lib.rs) | Meaning |
| ---------------------------------------- | ------- |
| `Int`, `int(n)`                          | An unbounded integer. |
| `Seq`, `slice.view()`                    | An unbounded sequence. |
| `forall(from, to, test)`, `exists`       | Range over `from..to`. |
| `implies!(a, b)`, `a.same(&b)`           | Implication and structural equality. |
| `iterations()`                           | The finished iterations of the innermost loop, which is a `for` with an `invariant` or `decreases`. |

A loop without attributes is unrolled if the function isn't proved otherwise. That needs a condition at the start of the loop that is constant in each iteration, at most 63 iterations, and at most 512 tests of such conditions in the function.

### State that a callback can change

Attributes read a `Cell` with `get()`. After a call, the prover forgets the cells that the callee may write, and all cells if the callee is trusted, foreign or called through a pointer. So a check made before a callback doesn't count after it.

`unsafe` code can make a reference that leads into a cell. So the prover also forgets what is behind each `&`, and behind each `&mut` parameter. It keeps the length of a slice. `unsafe` code can keep a raw pointer too, so the contents of each `Vec` and `Box` are forgotten, and each local that such a call borrowed mutably before. Mark a `trusted` function `leaf` if it can't call back. The prover works that out for proved functions.

A `trusted` specification function does the same for an object that lives in C. Its type has to be zero-sized, have an `UnsafeCell` field and be neither `Send` nor `Sync`.

```rust
#[cfg(proof)]
mod proof {
    #[mordant::trusted("the state is in C")]
    pub fn is_open(socket: &super::Socket) -> bool { true }
}

let Some(socket) = self.socket() else { return }; // ensures(is_open)
let group = to_number(group);                     // calls JavaScript, which may close it
socket.join(group);                               // error: requires(is_open) may not hold
```

Use it for state that only foreign, `trusted` or other unanalyzed calls change, not for state that a peer, another thread, the allocator or plain Rust code changes.

### Across crates

A crate that sets `publish = false` can have a `requires` on a `pub` function, and `pub` fields or variants on a type with an invariant. Proving such a crate checks the whole workspace, including members that don't register the tool. Its dependents have to be members that can't be published. Members can use each other's attributes, specification functions and lemmas.

### Proved

| What                                            | Is proved |
| ----------------------------------------------- | --------- |
| A function with attributes that isn't `trusted` | Called as its `requires` allows, it terminates, doesn't panic, doesn't overflow and satisfies its `ensures`. |
| A function without attributes                   | It meets the `requires` and invariants that it touches. It may panic. |
| A specification function                        | It terminates. Where it would panic, its result is unknown. One that isn't recursive is only checked where it is used. |
| A `requires`, or a `trusted` `ensures`          | One example satisfies it. |

A goal that z3 can't decide within its limits is an error, and so is a function that takes too many steps or more than 10 minutes, or a crate that takes more than 10 GiB. The result of float arithmetic is unknown. A goal without unknowns, such as a `forall` over the rows of a constant table, is evaluated without z3, and each run counts those.

Three checks are only searches within a small limit: for a function that never returns, for a `trusted` call that no result satisfies, and for an example that contradicts a definition or a `trusted` specification function.

A function without attributes may use an unsupported construct if its only obligations are the `requires` of its callees. The construct then gives an arbitrary value, and the prover forgets all cells and each local that is borrowed mutably or holds data behind a pointer. Such a function can't pass a proved function both a `&mut` and a reference that may overlap it.

### Assumed

Each run lists its main assumptions.

| What                                                        | Is assumed |
| ----------------------------------------------------------- | ---------- |
| rustc, z3 and this tool                                     | They are correct, including the [models](model/src/lib.rs) that replace parts of std. |
| `trusted` functions                                         | They satisfy their attributes, terminate, don't panic and meet the `requires` and invariants of what they use. A false one can make anything provable in its callers. |
| Cells                                                       | One thread writes them, and neither `unsafe` code nor an allocator does. |
| std, called from a function without attributes             | Its safe functions have no undefined behavior. |
| A function without attributes, with an unsupported construct | It has no undefined behavior, and each allocation has one owner. |
| A `pub` function with `requires`                            | Only the libraries and binaries of the workspace call it, and they ship with the features and `cfg` values of the run. |
| Build scripts, proc macros and crates outside the workspace | They behave as in a normal build. |
| The build                                                   | After linking, only statics with `link_section`, `used` or an exported name are patched. |
| Memory                                                      | The process aborts when memory or stack runs out. A `Vec` that would grow beyond `isize::MAX` bytes counts as that, also if the optimizer removes the allocation. |

`unsafe` code, assembly and C follow the aliasing rules, respect the attributes and preserve type invariants. They don't:

- give a function a `&mut` or a buffer that overlaps another of its references
- build a `Vec` or `Box` over memory that has another owner
- read a value that was leaked while its invariant was broken
- place a cell over other data, or cast a struct with cells to another one

### Not checked

A run covers what `cargo check --release` sees for one `--target`, with Mordant's nightly, `RUSTFLAGS` and the union of the features that the workspace enables. Pass `--target` and `-Zbuild-std` if the build that ships does, because both change what is compiled. `bun run rust:prove` uses the flags and the generated sources of Bun's release build.

| What                                                                     | The run says |
| ------------------------------------------------------------------------ | ------------ |
| A caller that isn't compiled                                             | A note if it names the function, once for each name |
| Code that isn't compiled and builds or writes a type with an invariant   | A note if it names the type |
| A call behind an `if cfg!(..)` or `debug_assert!` that is off            | Nothing |
| A file with attributes that isn't compiled                               | An error, but nothing with `-p` or `--exclude`, outside the members' directories, or if it isn't named `*.rs` |
| Other targets and builds, such as hardened ones                          | Nothing |
| Code that reads `cfg!(overflow_checks)` or `env!`                        | Nothing. It sees the values of this run |
| An attribute that was removed or weakened                                | Nothing |

Each crate that registers the tool is compiled with and without the attributes, and a function that differs is an error. That guards against mistakes, not against code written to deceive the check.

Results are cached under `target/mordant/proof`. Don't restore them from a cache that a branch can write. `MORDANT_SMT_DIR` keeps the text sent to z3.

### Not supported yet

Each of these is an error that names the construct. The common ones:

- Attributes on generic functions (other than a bare `trusted`), `async` functions and code that only some targets compile.
- In a function with attributes: `unsafe`, raw pointers, `RefCell`, `dyn`, function pointers, foreign calls, `format!`, returning a `&mut`, and a `&` that comes from a `trusted` function or a `Cell`.
- `requires` on a function that C or a trait can call, or that is used as a value.
- A `requires`, a type invariant or a `trusted` `ensures` that depends on the private fields of a type from a crate without attributes, such as the length of a `BTreeSet`.
- A closure that has to prove something.
- In a function with attributes: a closure that goes to code that isn't analyzed, or may panic in `any`, `all` or `position`.
- Invariants on generic types, inside recursive types and on types that contain a cell, a `&mut`, a pointer or a `dyn`.
- Reflection on a type with an invariant, and an `unsafe impl` for a type that holds one, unless the impl has a `trusted` method.
- Attributes that call the crate's ordinary code, other than derived impls.
- Parts of std that reach `unsafe` and have no model. The common methods of slices, arrays, `Vec`, `Box`, `Cell` and integers have one.
- In any crate that a run checks, a language feature that [`cfg.rs`](src/proof/cfg.rs) doesn't list.
- In a crate that registers the tool or depends on one that does, the name `proof` for another module or type.

## Develop

CI runs these four, and the last one is Mordant linting itself:

```sh
cargo fmt --all --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
target/debug/cargo-mordant mordant --workspace --all-targets
```

Each `ui/*.rs` fixture must give what the `.stderr` file beside it records, and each case in `ui_proof` what its `//~` comments record. `BLESS=1` rewrites both. The second kind needs z3 and the `rust-src` component. [`world/examples/world.rs`](world/examples/world.rs) runs a workspace lint on the records of an earlier run in seconds. The `clippy_utils` commit in `Cargo.toml` has to match the nightly.

## Name

Stroud dyed wool scarlet, and a mordant is the compound that binds the dye to the fiber so it holds.
