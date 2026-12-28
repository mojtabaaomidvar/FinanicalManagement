import { describe, expect, it } from 'vitest';
import { referralLink, referralFromSearch } from './referral';

describe('independent family registration links', () => {
  const code = 'KY-123456ABCDEF';
  it('shares only the issued referral', () => {
    const url = referralLink(code);
    expect(url).toBe('https://khaanehyar.ir/?ref=' + code);
    expect(referralFromSearch(new URL(url).search)).toBe(code);
    expect(referralFromSearch('?ref=' + code.toLowerCase())).toBe(code);
  });
  it.each(['', '?ref=123456', '?ref=KY-bad', `?ref=${code}&ref=${code}`, `?invite=member&ref=${code}`])('ignores %s', query => {
    expect(referralFromSearch(query)).toBe('');
  });
});
