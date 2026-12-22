// `tempDirWithBunTypes` gives every program the types of Bun, and a metafile lists each file of them.

/** Whether a metafile's `path` is a file of the types of Bun, or of a package that they import. */
export const isBunTypesFile = (path: string) => /(^|\/)(bun-types|@types|undici-types)\/.*\.d\.ts$/.test(path);

/** The rows of a metafile without those of the types of Bun. */
export const withoutBunTypes = <Row>(rows: Record<string, Row>): Record<string, Row> =>
  Object.fromEntries(Object.entries(rows).filter(([path]) => !isBunTypesFile(path)));
