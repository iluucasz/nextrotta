// The encryption the provider (Infosimples) asks for the certificate and its password: the AesBridge format (the library its documentation
// uses), AES-256-GCM with a key derived from the account's "chave de criptografia" by PBKDF2-HMAC-SHA256 (100 000 rounds, 16-byte salt).
// Binary layout: salt (16) + nonce (12) + ciphertext + tag (16), in base64 made URL-safe (+ -> -, / -> _, no "=").
// Written from the source of aes-bridge 2.1.0 (`encrypt` = `encryptGcm`, WebCrypto). scripts/test-senatran-rules.cjs repeats that
// WebCrypto code and checks both directions. NOT CONFIRMED yet by the provider itself: the first real query is the proof (a wrong
// format comes back as an error about the certificate). Relative imports only.
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'crypto';

const SALT = 16;
const NONCE = 12;
const TAG = 16;
const ROUNDS = 100_000;

const keyFor = (password: string, salt: Buffer) => pbkdf2Sync(Buffer.from(password, 'utf8'), salt, ROUNDS, 32, 'sha256');

/** Encrypts a value the way the provider decrypts it. */
export function infosimplesEncrypt(plaintext: string, accountKey: string): string {
  const salt = randomBytes(SALT);
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv('aes-256-gcm', keyFor(accountKey, salt), nonce);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([salt, nonce, body, cipher.getAuthTag()])
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The reverse, for the tests. */
export function infosimplesDecrypt(cryptogram: string, accountKey: string): string {
  const raw = Buffer.from(cryptogram.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const salt = raw.subarray(0, SALT);
  const nonce = raw.subarray(SALT, SALT + NONCE);
  const tag = raw.subarray(raw.length - TAG);
  const decipher = createDecipheriv('aes-256-gcm', keyFor(accountKey, salt), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(raw.subarray(SALT + NONCE, raw.length - TAG)), decipher.final()]).toString('utf8');
}
