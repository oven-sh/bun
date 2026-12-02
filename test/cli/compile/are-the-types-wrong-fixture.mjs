import { checkPackage, createPackageFromTarballData } from "@arethetypeswrong/core";
import { readFileSync } from "node:fs";

const packed = createPackageFromTarballData(new Uint8Array(readFileSync(process.argv[2])));
const { types, problems } = await checkPackage(packed);
const { name, type } = JSON.parse(packed.readFile(`/node_modules/${packed.packageName}/package.json`));
console.log(JSON.stringify({ name, type, types, problems }));
