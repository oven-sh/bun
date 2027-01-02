function Level(name) {
  this.name = name;
}
const add = name => (Level[name.toUpperCase()] = new Level(name));
const level = add("info" + process.argv.length);
for (const Class of [Level, File, Map]) console.log(level instanceof Class, Level.INFO2.name);
