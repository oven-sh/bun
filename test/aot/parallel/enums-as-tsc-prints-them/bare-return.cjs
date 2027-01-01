// A function that is called in place like an enum's, and returns without a value.
(function (options) {
  return;
})({});

var Color;
(function (Color) {
  Color[(Color["Red"] = 1)] = "Red";
  return;
})(Color || (Color = {}));
console.log(Color.Red, Color[1]);
