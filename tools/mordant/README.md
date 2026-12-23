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
bun run rust:mordant:test     # mordant's own tests. BLESS=1 rewrites the .stderr files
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

There are 79, in families. Each family is a lint group, so `#![allow(mordant_naming)]` silences every naming lint. `cargo mordant --list` describes each in a line, and [`ui/`](ui) has examples.

| Family         | Group                 | Lints |
| -------------- | --------------------- | ----- |
| State          | `mordant_state`       | `options_as_enum` `bool_cluster` `runtime_typestate` `always_unwrapped_option` `derived_field` `field_valid_only_when` `bool_beside_option` `option_bool_as_enum` `bool_tags_result` `parallel_vecs` `parallel_params` `stringly_state` `number_as_enum` `tuple_wants_struct` `some_still_unchecked` `null_means_absent` `padded_option` |
| Checks         | `mordant_checks`      | `unchecked_construction` `defaulted_failure` `unchecked_input_len` `guard_blind_to_action` `stale_across_reentry` `error_collapsed_to_bool` `narrowed_two_ways` `cast_bypasses_from` `sentinel_integer` `bound_checked_only_in_debug` `tested_then_unwrapped` `tested_then_indexed` `tested_then_asserted` `found_then_looked_up` |
| Errors         | `mordant_errors`      | `stringly_error` `stringified_error` `message_matched` `discarded_error` `unread_error_variant` `error_never_returned` `failure_as_success` `pending_error_dropped` `pending_error_panics` `error_wrapper_escapes` `promise_abandoned` |
| Enums          | `mordant_enums`       | `wildcard_over_own_enum` `param_wider_than_callers` `return_wider_than_body` `enum_collapsed_to_bool` `bool_named_like_variant` `unhandled_variant` |
| Duplication    | `mordant_duplication` | `same_match_twice` `reimplemented_helper` `duplicate_body` `generic_body_not_generic` `const_param_copies_code` `forgotten_field` `one_sided_call` `repeated_condition` |
| Naming         | `mordant_naming`      | `bare_bool_args` `arg_named_like_other_param` `interchangeable_aliases` `index_of_other_kind` `unit_mismatch` `bool_picks_one_of_two` |
| Keys and locks | `mordant_keys_locks`  | `key_not_identity` `insert_then_unwrap` `lock_order` `lock_taken_twice` |
| Comments       | `mordant_comments`    | `stale_safety_comment` `stale_panic_message` |
| Unsafe         | `mordant_unsafe`      | `safe_fn_returns_shared_mut` `unsafe_send_covers_more_than_pointers` `freed_while_borrowed` `leaked_on_exit` |
| Size           | `mordant_size`        | `compressible_embed` `wide_table` |
| Unused         | `mordant_unused`      | `unused_pub` `never_read` `never_set` `variant_never_arrives` |
| Custom         | `mordant_custom`      | `forbidden_reach` |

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

## Develop

CI runs these four, and the last one is Mordant linting itself:

```sh
cargo fmt --all --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
target/debug/cargo-mordant mordant --workspace --all-targets
```

Each `ui/*.rs` fixture must print exactly the `.stderr` file beside it, so a change to what a lint reports means updating that file. [`world/examples/world.rs`](world/examples/world.rs) runs a workspace lint on the records of an earlier run in seconds. The `clippy_utils` commit in `Cargo.toml` has to match the nightly.

## Name

Stroud dyed wool scarlet, and a mordant is the compound that binds the dye to the fiber so it holds.
