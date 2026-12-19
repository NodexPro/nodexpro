import { join } from 'node:path';
import { rm, writeFile } from 'node:fs/promises';
import { classifySecretNames } from '../../core/backup-contract.mjs';
import { SECRET_NAMES } from '../../core/constants.mjs';
import { protectNxFile } from '../../nxb1.mjs';

export async function writeSecretsEnvelope(workDir, key, env) {
  const present = [];
  const missing = [];
  const lines = ['# NodexPro restore secrets envelope. Production project only. Do not commit. Do not print.'];
  for (const name of SECRET_NAMES) {
    const value = String(env[name] ?? '').trim();
    if (value) {
      present.push(name);
      lines.push(`${name}=${value}`);
    } else {
      missing.push(name);
    }
  }
  const plain = join(workDir, 'runtime-secrets.env');
  const out = join(workDir, 'runtime-secrets.env.aes');
  await writeFile(plain, `${lines.join('\n')}\n`, 'utf8');
  await protectNxFile(plain, out, key);
  await rm(plain, { force: true });
  return {
    present,
    missing,
    encrypted_file: 'runtime-secrets.env.aes',
    classes: classifySecretNames(present, missing),
  };
}
