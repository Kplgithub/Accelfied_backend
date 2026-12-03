import { describe, expect, it } from 'vitest';
import { emailIdentityKey } from '../src/modules/reviews/review-duplicate.js';

describe('emailIdentityKey', () => {
  it('treats Gmail dots, plus tags and googlemail as one mailbox', () => {
    const key = emailIdentityKey('priyashah@gmail.com');
    expect(emailIdentityKey('p.riya.shah@gmail.com')).toBe(key);
    expect(emailIdentityKey('priyashah+work@gmail.com')).toBe(key);
    expect(emailIdentityKey('Priya.Shah@googlemail.com')).toBe(key);
  });
  it('keeps dots on other providers but drops plus tags', () => {
    expect(emailIdentityKey('a.b@fabrikam.example.com')).not.toBe(emailIdentityKey('ab@fabrikam.example.com'));
    expect(emailIdentityKey('a.b+x@fabrikam.example.com')).toBe(emailIdentityKey('a.b@fabrikam.example.com'));
  });
});
