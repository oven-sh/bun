// Recipes: quantities, sums and lists
{{
  const UNITS = { g: 1, kg: 1000, ml: 1, l: 1000 };
}}
{
  function fold(first, rest) {
    return rest.reduce((left, [op, right]) => ({ op, left, right }), first);
  }
}

Recipe
  = _ title:Title lines:(@Line _)* { return { title, lines }; }

Title "title"
  = "#" [ \t]* text:$[^\n\r]+ End { return text.trim(); }

Line
  = Ingredient / Step / Comment

Ingredient
  = "-" _ amount:Sum _ name:Name note:(_ "(" @$(!")" .)* ")")? { return { amount, name, note, at: location().start.line }; }

Step
  = n:Integer "." _ words:Word|1.., [ ]+| &End { return { n, words }; }

Comment
  = "//" (!End .)* { return null; }

Sum
  = first:Product rest:(_ @("+" / "-") _ @Product)* { return fold(first, rest); }

Product
  = first:Quantity rest:(_ @[*/] _ @Quantity)* { return fold(first, rest); }

Quantity
  = "(" _ @Sum _ ")"
  / n:Number _ unit:Unit { return n * UNITS[unit]; }
  / n:Number &{ return n >= 0; } { return n; }
  / "a"i "n"i? !Letter { return 1; }

Unit = $("kg"i / "g"i / "ml"i / "l"i) !Letter { return text().toLowerCase(); }
Number "number" = $(Integer ("." [0-9]+)? ([eE] [+-]? [0-9]+)?) { return parseFloat(text()); }
Integer = digits:[0-9]+ { return parseInt(digits.join(""), 10); }
Name = $(Word ([ ] Word)*)
Word = $Letter+ / '"' @$[^"]* '"'
Letter = [a-zÀ-ɏ'-]i
End = "\r\n" / "\n" / !.
_ "space" = [ \t\n\r]*
