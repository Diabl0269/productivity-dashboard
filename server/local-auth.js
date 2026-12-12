/**
 * server/local-auth.js: who may talk to the local dashboard server.
 *
 * Every request must name this server in Host (which stops DNS rebinding) and, if it carries an Origin, come
 * from this server's own pages. Every request that can change something (not GET, HEAD or OPTIONS) must also
 * carry the local token. The token is created once, readable only by this user, and never stored in a folder
 * the server serves; the dashboard page gets it injected into its HTML, which another origin cannot read.
 * CLI and test callers read the file and send it as X-Dashboard-Token.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TOKEN_HEADER = 'x-dashboard-token';

export function tokenPath({ dataRoot, root }) {
  const outside = path.relative(root, dataRoot).startsWith('..');
  return outside ? path.join(dataRoot, '.local-token') : path.join(os.homedir(), '.config', 'productivity-dashboard', 'local-token');
}

export function loadToken(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (token.length < 32) throw new Error(`local token file ${file} is empty or too short; delete it and restart`);
  return token;
}

/** null when the request may proceed, else the reason it is refused. */
export function refusal(req, token) {
  const port = req.socket.localPort;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.host)) return 'unknown host';
  const { origin } = req.headers;
  if (origin !== undefined && !hosts.some((h) => origin === `http://${h}`)) return 'cross-origin request refused';
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;
  const sent = Buffer.from(String(req.headers[TOKEN_HEADER] || ''));
  const want = Buffer.from(token);
  if (sent.length === want.length && crypto.timingSafeEqual(sent, want)) return null;
  return 'missing or wrong local token; reload the dashboard tab';
}

/** Put a script first in <head> that adds the token to this page's own non-GET fetches. */
export function withToken(html, token) {
  const script = `<script>(function (t) {
  var send = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var req = input instanceof Request ? input : null;
    var method = String((init && init.method) || (req && req.method) || 'GET').toUpperCase();
    var url = new URL(req ? req.url : input, document.baseURI);
    if (method === 'GET' || method === 'HEAD' || url.origin !== location.origin) return send(input, init);
    var headers = new Headers((init && init.headers) || (req && req.headers) || {});
    headers.set('X-Dashboard-Token', t);
    return send(input, Object.assign({}, init, { headers: headers }));
  };
})(${JSON.stringify(token)});</script>`;
  return html.replace(/<head>/i, (head) => `${head}\n  ${script}`);
}

/** /api/save writes the tracker and the memory notes the dashboard edits, nothing else. */
export function savablePath(relPath) {
  if (relPath === 'tasks.json' || relPath === 'CLAUDE.md') return true;
  if (typeof relPath !== 'string' || !relPath.startsWith('memory/') || !relPath.endsWith('.md') || relPath.includes('\\')) return false;
  return relPath.split('/').every((seg) => seg !== '' && !seg.startsWith('.'));
}
