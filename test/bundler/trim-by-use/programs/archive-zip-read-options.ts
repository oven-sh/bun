// By 7-Zip, with names in Shift JIS
const bytes = Buffer.from(
  "UEsDBDMAAQBjAAAAIQAAAAAAFwAAAAMAAAACAAsAk/oBmQcAAgBBRQEAAHlM2wvDnvkH6C3Npz1JcISkjN5IPutBUEsDBBQAAQAAAAAAIQDl1F0/DwAAAAMAAAACAAAAlVyOO4+D498Pd/x/hs86LVFQSwECPwMzAAEAYwAAACEAAAAAABcAAAADAAAAAgALAAAAAAAAACCApIEAAAAAk/oBmQcAAgBBRQEAAFBLAQI/AxQAAQAAAAAAIQDl1F0/DwAAAAMAAAACAAAAAAAAAAAAIICkgUIAAACVXFBLBQYAAAAAAgACAGsAAABxAAAAAAA=",
  "base64",
);
for (const encoding of ["shift_jis", "cp850", "windows-1252", "utf-8"] as const) {
  try {
    const files = await new Bun.Archive(bytes, { password: "password", encoding, maxSize: 6 }).files();
    for (const [name, file] of files) console.log(encoding, name, await file.text());
  } catch (error: any) {
    console.log(encoding, error.code);
  }
}
