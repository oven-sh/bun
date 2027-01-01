exports.say = (name, get) => {
  try {
    const { chime, tag } = get();
    console.log(name, chime(), tag);
  } catch (error) {
    console.log(name, error.name);
  }
};
