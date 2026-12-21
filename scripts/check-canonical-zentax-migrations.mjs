/**
 * Mandatory local gate before releasing migrations.
 * GitHub CI must not run this: runners do not mount OneDrive.
 *
 * Fails (exit 1) if the canonical folder is missing, if a repository SQL file
 * is absent there, or if SQL differs after newline/trailing-whitespace normalize.
 * Extra canonical files are allowed. Does not apply SQL and does not copy.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalMigrationReleaseGate,
  resolveCanonicalZentaxMigrationsDir,
} from './canonical-zentax-migrations.lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(root, 'supabase', 'migrations');
const canonicalDir = resolveCanonicalZentaxMigrationsDir();
const comparison = assertCanonicalMigrationReleaseGate(repoDir, canonicalDir);
console.log(`OK: ${comparison.repoFiles.length} repository migrations match ${canonicalDir}`);
