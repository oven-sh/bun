import { s3 } from "bun";

async function doFileOps(file: Bun.S3File) {
  console.log(file.bucket);
  console.log(file.presign());
  console.log(file.presign({ expiresIn: 1, method: "PUT" }));
  console.log(file.type);

  await file.json();
  await file.arrayBuffer();
  await file.delete();
  await file.formData();

  for await (const chunk of file.readable) {
    console.log(chunk);
  }
}

doFileOps(s3.file("stream.bin"));

doFileOps(
  new Bun.S3Client({
    accessKeyId: "123",
  }).file("stream.bin"),
);

doFileOps(
  s3.file("stream.bin", {
    type: "application/octet-stream",
  }),
);

doFileOps(
  new Bun.S3Client({
    cacheControl: "public, max-age=3600",
  }).file("stream.bin", { cacheControl: "no-store" }),
);

s3.write("stream.bin", "data", { cacheControl: "public, max-age=31536000, immutable" });
s3.file("stream.bin").writer({ cacheControl: "no-cache" });
