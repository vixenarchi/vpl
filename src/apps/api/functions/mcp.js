/* /mcp — the suite as Model Context Protocol tools, over HTTP.
 *
 *   POST https://api.terg.hr/mcp
 *   Authorization: Bearer vplmcp_<token>
 *   { "jsonrpc": "2.0", "id": 1, "method": "tools/list" }
 *
 * The token is the person's own (created in the apps' settings, shown once,
 * revokable there). The database keeps its sha256 and one security-definer
 * call does the work as that person, so a token can read what its owner can
 * read and nothing else. No service key is in this file.
 */
import { json } from './_reply.js';

const SUPABASE = 'https://xwfeuygejwtciffywnvh.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh3ZmV1eWdland0Y2lmZnl3bnZoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwMzI3NjUsImV4cCI6MjExMzYwODc2NX0.N270SgNDeWdIpRfGZdtiR6FCgAzlEUCaM5NO-5n5E1o';

const TOOLS = [
  {
    name: 'whoami',
    description: 'Which account this token belongs to.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'notes_list',
    description: 'The 30 most recent notes of this account (id, title, updated_at).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'notes_search',
    description: 'Search this account\'s notes by words in the title or the body.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  },
  {
    name: 'notes_read',
    description: 'Read one note by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'notes_write',
    description: 'Write a new note (title, body) into this account.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, body: { type: 'string' } },
      required: ['title'],
    },
  },
];

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function callTool(hash, tool, arg) {
  const r = await fetch(`${SUPABASE}/rest/v1/rpc/vpl_mcp_call`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON,
      Authorization: 'Bearer ' + SUPABASE_ANON,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_hash: hash, p_tool: tool, p_arg: arg || {} }),
  });
  if (!r.ok) return { error: 'the database answered ' + r.status };
  return r.json();
}

export async function onRequestPost({ request }) {
  const auth = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!auth.startsWith('vplmcp_')) {
    return json({ error: 'a vplmcp_ token is required (create one in settings → connected apps)' }, 401, request);
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'send json' }, 400, request); }

  const id = body.id ?? null;
  const method = String(body.method || '');
  const params = body.params || {};
  const reply = (result) => json({ jsonrpc: '2.0', id, result }, 200, request);
  const fail = (code, message) => json({ jsonrpc: '2.0', id, error: { code, message } }, 200, request);

  if (method === 'initialize') {
    return reply({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'vpl', version: '1.0.0' },
    });
  }
  if (method === 'notifications/initialized' || method === 'ping') {
    return id === null ? new Response(null, { status: 202 }) : reply({});
  }
  /* the token is checked before the tool list too: a list is small, but a
   * door that answers a revoked token is not a door */
  if (method === 'tools/list' || method === 'tools/call') {
    const hash = await sha256hex(auth);
    const who = await callTool(hash, 'whoami', {});
    if (!who || who.error) {
      return json({ error: 'bad or revoked token' }, 401, request);
    }
    if (method === 'tools/list') return reply({ tools: TOOLS });
  }

  if (method === 'tools/call') {
    const name = String(params.name || '');
    if (!TOOLS.some((t) => t.name === name)) return fail(-32601, 'unknown tool: ' + name);
    const hash = await sha256hex(auth);
    const out = await callTool(hash, name, params.arguments || {});
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    if (out && out.error) {
      return reply({ content: [{ type: 'text', text }], isError: true });
    }
    return reply({ content: [{ type: 'text', text }] });
  }
  return fail(-32601, 'unknown method: ' + method);
}

export async function onRequestOptions({ request }) {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    },
  });
}
