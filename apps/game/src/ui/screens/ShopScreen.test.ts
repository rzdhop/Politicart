import { describe, expect, it } from 'vitest';
import { collection } from '../../engine/catalog.js';
import { collectionOf } from './ShopScreen';

describe('the collection, counted once', () => {
  // The account screen and the friends' stats use the catalogue's count; the Boutique drew its own, starters included (44 against 48).
  it('gives the Boutique the same total as the account screen', () => {
    expect(collectionOf(null).total).toBe(collection(null).total);
    const owned = { chars: [], parts: {}, trails: [] };
    expect(collectionOf(owned as never).total).toBe(collection(owned as never).total);
    expect(collectionOf(owned as never).have).toBe(collection(owned as never).have);
  });
});
