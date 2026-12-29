import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import jpeg from "jpeg-js";
const width = 1024, height = 768, data = Buffer.alloc(width * height * 4); for (let i = 0; i < data.length; i++) data[i] = (i >> 4) + (i >> 13) + rand(20); start(); let n = 0; for (let i = 0; i < 7; i++) n += jpeg.decode(jpeg.encode({ data, width, height }, 80).data).data[1000 + i]; done(n);
