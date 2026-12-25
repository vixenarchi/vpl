/* Where a walk may leave a screenshot.
 *
 * These paths used to be /home/vergovic/vixen/src/.shots — one laptop's home
 * directory, in a test that the gate now runs on a runner that has never heard
 * of it. The screenshot is a by-product of the walk (somebody looks at the
 * phone layout later); it must never be the reason the walk fails.
 *
 * VPL_SHOTS wins when set, otherwise the system's own temp directory, and the
 * directory is made here so no caller has to remember.
 */
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SHOTS = process.env.VPL_SHOTS || path.join(os.tmpdir(), 'vpl-shots');
mkdirSync(SHOTS, { recursive: true });

export const shot = (name) => path.join(SHOTS, name);
