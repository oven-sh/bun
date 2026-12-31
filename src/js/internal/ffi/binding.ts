// A module of its own: the compiler then counts the whole binding as used, however a program reaches the constructor.
export default $cpp("NodeFFI.cpp", "Bun::createNodeFFIBinding");
