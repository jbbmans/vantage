import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The base schema, schema.sql beside this file, which every start replays before the migrations.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCHEMA = readFileSync(resolve(HERE, 'schema.sql'), 'utf8');
