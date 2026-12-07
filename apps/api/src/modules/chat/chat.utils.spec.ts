import { describe, expect, it } from 'vitest';

import { dmKey, extractTicketIds, RateLimiter } from './chat.utils';

const id = '3f2b1c9e-1111-4222-8333-444455556666';
describe('chat utils', () => {
  it('builds one stable DM key regardless of order', () => expect(dmKey('b', 'a')).toBe(dmKey('a', 'b')));
  it('finds internal ticket links only', () => {
    expect(extractTicketIds(`see https://x.local/projects?ticket=${id} and https://evil/other?ticket=${id}`)).toEqual([id]);
    expect(extractTicketIds('no links here')).toEqual([]);
  });
  it('rate limits by sliding window', () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < 3; i++) limiter.check('k', 3, 1000, 100 + i);
    expect(() => limiter.check('k', 3, 1000, 500)).toThrow('Too many');
    expect(() => limiter.check('k', 3, 1000, 2000)).not.toThrow();
  });
});
