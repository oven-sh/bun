const load = async () => {
  try {
    // @ts-expect-error: it is not there
    return await import("no-such-package");
  } catch (error) {
    return (error as { code: string }).code;
  }
};
console.log(await load());
