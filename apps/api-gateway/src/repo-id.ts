import { createHash } from 'node:crypto';
import { repoId, type RepoId } from '@zuno/shared';

export interface ParsedRepoUrl {
  readonly githubOwner: string;
  readonly githubName: string;
  readonly repoId: RepoId;
}

/**
 * Parse a GitHub repo URL into its owner / name pair and derive a stable
 * RepoId. M2 derives the id deterministically from the owner+name pair so
 * the same repo across different sessions resolves to the same workspace
 * key. M2 #28 (GitHub App) will replace this with a real installation-based
 * resolver; this function will then resolve to the canonical RepoId stored
 * in the `repos` table after the App handshake.
 *
 * Accepted shapes:
 *   https://github.com/owner/name
 *   https://github.com/owner/name.git
 *   git@github.com:owner/name.git
 *   github.com/owner/name
 */
export function parseRepoUrl(url: string): ParsedRepoUrl | null {
  const trimmed = url.trim();
  // git@github.com:owner/name(.git)?
  const sshMatch = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/.exec(trimmed);
  if (sshMatch !== null) {
    return makeParsed(sshMatch[1], sshMatch[2]);
  }
  // (https?://)?(www\.)?github.com/owner/name(.git)?(/...)?
  const httpMatch =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/.*)?$/.exec(trimmed);
  if (httpMatch !== null) {
    return makeParsed(httpMatch[1], httpMatch[2]);
  }
  return null;
}

function makeParsed(owner: string | undefined, name: string | undefined): ParsedRepoUrl | null {
  if (owner === undefined || owner.length === 0) return null;
  if (name === undefined || name.length === 0) return null;
  return {
    githubOwner: owner,
    githubName: name,
    repoId: deriveRepoId(owner, name),
  };
}

/**
 * UUID-v5-style derivation from `owner/name`. Stable across processes; same
 * input → same UUID. Uses a fixed Zuno namespace so we can salt the
 * collision domain if we ever need to without colliding with other v5 UUID
 * spaces.
 */
function deriveRepoId(owner: string, name: string): RepoId {
  const ZUNO_REPO_NAMESPACE = '00000000-0000-7000-8000-7a756e6f7265';
  const canonical = `${owner.toLowerCase()}/${name.toLowerCase()}`;
  const hash = createHash('sha1');
  hash.update(Buffer.from(ZUNO_REPO_NAMESPACE.replace(/-/g, ''), 'hex'));
  hash.update(canonical, 'utf8');
  const digest = hash.digest();
  // Force version=5 + RFC 4122 variant bits.
  digest.writeUInt8((digest.readUInt8(6) & 0x0f) | 0x50, 6);
  digest.writeUInt8((digest.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = digest.subarray(0, 16).toString('hex');
  return repoId(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`,
  );
}
