import { describe, expect, it } from 'vitest';
import { hlsLinkSignature } from './hls-link.js';

describe('hlsLinkSignature', () => {
  it('matches the Nginx secure_link_md5 format (md5, base64url, no padding)', () => {
    // printf '%s' '1700000000v1u1 secret' | openssl md5 -binary | openssl base64 | tr '+/' '-_' | tr -d '='
    const sig = hlsLinkSignature('secret', 'v1', 'u1', 1_700_000_000);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(sig).toBe('rd-f41rNd1Of_p9Re5O9rQ');
  });
  it('changes with every input', () => {
    const base = hlsLinkSignature('s'.repeat(32), 'v', 'u', 1);
    expect(hlsLinkSignature('t'.repeat(32), 'v', 'u', 1)).not.toBe(base);
    expect(hlsLinkSignature('s'.repeat(32), 'w', 'u', 1)).not.toBe(base);
    expect(hlsLinkSignature('s'.repeat(32), 'v', 'x', 1)).not.toBe(base);
    expect(hlsLinkSignature('s'.repeat(32), 'v', 'u', 2)).not.toBe(base);
  });
});
