export { teamList } from '../vendor/db.js';
/* vpl · vp — three tables and five calls. Nothing here knows about the screen.
 *
 * vp_codes  slips an owner makes (hashed at rest; the plaintext came back once)
 * vp_keys   what a slip becomes after redeeming (hashed at rest)
 * vp_charges one row per call made through the door — metadata only
 *
 * The client and the auth block are the suite's (vendor/db.js, staged from
 * packages/shell/db.js); what is vp's is the slips, the keys and the charges.
 */

import {
  client, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, onAuthChange, setAccount, storedId,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, onAuthChange, setAccount,
};

const C = 'id,owner_id,label,credits,valid_until,revoked,redeemed_by,redeemed_at,created_at';
/* no owner_id: the person paying is not the holder's business (VP-2) */
const K = 'id,code_id,holder_id,label,credits_left,valid_until,calls,revoked,created_at,last_used_at';
const H = 'id,key_id,app,model,in_tokens,out_tokens,ms,status,created_at';

/* ── slips ────────────────────────────────────────────────────────── */
export async function makeCodes({ count, credits, until, label }) {
  const db = await client();
  const { data, error } = await db.rpc('vp_make_codes', {
    p_count: count, p_credits: credits, p_until: until || null, p_label: label || '',
  });
  if (error) throw error;
  return data || [];
}

export async function listCodes() {
  const db = await client();
  const { data, error } = await db.from('vp_codes').select(C)
    .order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return data;
}

/* A revoke is a function, not an UPDATE: the client no longer has the right to
 * write a row of a code or a key, only to throw one switch. */
export async function revokeCode(id) {
  const db = await client();
  const { error } = await db.rpc('vp_revoke_code', { p_id: id });
  if (error) throw error;
}

/* ── keys ─────────────────────────────────────────────────────────── */
export async function redeem(code) {
  const db = await client();
  const { data, error } = await db.rpc('vp_redeem', { p_code: code });
  if (error) throw error;
  return (data || [])[0] || null;
}

export async function listKeys() {
  const db = await client();
  const { data, error } = await db.from('vp_keys').select(K)
    .order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return data;
}

export async function revokeKey(id) {
  const db = await client();
  const { error } = await db.rpc('vp_revoke_key', { p_id: id });
  if (error) throw error;
}

export async function charges() {
  const db = await client();
  const { data, error } = await db.from('vp_charges').select(H)
    .order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return data;
}
