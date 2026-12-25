// Gifts from the owner: items handed to named accounts, with no action from
// anyone once the server is deployed.
//
// GIFTS lists them: the account's name (compared as names are everywhere,
// case-blind), the inventory list and the item's id, and the words the
// player reads. A gift is delivered the first time the server builds the
// account's profile (sign-up, login, /api/me, the socket's hello), so it
// reaches an account that exists today and one created later under that
// name alike. Delivery is the store's grant(): owning the item already
// means there is nothing to do, so a gift is never given twice. To stop a
// gift (for instance after taking the item back from the dashboard), remove
// its line here.
import { cleanOwned } from '../../game/src/engine/catalog.js';
import { nameKey } from './store.js';

/** The gifts in force. `kind` is a list of `owned` (chars, parts, trails). */
export const GIFTS = Object.freeze([
  Object.freeze({ name: 'Sacha', kind: 'chars', item: 'lulu', label: 'Jean-Luc Mélèche rejoint votre écurie' }),
]);

/**
 * The gift hook of one server: `deliver(user, owned)` grants what GIFTS holds
 * for that account and resolves to the account as stored afterwards (the
 * same record when nothing was due); `takeNotice(userId)` returns once the
 * sentence to show for gifts just delivered, then null.
 *
 * `seed(user)` must resolve to the account's inventory after seeding a
 * pre-economy account (economy.js ownedOf): a grant on an unseeded account
 * would otherwise replace the candidates its level had earned.
 */
export function giftHook(store, { gifts = GIFTS, seed, log = console } = {}) {
  const byName = new Map();
  for (const g of gifts) {
    // only what an inventory can hold: a typo in the list never corrupts an account
    if (!cleanOwned({ [g.kind]: [g.item] })[g.kind]?.length) { log.warn?.(`gifts: "${g.item}" is not an item of "${g.kind}"; ignored`); continue; }
    const key = nameKey(g.name);
    byName.set(key, [...(byName.get(key) ?? []), g]);
  }
  const notices = new Map();        // user id -> sentence

  async function deliver(user) {
    const due = user && byName.get(nameKey(user.name));
    if (!due) return user;
    let owned = await seed(user), after = user;
    for (const g of due) {
      if (owned[g.kind].includes(g.item)) continue;
      const granted = await store.grant(user.id, { kind: g.kind, item: g.item });
      if (!granted) return user;      // the account is gone
      after = granted; owned = cleanOwned(granted.owned);
      notices.set(user.id, 'Cadeau de l’administrateur : ' + g.label + ' !');
      log.info?.(`gifts: "${user.name}" received ${g.kind}/${g.item}`);
    }
    return after;
  }

  return {
    deliver,
    takeNotice(userId) { const n = notices.get(userId) ?? null; notices.delete(userId); return n; },
  };
}
