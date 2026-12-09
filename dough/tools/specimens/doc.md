---
title: The members' handbook
updated: 2025-03-03
tags: [seeds, guide]
---

The Members' Handbook
=====================

A seed library works like any other library, except that what you bring back
has *grown* in the meantime. This handbook explains how to **borrow**, how to
__save__ and how to _return_ seed. It is ***short on purpose***.

[![Garden bed](image.svg "Our sign")](https://example.com/) ![Badge][badge]

## Contents

1. [Getting started](#getting-started)
2. [Sowing](#sowing)
   - [Depth and spacing](#depth-and-spacing)
   - [Watering](#watering)
3. [Saving seed](#saving-seed)
4. [The stock tool](#the-stock-tool)

Getting started
---------------

Come by on a Wednesday or a Saturday. You need no card and pay no fee; a note
in the [ledger][] is enough. The [opening hours][hours] change in winter, so
look them up at <https://example.com/hours> or write to <hello@example.com>.

> **Note**
> Take only what you can sow this year. Seed gets old:
>
> - parsnip keeps for one year,
> - beans for three,
> - squash for six.
>
> > Old seed is slow seed.
>
> So the saying goes.
Some lines in a quote are lazy.

Before your first visit:

- [x] Measure your bed
- [x] Look at where the sun is at noon
- [ ] Bring envelopes and a pencil

## Sowing

### Depth and spacing

As a rule, sow twice as deep as the seed is thick. The table lists the crops
that people ask about most.

| Crop        | Depth (cm) | Spacing (cm) |   Sow   | Remarks                  |
| :---------- | ---------: | -----------: | :-----: | ------------------------ |
| Runner bean |          5 |           15 | May–Jul | needs **poles**          |
| Beetroot    |          2 |           10 | Apr–Jul | soak for `1 h`           |
| Kale        |        1.5 |           45 | Apr–Jun | net against birds        |
| Garlic      |          6 |           12 |   Oct   | pointed end up \| always |
| Squash      |          3 |           90 | May–Jun | [see below](#watering)   |

Month | Task
--- | ---
March | prepare
April | sow

### Watering

* Water the drill, not the leaves.

* Water in the morning.

  Evening is second best. Slugs like wet nights, and so does mildew.

* Once a week and a lot is better than daily and a little:

  ```text
  sand   20 l/m²
  loam   15 l/m²
  clay   10 l/m²
  ```

+ A different marker starts another list.
+ It has two items.

#### Frost

Cover young plants when the forecast drops below 3&nbsp;&deg;C. Fleece, straw
& old curtains all work; ~~plastic sheets~~ do more harm than good.[^fleece]
A line may end with two spaces  
or with a backslash\
and goes on below.

***

## Saving seed

7. Choose the best plants, not the last ones.
8. Let the seed ripen on the plant.
9. Dry it for two weeks:
    1. spread it thin,
    2. turn it daily,
    3. keep it out of the sun.
10. Label the envelope.

1) Crop and variety
2) Year and place

Write the label as `crop-year`, for example `bean-2024`. If the name holds a
backtick, fence it with two: ``odd`name``. Characters such as \*, \_, \#, \[
and \\ stand for themselves after a backslash, and 2 * 3 or snake_case_name
need none. &copy; &#169; &#xA9; are all the same sign.

<details>
<summary>Why do some plants not come true?</summary>

Insects carry pollen *between* varieties. Keep squashes 500 m apart, or tie
the flowers shut and pollinate by hand.

</details>

<!-- The editors revise this part every autumn. -->

<div class="notice" align="center">
  <strong>Never</strong> bring seed from a protected variety.
</div>

Press <kbd>Ctrl</kbd> + <kbd>P</kbd> to print this page. H<sub>2</sub>O is
water,<br>and m<sup>2</sup> is what you never have enough of.

## The stock tool

Volunteers keep the list with a small program. Install it and add a packet:

```sh
stock init --shelf "north wall"
stock add bean-2024 --grams 40 && stock list | head -n 5
```

```js {highlight: [2]}
const ledger = new Ledger({ capacity: 100 });
ledger.add("runner bean", 12, 2.8, PERISHABLE); // <- returns the item
console.log(`${ledger.total()} in stock`);
```

~~~json
{ "name": "bean-2024", "grams": 40, "tags": ["climbing"] }
~~~

````markdown
```css
.card { color: green; }
```
````

An indented block is code too:

    total = count * price
    print(total)

##### Options #####

`--shelf <name>`
: where the packet is kept

`--grams <n>`
: what the packet weighs

###### Exit codes

0 means that all went well, 1 that the shelf is full. Anything else is a bug:
tell us at www.example.com/bugs or https://example.com/bugs?from=handbook.

- - -

## Questions

**Q: May I take seed for my school?**
A: Yes. Ask for the *large* tin (the one marked "**école**/学校" 🌱).

**Q: What if my crop fails?**
A: It happens... Tell us what went wrong -- that is worth as much as seed.[^2]

- An item with a quote:
  > Compost forgives.
- An item with a heading:
  ### Small print
- An [empty link]() and a [link with (parentheses)](https://example.com/a_(b)) and
  [one with spaces](<https://example.com/a b> 'single quotes').
-
- The item above is empty.

___

[ledger]: https://example.com/ledger
[hours]: <https://example.com/hours> "Opening hours"
[badge]: https://example.com/badge.svg
  'Status'
[unused]: #top (Never referred to)

[^fleece]: Wash it in autumn and it lasts for years.

[^2]: The editors collect such notes.

    They appear in the winter newsletter.
