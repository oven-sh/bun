<h1 align="center">
  <img src="drawing.svg" width="96" alt=""><br>
  tidemark
</h1>

<p align="center">
  <em>Tide tables for the command line and the browser.</em>
</p>

[![build][ci-img]][ci] [![version](https://img.example.com/v/tidemark.svg?style=flat-square&color=0b6e99)](https://example.com/tidemark "Latest release")
[![licence: public domain](https://img.example.com/badge/licence-PD-green.svg)](#licence)

> [!IMPORTANT]
> Predictions are **not for navigation**. Wind and air pressure move the water by more than you'd think.

<!-- toc -->

* [Install](#install)
* [Usage](#usage)
	* [Command line](#command-line)
	* [As a library](#as-a-library)
		- [`predict(port, [options])`](#predictport-options)
		- [Events](#events)
* [Configuration :gear:](#configuration-gear)
* [FAQ](#faq)

<!-- tocstop -->

## Install

```console
$ npm install --global tidemark
added 1 package in 2s
$ tidemark --version
4.2.0
```

<details><summary><b>Other package managers</b></summary>
<p>

```sh
yarn global add tidemark   # or
pnpm add -g tidemark@^4
```

</p>
</details>

Requires a runtime from 2022 or later<sup>[1](#fn-runtime)</sup>. On older systems use the [3.x line][Legacy Docs], which is no longer maintained but still answers the one question that most people have, namely when they must leave the beach, and does so without any dependency at all.

Usage
=====

Command line
and its options
---------------

    tidemark <port> [--from <date>] [--days <n>]
    tidemark ports [--near <lat,lon>]

    	-h, --help	show this text

| Option | Alias | Default | Description |
|--------|:-----:|--------:|-------------|
| `--from` | `-f` | today | First day, as `YYYY-MM-DD` |
| `--days` | `-d` | `1` | How many days<br>(at most **31**) |
| `--format` | | `table` | `table` \| `json` \| `csv` |
| `--unit` | `-u` | `m`
| `--quiet` | `-q` | `false` | No header | ignored cell |
| ~~`--tz`~~ | | | *Removed in* [v4](changes.md#400---2024-11-02) |

The exit code tells what happened:
code | meaning
-|-
0 | fine
1 | unknown port, e.g. `a\|b`
`>1` | a bug :bug:

0. Pick a port.
1. Ask for its tides:

   ```bash
   tidemark nordhavn --days 3 \
     --format json | jq '.[] | select(.phase == "high")'
   ```

   > [!TIP]
   > Names are matched without accents, so `ile-basse` finds *Île Basse*.

1. Read the answer.
   * `HW` is high water,
     * `HWS` at springs,
       * twice a month,
         1. after new moon
         2. and after full moon;
   * `LW` is low water.

   That's all.
10) This list has another delimiter
11) and starts at ten.

### As a library

```js title="example.mjs" showLineNumbers
import { predict } from 'tidemark'

const tides = await predict('nordhavn', { days: 2 })
for (const { at, height } of tides) console.log(`${at.toISOString()} ${height.toFixed(2)} m`)
```

```diff
- const tidemark = require('tidemark')
+ import * as tidemark from 'tidemark'
@@ -10,3 +10,3 @@
  tidemark.predict('nordhavn')
```

#### `predict(port, [options])`

Returns: `Promise<Tide[]>` &mdash; rejects with a [`TideError`](#tideerror) if the port is unknown.

##### port

Type: `string | { lat: number, lon: number }`

##### options

Type: `object`

###### options.days

Type: `number`\
Default: `1`

<a name="tideerror"></a>
#### new TideError(message, [code]) ⇒ <code>Error</code> ####

- **message** (`string`): what went wrong
- **code** (`number`, _optional_):
  one of

  | code | name |
  | ---: | ---- |
  | 404  | no such port |

- - nested at once
  - and again
-     indented code as the first block
- # A heading in an item
- ***
- 1. - 2. deep markers

#### Events

```ts
interface Events {
  tide: (tide: Readonly<Tide>) => void;
  error?<E extends Error>(error: E): void;
}
```

```jsx
<TideTable port="nordhavn" onPick={(t) => setTide(t)}>{rows.length} rows</TideTable>
```

## Configuration :gear:

Settings are looked up in `.tidemarkrc`, `tidemark.config.{js,json,yaml,toml}` and the `"tidemark"` key of `package.json`.

```jsonc
{ "unit": "ft", /* or "m" */ "ports": ["nordhavn",], }
```
```yaml
unit: ft
ports: [nordhavn] # at least one
```
```toml
[tidemark]
unit = "ft"
```
~~~ ini startline=3 `ticks` are fine here
[tidemark]
unit=ft
~~~~~

  ```html
  <script type="module" src="https://cdn.example.com/tidemark.js"></script>
   <tide-table port="nordhavn"></tide-table>
  ```

```sql
CREATE FUNCTION next_high(p text) RETURNS timestamptz AS $$
  SELECT min(at) FROM tides WHERE port = $1 AND tags @> ARRAY['high']::text[];
$$ LANGUAGE sql STABLE;
```

```graphql
{ port(id: "nh") { name tides(first: 2) { at } } }
```

```python
print(*(f"{h:.2f}" for h in heights if h > 0), sep="\t")
```

```mermaid
graph LR
  A[Constants] -->|sum| B(Curve) --> C{Extreme?}
```

```
no language
```

```
```

:::warning Mind the datum
Heights are above *chart datum*, not above mean sea level.
:::

### How it works {#theory}

The height is a sum of cosines, $h(t) = Z_0 + \sum_i A_i \cos(\omega_i t - \varphi_i)$, which costs $5 to explain and $10 to forget:

$$
\omega_{M_2} = \frac{2\pi}{12.42\,\mathrm{h}}
$$

```math
x_{1,2} = -\frac{p}{2} \pm \sqrt{D}
```

> A quote with code,
>
>     indented
>
> ```text
> fenced, and never closed
>
> 1. so this is code

>no space after the marker
>> - a list in a nested quote
continued lazily
>
> | a | b |
> |---|---|
> | 1 | 2 |

> [!NOTE]
> One.

> [!WARNING]
> Two.

> [!CAUTION]
> Three.

## The HTTP service

`tidemark serve` starts a small server. It answers `GET` requests only, keeps
nothing on disk and is meant to run behind a proxy; see [the recipes](#recipes)
for a sample configuration. Every answer carries an `ETag`, so **let your client
cache it**: a table for a given day never changes.

```http
GET /v1/ports/nh/tides?days=1 HTTP/1.1
Host: tides.example.com
Accept: application/json
```

| Variable            | Meaning                                  | Since |
| ------------------- | ---------------------------------------- | ----- |
| `TIDEMARK_PORT`     | Port to listen on                        | 2.0   |
| `TIDEMARK_ORIGINS`  | Allowed origins, separated by `,` or `;` | 3.1   |
| `NO_COLOR`          | Plain output ([why?](#faq))              | 4.0   |
| `DEBUG=tidemark:*`  | Logs every request ✅                    | —     |

### Recipes

**Behind a proxy:**

```nginx
location ~ ^/tides/(.*)$ {
    proxy_pass http://127.0.0.1:8080/v1/$1$is_args$args;
    expires 1h;
}
```

**From other languages:**

```php
<?php
$tides = json_decode(file_get_contents("$base/ports/{$id}/tides"), true);
foreach ($tides as ['at' => $at]) { echo $at, PHP_EOL; }
```

```ruby
tides.select { |t| t[:height] > 2.5 }.each_with_index do |t, i|
  puts "#{i + 1}. %.2f m" % t[:height] unless t.nil?
end
```

```csharp
public async Task<Tide[]> GetAsync(string id) =>
    await _http.GetFromJsonAsync<Tide[]>($"ports/{id}/tides") ?? [];
```

```kotlin
data class Tide(val at: Instant, val height: Double = 0.0)
fun List<Tide>.highest() = maxByOrNull { it.height }?.at
```

```swift
guard let tide = tides.first(where: { $0.phase == .high }) else { return nil }
```

```cpp
template <typename It> auto peak(It a, It b) -> decltype(*a) { return *std::max_element(a, b); }
```

```lua
for _, t in ipairs(tides) do if t.height ~= nil then print(("%.1f"):format(t.height)) end end -- metres
```

```r
plot(tides$at, tides$height, type = "l"); abline(h <- mean(tides$height), 0)
```

```powershell
Invoke-RestMethod "$env:BASE/ports" | Where-Object { $_.id -like 'n*' } | Format-Table
```

```bat
@echo off
for %%p in (nh ib) do tidemark %%p >> "%TEMP%\tides.txt"
```

```xml
<tide at="2025-03-03T06:12Z" phase="high">1.94</tide>
```

```scss
.tide { &--high { color: $sea; } }
```

### Troubleshooting

<dl>
  <dt>The table is empty.</dt>
  <dd>Check the spelling of the port.</dd>
</dl>

1.  **The heights look too large.** You are probably reading feet as metres.
    Pass `--unit m`, or set it once and for all:

        tidemark config set unit m

2.  **The server doesn't start.** Another program may hold the port.

    *   On Linux and macOS, `lsof -i :8080` names it.
    *   On Windows, try <kbd>Win</kbd>+<kbd>R</kbd>, then `resmon`.

3.  **Nothing helps.** [Open an issue](https://example.com/tidemark/issues/new?template=bug.md&labels=bug,triage)
    and attach the output of `tidemark doctor`.

### Migrating from 3.x

* Callbacks are gone; every function returns a promise.
* `options.tz` was removed &rarr; use `TZ=Europe/Oslo tidemark …` instead.
* Heights are numbers now, not strings (`"1.20"` → `1.2`).
* The browser build moved from `dist/tidemark.min.js` to `dist/index.mjs`:
  ```html
  <!-- before --><script src="dist/tidemark.min.js"></script>
  ```
* See the [change log](./changes.md) for the rest.

## Writing style

*Emphasis* and _emphasis_, **strong** and __strong__, ***both***, ___both___, **strong *and em***, *em **and strong***, ***strong** then em*, ***em* then strong**, **bold**face, in*tra*word, snake_case_word, __init__.py, _(quoted)_, **"quoted"**, *a `*` b*, 2*3*4, 2 * 3, a ** b, *unclosed, **unclosed too*, _a*b_c*, ~one~ and ~~two~~ tildes, ==marked==, H~2~O, x^2^, ++inserted++, 这是**粗体**文字。, *«très»* bien, **שלום** עולם.

Code spans: `` `ticks` ``, ` padded `, `  two  `, ``` a``b ```, `line
break`, `<b>&amp;</b>`, `\n`, and an ` unmatched one.

Escapes: \! \" \# \$ \% \& \' \( \) \* \+ \, \- \. \/ \: \; \< \= \> \? \@ \[ \\ \] \^ \_ \` \{ \| \} \~ but not \a or \é. Entities: &amp; &lt; &quot; &#35; &#x22; &ngE; &Aring; &nonsense; &copy &#0; &#xFFFFFF;, R&D, a < b > c.
Two spaces end this line  
and "quotes", 'single ones', (c) (r) (tm) +- ... -- --- ?!?!?! are for the typographer.

Links: [inline](https://example.com), [titled](/a "double"), [titled](/b 'single'), [titled](/c (round)), [spaced](  /d  ), [angle](<>), [query](?a=1&b=2#c), [percent](/caf%C3%A9), [raw](/café/港), [escaped](/a\)b), [entity](/a&amp;b "x &quot;y&quot;"), [with `code`](#code), [with *em*](#em), [with [brackets]](#b), [with \] one](#c), [![img](drawing.svg)](#d), [full][ci], [collapsed][], [SHORTCUT], [Legacy
docs], [undefined], [also][undefined], [not a link] (/x), [outer [inner](/in) text](/out), <https://example.com/a?b=c&d>, <mailto:help@example.com>, <ftp://files.example.com/tides.txt>, <irc:example>, <not a link>, www.example.com/path_(x), https://example.com/end., (https://example.com/in-parens), help+tides@example.com, http://localhost:3000/, #123, GH-45, example/tidemark#67, @example-bot, c42e69e.

Images: ![plain](drawing.svg), ![*styled* alt](drawing.svg "title"), ![][ci-img], ![ref], <img src="drawing.svg" alt="sized" width="20" />.

Inline HTML: <span class="a" data-x='1' hidden>span</span>, <br/>, <a href="x"
title="two lines">a</a>, <!-- comment -->, <?php echo 1 ?>, <!DOCTYPE x>, <![CDATA[ <raw> ]]>, </closing>, <kbd>⌘</kbd>+<kbd>K</kbd>, <ins>new</ins>, <x-y:z>.

#5 is not a heading, nor is
####### this, and
2. does not start a list here, but
1. does.

\# escaped
##
## Closed ## not quite
### [Linked](#faq) *heading* with `code` and <small>html</small> 🌊
   ### Indented by three
Setext with trailing spaces
===   

* * *
_ _ _
 -  -  -
****************

<table>
  <tr>
    <th>HTML</th>
    <td>

**Markdown** again, after a blank line.

</td>
  </tr>
</table>

<div markdown="1">
*not emphasis in most flavours*
</div>

<pre lang="text">
kept   as

it is
</pre>

<style>
  .tide { color: teal }

</style>

<script>
  window.tides = 1 < 2;
</script> trailing text

<?xml version="1.0"?>

<!ELEMENT tide EMPTY>

<![CDATA[

not parsed
]]>

<custom-element attr="1">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="drawing.svg#dark">
  <img alt="Chart" src="drawing.svg">
</picture>

## FAQ

### Why is it off by an hour?

Times are in UTC[^utc] unless `TZ` is set[^utc]. See also the note on datums[^Datum] and this one^[An inline note.].

### Why is it off by an hour?

Because headings may repeat.

## Roadmap

- [x] Harmonic prediction
- [X] JSON output
  - [ ] streaming
  - [x] ~~pretty printing~~
- [ ] Currents ([#88](https://example.com/tidemark/issues/88))
- [ ]
- [link](#roadmap), not a task

1. [ ] ordered task

<!-- end of list -->

1. a new list

+ tight
+ list

+ turns loose


+ after two blank lines

*	a tab after the marker
*   three spaces

Term
: Its definition

Another term
~ With a tilde

*[UTC]: Coordinated Universal Time

## Contributors

<!-- prettier-ignore-start -->
<!-- markdownlint-disable MD033 -->
| [<img src="https://example.com/a.png" width="40"><br><sub>gull</sub>](https://example.com/~gull) | [<img src="https://example.com/b.png" width="40"><br><sub>tern</sub>](https://example.com/~tern) |
| :---: | :---: |
<!-- markdownlint-restore -->
<!-- prettier-ignore-end -->

## Licence

Public domain. <a id="fn-runtime">1</a>: anything with `Intl` will do. [↑ Back to top](#readme)

[ci]: https://ci.example.com/tidemark
[ci-img]: https://ci.example.com/tidemark/badge.svg?branch=main "Build status"
[legacy docs]: <https://example.com/tidemark/v3 docs>
[collapsed]: /collapsed 'Single'
[shortcut]:
    /shortcut
    "A title
    on two lines"
   [ref]: drawing.svg
[ci]: https://example.com/ignored-duplicate
[a\]b]: /escaped
[ÄÖ]: /folded
[//]: # (A comment that looks like a definition)

[^utc]: Coordinated Universal Time.
[^datum]:
    The level that heights are measured from.

    ```text
    LAT < MLWS < MSL
    ```

    - a list in a note
