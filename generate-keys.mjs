import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const directory = process.argv[2];
if (!directory) throw Error('Provide a new directory outside the repository');
mkdirSync(directory, { mode: 0o700 });
for (const role of ['bridge', 'render']) {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength:2048});
  writeFileSync(join(directory, role + '.pem'), privateKey.export({type:'pkcs8',format:'pem'}), {mode:0o600});
  writeFileSync(join(directory, role + '.modulus'), publicKey.export({format:'jwk'}).n, {mode:0o600});
}
writeFileSync(join(directory, 'mcp-token'), randomBytes(32).toString('hex'), {mode:0o600});
