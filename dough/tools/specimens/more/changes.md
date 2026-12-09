# Changelog

All notable changes to **tidemark** are listed in this file. The project follows
[semantic versioning](https://example.com/semver); dates are `YYYY-MM-DD`.

<!-- next-header -->

## [Unreleased]

### Added

- `--format ics` writes a calendar ([#512](https://example.com/tidemark/pull/512))
- Experimental support for currents, behind `TIDEMARK_CURRENTS=1`

### Fixed

- Nothing yet.

## [4.2.0](https://example.com/tidemark/compare/v4.1.3...v4.2.0) (2025-03-03)


### Features

* **cli:** add `--near <lat,lon>` to the `ports` command ([#498](https://example.com/tidemark/issues/498)) ([c42e69e](https://example.com/tidemark/commit/c42e69e9847c3c5af497d2a195dfded82a21fa3c))
* **core:** cache the nodal factors per year ([f7f0dfa](https://example.com/tidemark/commit/f7f0dfa5d950707bd71a233095e2e114e1d071dc)), closes [#471](https://example.com/tidemark/issues/471) [#480](https://example.com/tidemark/issues/480)
* **i18n:** add nb-NO, pt-BR and 日本語 ([d1a2ef0](https://example.com/tidemark/commit/d1a2ef0da862ce04b47071cb5d0badcfcc45a913))
* accept `Temporal`-like objects ([2e58750](https://example.com/tidemark/commit/2e587504d156d1b31c23f8e700cf580a9a732f41))


### Bug Fixes

* **deps:** update dependency @example/datum to ^2.4.1 ([#503](https://example.com/tidemark/issues/503)) ([a84290e](https://example.com/tidemark/commit/a84290e78e868879044272a596d6b5ed5b5150f1))
* **types:** `Options['days']` may be `undefined` ([5bf40d5](https://example.com/tidemark/commit/5bf40d57a6a274df5f70f872fd757f29543fafa9))
* don't crash on \<empty\> port names ([074a218](https://example.com/tidemark/commit/074a218d44b0ff418f4bcb9330af6cdc0e9b93d9))


### Performance Improvements

* sum the constituents in a `Float64Array` (~30% faster) ([75b78b1](https://example.com/tidemark/commit/75b78b14c7b526e722f84c7a73b65625e56bca6c))


### Reverts

* Revert "feat: guess the port from the time zone" ([51e8f9d](https://example.com/tidemark/commit/51e8f9d1e190d93996a8b2377f702702b5d1f38f))

### [4.1.3](https://example.com/tidemark/compare/v4.1.2...v4.1.3) (2025-01-20)

**Note:** Version bump only for package tidemark





## 4.1.2

### Patch Changes

- ad2563e: Fix rounding of negative heights: `-0.004` printed as `-0.00`.
- 685dde5: Thanks @gull! - Keep the order of `--port` arguments.

  Before, the ports were sorted by name:

  ```sh
  tidemark b a   # printed a, then b
  ```

- Updated dependencies [f5a3039]
- Updated dependencies [c8be42b]
  - @example/datum@2.3.0
  - @example/harmonics@1.9.2

## 4.1.0 / 2024-12-09

  * 🚀 New `serve` command (#455, #460)
  * 🐛 Leap seconds no longer shift the table by a row
  * 📝 Docs: explain *chart datum*
  * 🔒 Security: limit the size of `--constants` files, see ADVISORY-2024-0007
  * deps: harmonics@~1.9.0
    - Faster `sin`/`cos` tables
    - deps: fastmath@0.4.1
  * perf: remove an unnecessary `try`/`catch`

## [4.0.0] - 2024-11-02

### ⚠ BREAKING CHANGES

* **api:** callbacks are gone.

  ```diff
  - predict('nh', (err, tides) => {})
  + const tides = await predict('nh')
  ```

* **cli:** `--tz` was removed. Set the `TZ` variable instead.
* Heights are numbers, no longer strings.
* The minimum runtime is now 18.x (was: 12.x).

| Old name        | New name      | Notes                 |
| :-------------- | :------------ | :-------------------- |
| `getTides()`    | `predict()`   | returns a `Promise`   |
| `listPorts()`   | `ports()`     | async iterator        |
| `HIGH` \| `LOW` | `Phase.*`     | an enum               |
| `util.pad()`    | &mdash;       | use `padStart`        |

### Deprecated

- `tidemark/legacy` will be removed in 5.0.[^legacy]

### Removed

- The `bower.json` file
- ~~Support for the `.tide1` format~~ (restored in 4.0.1)

### Security

- Ports named `__proto__` or `constructor` are rejected.

<details>
<summary>Commits (12)</summary>

- [[`1fe55f6`](https://example.com/tidemark/commit/1fe55f6712)] - **build**: ship ES modules (gull) [#401](https://example.com/tidemark/pull/401)
- [[`8cb164b`](https://example.com/tidemark/commit/8cb164bbe2)] - **(SEMVER-MAJOR)** **api**: drop callbacks (tern) [#388](https://example.com/tidemark/pull/388)
- [[`aafa1ff`](https://example.com/tidemark/commit/aafa1ff97a)] - ***Revert*** "**test**: skip on CI" (gull)

</details>

## [4.0.0-rc.1] - 2024-10-12 [YANKED]

Published with an empty `dist/` folder. Sorry!

## v3.8.0

_Released on 14 June 2024_

#### :sparkles: Enhancements

* `tidemark`
  * [#352](https://example.com/tidemark/pull/352) Add a compact table ([@tern](https://example.com/~tern))
  * [#349](https://example.com/tidemark/pull/349) Respect `NO_COLOR` ([@gull](https://example.com/~gull))
* `tidemark-web`, `tidemark-react`
  * [#347](https://example.com/tidemark/pull/347) Export the `<TideTable />` props ([@skua](https://example.com/~skua))

#### :bug: Bug Fix

* [#351](https://example.com/tidemark/pull/351) Fix `1 < n && n > 5` check. Closes [#350](https://example.com/tidemark/issues/350).

#### :house: Internal

* Other
  * [#344](https://example.com/tidemark/pull/344) chore(deps-dev): bump linter from 8.1.0 to 8.2.3

#### Committers: 3

- Gull ([@gull](https://example.com/~gull))
- Skua ([@skua](https://example.com/~skua))
- Tern ([@tern](https://example.com/~tern))

## What's Changed in 3.7.0

* feat(web): dark mode by @tern in https://example.com/tidemark/pull/330
* fix: off-by-one at midnight by @gull in https://example.com/tidemark/pull/333
* docs: typo by @first-timer in https://example.com/tidemark/pull/335

### New Contributors

* @first-timer made their first contribution in https://example.com/tidemark/pull/335

**Full Changelog**: https://example.com/tidemark/compare/v3.6.2...v3.7.0

### [3.6.2](https://example.com/tidemark/compare/v3.6.1...v3.6.2) (2023-11-30)


### Bug Fixes

* **cli:** print a newline after the last row ([#318](https://example.com/tidemark/issues/318)) ([f540a81](https://example.com/tidemark/commit/f540a8135d96b35a7b726c2bb31d09abff50af7f))
* **cli:** treat `-` as standard input ([#316](https://example.com/tidemark/issues/316)) ([785206f](https://example.com/tidemark/commit/785206ff119b45df8b191e7c4831f550a72758dc))
* **core:** wrong sign of the `K1` phase south of the equator ([2a2e868](https://example.com/tidemark/commit/2a2e8685ca4c52689dc348e31e24c845341b69fe)), closes [/example.com/tidemark/pull/300#issuecomment-1042](https://example.com/tidemark/pull/300#issuecomment-1042)
* **web:** `<tide-table>` ignored `lang="fr"` ([1d8c0c8](https://example.com/tidemark/commit/1d8c0c887d9b8e3e83dd2cd39fbcc30afa758a09))
* **web:** escape `&`, `<` and `"` in port names ([707416f](https://example.com/tidemark/commit/707416fdeacca808a2778a9c02d1e85b1e0c16af))

## 3.6.0 – 2023-09-04

### 🎉 Features
- **ports**: 214 new ports *(thanks to the survey team)*
- **ports**: alternative names, e.g. `Åkerholm|Akerholm|Aakerholm`
- **api**: `predict()` takes an `AbortSignal`
### 🧹 Chores
- Move to a monorepo
- CI: test on 16.x, 18.x _and_ 20.x
- Bump `harmonics` from 1.4.0 to 1.6.1 ([release notes](https://example.com/harmonics/releases/tag/v1.6.1), [diff](https://example.com/harmonics/compare/v1.4.0...v1.6.1))

## 3.5.0 &middot; 2023-04-17

This is mostly a maintenance release, but it changes how the configuration is merged: arrays from a project file now *replace* those from the user's file instead of being appended to them, which is what the documentation has always claimed and what nearly everybody who wrote to us expected.

```yaml
# ~/.tidemarkrc        # ./.tidemarkrc
ports: [nh, ib]        # ports: [ak]  =>  [ak]
```

* Added: `tidemark config get <key>` / `set <key> <value>`
* Added: shell completion for **bash**, **zsh** and **fish**
    * run `tidemark completion >> ~/.bashrc`
    * or see the [manual](manual.md#command-line)
* Changed: the cache moved to `$XDG_CACHE_HOME/tidemark`
* Fixed: `1e3` was accepted as a number of days
* Fixed: a typo in the French table (« Basse mer »)

## 3.4.x

| Version | Date       | Change                                         |
|---------|------------|------------------------------------------------|
| 3.4.3   | 2023-01-09 | Fix the 2023 nodal factors                     |
| 3.4.2   | 2022-12-12 | [#270]: crash without `HOME`                   |
| 3.4.1   | 2022-11-28 | Republish, _no changes_                        |
| 3.4.0   | 2022-11-27 | `--datum {lat,msl,mllw}`<br/>`--decimals <n>`  |

## 3.1.0 to 3.3.0

See the [release pages][releases]. In short:

 1. a `TIDEMARK_ORIGINS` variable,
 2. <abbr title="Comma-separated values">CSV</abbr> with a header row,
 3. fewer allocations:

    | before | after |
    |-------:|------:|
    | 412 ms | 96 ms |

---

<a name="3.0.0"></a>
# [3.0.0](https://example.com/tidemark/compare/v2.4.1...v3.0.0) "Spring tide" (2021-03-29)

> This release was sponsored by the harbour office. Thank you!
>
> Upgrading? Read the [guide][upgrade-3] first.

### Highlights

1. **New engine.** 37 constituents instead of 8.
2. **Smaller.** 14&nbsp;kB → 9&nbsp;kB (min+gz).
3. **Typed.** Declarations are included:
    ```ts
    import type { Tide } from 'tidemark'
    ```

BREAKING CHANGE: `new Tidemark()` throws; call it without `new`.

<a name="2.4.1"></a>
## <small>2.4.1 (2020-08-17)</small>

* fix(parse): tabs in constants files ([1723bd6](https://example.com/tidemark/commit/1723bd6))
* chore: release 2.4.1 [skip ci]
* Merge pull request #201 from gull/fix_tabs_in_files
* Merge branch 'master' into next

2.4.0 / 2020-05-01
==================

  * Add `--csv`
  * Add `ports --json`; fixes #180
  * Fix `RangeError` when `days` > 365
  * Use `Object.create(null)` for the port index
  * Drop support for 0.10 & 0.12

2.0.0 / 2018-02-11
==================

New:
- Feet and fathoms
- A man page (`man tidemark`)

Changed:
- Output goes to _stdout_, warnings to _stderr_
- Exit code 2 on bad usage

Fixed:
- GH-77, GH-81, GH-90
- Windows paths like `C:\tides\*.txt`

Version 1.2
-----------

+ [NEW] Southern hemisphere ports
+ [FIX] Daylight saving time, again
+ [FIX] Åkerholm was spelt "Akerholm"
+ [DOC] README: add a screenshot  
  ![screenshot](drawing.svg)

Version 1.1.1 (hotfix)
----------------------

    npm ERR! missing script: postinstall

...should not happen any more.

### 1.1.0

*   2016-07-03
*   Added the `moon` option

    Shows the phase next to the date, e.g. ● ◐ ○ ◑.

*   Removed the dependency on `left-fill`

### 1.0.0

**2016-01-09** &ndash; first stable release :tada:

* * *

## Older releases

0.9.2 - Dec 24, 2015
: Christmas fix for `NaN` heights

0.9.0 - Nov 2, 2015
: Beta

* 0.3.0 Rewrite
* 0.2.1 Fix install
* 0.2.0 Add CLI
* 0.1.0 Initial release

[^legacy]: It only re-exports the callback wrappers.

<!-- next-url -->
[Unreleased]: https://example.com/tidemark/compare/v4.2.0...HEAD
[4.0.0]: https://example.com/tidemark/compare/v3.8.0...v4.0.0
[4.0.0-rc.1]: https://example.com/tidemark/releases/tag/v4.0.0-rc.1
[upgrade-3]: ./manual.md#migrating-from-3x "Upgrade guide"
[f5a3039]: https://example.com/tidemark/commit/f5a3039
[#270]: https://example.com/tidemark/issues/270
[releases]: https://example.com/tidemark/releases?page=2&per_page=10
