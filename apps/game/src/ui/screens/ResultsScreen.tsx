import {
  Button, Disclaimer, GainBreakdown, Heading, Panel, Podium, ResultsTable, Row, RunSummary, Screen, Subtitle, TeamStandings,
  type GainLine, type PodiumEntry, type ResultsRow,
} from '@politikart/ui';

import { DAILY_COINS, GUEST_CARRY, potFull } from '../../engine/catalog.js';
import { goalsOf } from '../../engine/goals.js';
import { CHARACTERS } from '../../engine/data.js';
import { G } from '../../engine/state.js';
import { TEAM_NAMES } from '../../engine/teams.js';
import { fmtTime, ordinal } from '../../engine/util.js';
import { actions, type Gain, type NetResults, type UiSnapshot } from '../store';
import type { Character, Racer } from '../types';
import { RaceKartCard } from './PauseScreen';
import { offersFor } from './ShopScreen';

const COLUMN = { display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' } as const;

const VERDICTS = [
  'Majorité absolue ! Vous gouvernez seul·e.',
  'Second tour obligatoire, mais c’est bien parti.',
  'Sur le podium : un poste de ministre vous attend.',
  'Coalition nécessaire. Négociations en cours.',
  'Score en demi-teinte. Les sondages pardonnent peu.',
  'Dernière place : retour à la base, pour écouter le pays.',
];

const fr = (n: number) => n.toLocaleString('fr-FR');
const TEAM_COLOR: Record<string, string> = { bleu: 'var(--blue)', rouge: 'var(--red)' };

/** "Créer un compte pour tout garder" (D10): shown wherever a guest is told an account is needed, on a game server. */
export function SignUpButton({ id }: { id: string }) {
  // outlined in gold: a real button, but never louder than the screen's own next step
  return <Button id={id} variant="ghost" className="signup-cta" onClick={actions.createAccount}>Créer un compte pour tout garder</Button>;
}

/** What a guest's pot holds, in words. */
export const potText = (pot: { xp: number; coins: number }) => fr(pot.xp) + ' XP et ' + fr(pot.coins) + ' politicoins';

/**
 * What the race earned a guest (D10): the same breakdown, put in the pot
 * kept on this device, with what the pot holds and the button that turns
 * it into an account's. Without a game server there are no accounts, and
 * nothing is shown.
 */
function GuestLine({ ui }: { ui: UiSnapshot }) {
  if (!ui.netAvailable) return null;
  const g = ui.guestGain, pot = ui.guestPot;
  if (!g) return <><Disclaimer id="r-xp">Créez un compte pour gagner de l’expérience et débloquer des candidat·es.</Disclaimer><SignUpButton id="b-r-signup" /></>;
  const full = potFull(pot) as boolean;
  const lines: GainLine[] = [{ key: 'xp', label: 'XP', value: g.xp, tone: 'xp' }, { key: 'coins', label: 'politicoins', value: g.coins, tone: 'coin' }];
  const notes = [
    'Cagnotte invité : ' + potText(pot) + ', gardés sur cet appareil.',
    ...(full ? ['Cagnotte pleine (' + potText(GUEST_CARRY as { xp: number; coins: number }) + ') : avec un compte, cette course valait ' + potText({ xp: g.worthXp, coins: g.worthCoins }) + '.'] : []),
  ];
  return <><GainBreakdown id="r-xp" lines={lines} notes={notes} format={fr} /><SignUpButton id="b-r-signup" /></>;
}

/**
 * What the race earned the account, as a breakdown that counts up:
 * experience, politicoins, the daily and level-up bonuses (economy.js
 * settleRace), then a new level and new candidates as notes. Guests see
 * what went into their pot (GuestLine).
 */
export function XpLine({ ui }: { ui: UiSnapshot }) {
  const g: Gain | null = ui.lastGain;
  if (!ui.account) return <GuestLine ui={ui} />;
  // nothing gained: the level alone, and why when the race could not be counted (D13)
  if (!g) return <Disclaimer id="r-xp">{'Niveau ' + ui.account.profile.level + (ui.soloUnpaid ? ' · course non comptée : le serveur n’a pas répondu au départ ou à l’arrivée' : '')}</Disclaimer>;
  const chars = CHARACTERS as unknown as Character[];
  const names = g.unlockedNow.map(id => chars.find(c => c.id === id)?.name ?? id);
  const lines: GainLine[] = [{ key: 'xp', label: 'XP' + (g.goalXp > 0 ? ' (dont ' + g.goalXp + ' d’objectifs)' : ''), value: g.gained, tone: 'xp' }];
  // the politicoins the race paid in all, then what they are made of beyond the place: the run's own (DEC-064) and the bonuses
  if (g.coins > 0) lines.push({ key: 'coins', label: 'politicoins', value: g.coins, tone: 'coin' });
  if (g.pickups > 0) lines.push({ key: 'pickups', label: 'politicoins ramassés', value: g.pickups, tone: 'coin' });
  if (g.goalCoins > 0) lines.push({ key: 'goals', label: 'politicoins (' + g.goals + ' objectif' + (g.goals > 1 ? 's' : '') + ')', value: g.goalCoins, tone: 'bonus' });
  if (g.streakCoins > 0) lines.push({ key: 'streak', label: 'série de ' + g.streak + ' podiums', value: g.streakCoins, tone: 'bonus' });
  if (g.daily) lines.push({ key: 'daily', label: 'bonus du jour', value: DAILY_COINS, tone: 'bonus' });
  if (g.levelUpCoins > 0) lines.push({ key: 'level', label: 'politicoins (niveau ' + g.level + ')', value: g.levelUpCoins, tone: 'bonus' });
  const notes = [
    ...(g.levelUp ? ['Niveau ' + g.level + ' atteint !'] : []), ...(names.length ? ['Débloqué : ' + names.join(', ')] : []),
    // the day's solo allowance is spent: said plainly, with what still pays, rather than a total that does not add up
    ...(g.mult !== 1 ? ['Niveau ' + (g.mult > 1 ? 'Difficile' : 'Facile') + ' : la place paie ×' + g.mult.toLocaleString('fr-FR') + '.'] : []),
    ...(g.capped ? ['Plafond solo du jour atteint : l’expérience continue, et les courses en équipe paient toujours.'] : []),
  ];
  return <GainBreakdown id="r-xp" lines={lines} notes={notes} format={fr} />;
}

/**
 * What the run achieved (DEC-064): the goals, the coins picked on the road
 * and the podium streak the server counted. A guest sees the same, with an
 * invitation to sign in to cash it.
 */
export function RunLine({ ui }: { ui: UiSnapshot }) {
  const k = G.player as unknown as (Racer & { pickups?: number }) | null;
  if (!k || ui.state !== 'results') return null;
  const goals = goalsOf(k, (G.goals ?? []) as never).map((g: { text: string; done: boolean }) => ({ text: g.text, done: g.done }));
  if (!goals.length) return null;
  const footer = !ui.account && ui.netAvailable ? 'Créez un compte pour encaisser vos objectifs et vos politicoins.' : undefined;
  return <RunSummary id="r-run" goals={goals} coins={k.pickups ?? 0} streak={ui.lastGain?.streak ?? 0} footer={footer} />;
}

function summary(player: Racer, field: number) {
  return ordinal(player.rank + 1) + ' sur ' + field + ' — ' + VERDICTS[player.rank]
    + (player.finished ? '  ·  Temps : ' + fmtTime(player.finishTime) : '')
    + '  ·  Pouvoir utilisé ' + player.powerUses + '×';
}

/**
 * The results screen. Read from the engine's kart list at render time: the
 * list is stable once the machine is in 'results', and the screen renders
 * its table only then.
 */
export function ResultsScreen({ ui }: { ui: UiSnapshot }) {
  if (ui.netResults) return <TeamResults ui={ui} results={ui.netResults} />;
  const live = ui.state === 'results';
  const karts = (live ? (G.karts as unknown as Racer[]) : []);
  const player = live ? (G.player as unknown as Racer) : null;
  const order = [...karts].sort((a, b) => a.rank - b.rank);
  const podium: PodiumEntry[] = order.slice(0, 3).map(k => ({
    key: k.def.id, name: k.def.name, detail: k.def.title, portrait: ui.thumbs[k.def.id], value: k.finished ? fmtTime(k.finishTime) : 'en course…', you: k === player,
  }));
  const rows: ResultsRow[] = order.map((k) => ({
    id: k.def.id,
    rank: ordinal(k.rank + 1),
    name: k.def.name,
    detail: k.def.title,
    time: k.finished ? fmtTime(k.finishTime) : 'en course…',
    highlighted: k === player,
  }));
  return (
    <Screen id="s-results" hidden={!live}>
      <Panel style={COLUMN}>
        <Heading id="r-title">Résultats du scrutin</Heading>
        <Subtitle id="r-sub" style={{ fontSize: 16 }}>{player ? summary(player, karts.length) : ''}</Subtitle>
        {podium.length ? <Podium id="r-podium" entries={podium} placeLabel={ordinal} /> : null}
        <RunLine ui={ui} />
        <XpLine ui={ui} />
        <RaceKartCard ui={ui} id="r-kart" />
        <ResultsTable rows={rows} columns={['', 'Candidat·e', 'Temps']} bodyProps={{ id: 'r-body' }} />
        <GarageNudge ui={ui} />
        <Row>
          <Button id="b-again" onClick={actions.start}>Rejouer</Button>
          <Button id="b-results-garage" className="garage-cta" onClick={() => actions.openGarage('results')}>Personnaliser mon kart</Button>
          <Button id="b-menu" variant="ghost" onClick={actions.toTitle}>Menu</Button>
        </Row>
      </Panel>
    </Screen>
  );
}

/**
 * After a solo race, the way to the Garage (DEC-072): when the balance now
 * buys a part the kart does not have, say so -- the cheapest such part and
 * the Boutique's fitting room are a tap away.
 */
function GarageNudge({ ui }: { ui: UiSnapshot }) {
  if (!ui.netAvailable || !ui.account) return null;
  const coins = ui.account.profile.coins;
  const part = offersFor(ui).find(o => o.kind === 'part' && o.price <= coins);
  if (!part) return null;
  return (
    <Disclaimer id="r-garage-nudge" className="garage-nudge">
      {'Avec ' + fr(coins) + ' politicoins, de quoi vous offrir « ' + part.name + ' » : passez à l’essayage dans la Boutique.'}
    </Disclaimer>
  );
}

/** A team race's results, as the server scored them: places, points, and the teams' totals. */
function TeamResults({ ui, results }: { ui: UiSnapshot; results: NetResults }) {
  const live = ui.state === 'results';
  const chars = CHARACTERS as unknown as Character[];
  const rows: ResultsRow[] = results.ranking.map(r => {
    const c = chars.find(x => x.id === r.charId);
    return {
      id: r.slot,
      rank: ordinal(r.rank + 1),
      name: r.isAI ? (c?.name ?? r.name) : r.name + (r.god ? ' (dieu)' : ''),
      detail: r.isAI ? 'IA' : (c?.name ?? '') + (r.team ? ' · ' + TEAM_NAMES[r.team] : r.god ? ' · hors classement' : ''),
      time: (r.time !== null ? fmtTime(r.time) : 'en course…') + (r.points ? '  +' + r.points : ''),
      highlighted: r.slot === results.you,
    };
  });
  const mine = results.ranking.find(r => r.slot === results.you)?.team ?? null;
  const podium: PodiumEntry[] = results.ranking.slice(0, 3).map(r => {
    const c = chars.find(x => x.id === r.charId);
    return {
      key: r.slot, name: r.isAI ? (c?.name ?? r.name) : r.name, portrait: ui.thumbs[r.charId],
      detail: r.isAI ? 'IA' : (c?.name ?? '') + (r.team ? ' · ' + TEAM_NAMES[r.team] : ''), value: r.time !== null ? fmtTime(r.time) : 'en course…', you: r.slot === results.you,
    };
  });
  const [first, second] = results.teams;
  const verdict = results.error ? 'La course a été interrompue.'
    : !first ? 'Aucune équipe classée.'
    : second && first.points === second.points && first.drivers.length && second.drivers.length ? 'Égalité aux points : départagée au meilleur classement. Victoire ' + first.name + ' !'
    : 'Victoire de l’équipe ' + first.name + ' !';
  return (
    <Screen id="s-results" hidden={!live}>
      <Panel style={COLUMN}>
        <Heading id="r-title">Résultats du scrutin</Heading>
        <Subtitle id="r-sub" style={{ fontSize: 16 }}>{verdict}</Subtitle>
        {podium.length ? <Podium id="r-podium" entries={podium} placeLabel={ordinal} /> : null}
        <TeamStandings
          bodyProps={{ id: 'r-teams' }}
          rankLabel={ordinal}
          pointsLabel={p => p + ' pts'}
          teams={results.teams.map(t => ({ key: t.team, name: 'Équipe ' + t.name, points: t.points, detail: t.drivers.length + ' pilote' + (t.drivers.length > 1 ? 's' : ''), color: TEAM_COLOR[t.team], you: t.team === mine }))}
        />
        <RunLine ui={ui} />
        <XpLine ui={ui} />
        <RaceKartCard ui={ui} id="r-kart" />
        <ResultsTable rows={rows} columns={['', 'Pilote', 'Temps · points']} bodyProps={{ id: 'r-body' }} />
        <Row>
          <Button id="b-again" onClick={actions.backToLobby}>Retour au salon</Button>
          <Button id="b-menu" variant="ghost" onClick={actions.lobbyBack}>Menu</Button>
        </Row>
      </Panel>
    </Screen>
  );
}
