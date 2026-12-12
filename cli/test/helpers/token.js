/**
 * The local token of a serve.js started on a throwaway CH_HOME (server/local-auth.js).
 * Read it after the server answers: serve.js creates it before it listens.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenPath } from '../../../server/local-auth.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function readToken(chHome) {
  const file = tokenPath({ dataRoot: path.resolve(chHome), root: REPO_ROOT });
  // A test must never fall back to the real token under ~/.config.
  assert.equal(path.dirname(file), path.resolve(chHome), `CH_HOME ${chHome} must be outside the repo`);
  return fs.readFileSync(file, 'utf8').trim();
}

export const tokenHeaders = (chHome) => ({ 'X-Dashboard-Token': readToken(chHome) });
