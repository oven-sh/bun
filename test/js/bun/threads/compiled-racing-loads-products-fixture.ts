// Products whose factors have rows in common, against the same sums made one by one.
const word = new Int32Array(new SharedArrayBuffer(64));

function matrix(height: number, width: number, seed: number) {
  const rows: number[][] = [];
  while (rows.length < height) {
    const row = [word[0] + 0.5 + rows.length];
    while (row.length < width) row.push(((row.length * 31 + (rows.length + seed) * 17) % 101) / 7 + 0.01);
    rows.push(row);
  }
  return rows;
}

class Product {
  left = matrix(1, 1, 0);
  right = matrix(1, 1, 0);
  result = matrix(1, 1, 0);
}

function multiplyRow(product: Product, i: number, terms: number, columns: number) {
  const { left, right, result } = product;
  for (let j = 0; j < columns; j++) {
    let sum = 0;
    for (let k = 0; k < terms; k++) sum += left[i][k] * right[k][j];
    result[i][j] = sum;
  }
}

const product = new Product();
let wrong = 0;
for (const terms of [1, 2, 7, 8, 9, 16, 17, 27]) {
  for (const columns of [1, 8, 9, 16, 19, 33]) {
    for (let sharing = 0; sharing < 5; sharing++) {
      const left = matrix(terms, Math.max(terms, columns), 1);
      const right = sharing ? matrix(terms, columns, 2) : left;
      for (let k = 0; k < terms; k++) {
        if (sharing === 1) right[k] = left[k];
        if (sharing === 2) right[k] = left[terms - 1 - k];
        if (sharing === 3 && k & 1) right[k] = left[0];
      }
      left[0][0] = right[0][0] = 1.5;
      product.left = left;
      product.right = right;
      product.result = matrix(terms, columns, 3);
      new Thread(() => {
        for (let i = 0; i < terms; i++) multiplyRow(product, i & 63, terms & 63, columns & 63);
      }).join();
      const sumUpTo = (i: number, j: number, k: number): number =>
        k < 0 ? 0 : sumUpTo(i, j, k - 1) + left[i][k] * right[k][j];
      for (let i = 0; i < terms; i++) {
        for (let j = 0; j < columns; j++) if (product.result[i][j] !== sumUpTo(i, j, terms - 1)) wrong++;
      }
      left[0] = right[0] = product.result[0] = matrix(1, 1, 0)[0];
    }
  }
}
console.log(`${wrong} wrong`);
export {};
