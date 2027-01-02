class Address extends URL {}
try {
  new Address("no address " + process.argv.length);
} catch (error) {
  console.log(error.stack);
}
