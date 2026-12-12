// A backslash before a character that is printed as an escape sequence escapes that character.
for (const pattern of [/\é/, /\\é/]) console.log(pattern.test("é"), pattern.test("\\é"));
/* Output:
true true
false true
*/
