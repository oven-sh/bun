"use dough";
const { natives } = require("internal/crypto-keys");

export const { KeyObject, generateKey, generateKeySync, generateKeyPair, generateKeyPairSync, createSecretKey, createPublicKey, createPrivateKey, getCurves } = natives;

$$noteScript("crypto", { createPublicKey, createPrivateKey });
