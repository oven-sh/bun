import { compileString } from "sass";
import { digest, printDigest } from "./inputs.js";

const source = `
@use "sass:color";
@use "sass:math";
%box { box-sizing: border-box; }
@mixin variant($color, $n) {
  color: color.adjust($color, $lightness: math.div($n, 40) * 1%);
  &:hover, &:focus > .icon { border: #{$n % 5}px solid color.mix($color, white, 40%); }
  @media (min-width: #{$n}px) { width: math.percentage(math.div($n, 1200)); }
}
@each $name, $color in (primary: #0d6efd, success: #198754, danger: #dc3545, dark: #212529) {
  .#{$name} { @extend %box; }
  @for $n from 1 through 1200 { .#{$name}-#{$n} { @include variant($color, $n); } }
}`;
for (const style of ["expanded", "compressed"]) digest(compileString(source, { style }).css);
printDigest();
