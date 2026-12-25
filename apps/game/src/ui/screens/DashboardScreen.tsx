import { useEffect, useState, type FormEvent } from 'react';

import {
  AdminCard,
  AdminGrid,
  Button,
  Disclaimer,
  Field,
  Heading,
  Panel,
  type ResultsRow,
  ResultsTable,
  Row,
  Screen,
  Skeleton,
  TextInput,
} from '@politikart/ui';

import { CHAR_GRADE, EVERYTHING, GRADE_LABEL, gradeOf, parsePartKey } from '../../engine/catalog.js';
import { CHARACTERS, TRACKS } from '../../engine/data.js';
import { TEAM_NAMES } from '../../engine/teams.js';
import { Figure } from '../Figure';
import { GodConsole } from '../GodConsole';
import { partPhrase, trailLabel } from '../kartChoices';
import {
  actions, type DashConn, type DashDay, type DashDetail, type DashFilter, type DashItemKind, type DashRace, type DashRecent, type DashRoom, type DashSort, type DashStats, type DashUser,
  type GodCmd, type UiSnapshot,
} from '../store';
import type { Character, Track } from '../types';

const COLUMN = { display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' } as const;
const WIDE = { width: 'min(980px, 100%)' } as const;
const ACTIONS = { display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' } as const;
const LEFT = { justifyContent: 'flex-start', alignItems: 'flex-end' } as const;
const SELECT = { font: 'inherit', padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(255,255,255,.25)', background: 'rgba(10,14,36,.85)', color: 'inherit', maxWidth: '100%' } as const;
const LINK = { background: 'none', border: 0, padding: 0, font: 'inherit', color: 'var(--gold)', cursor: 'pointer', textDecoration: 'underline', textAlign: 'left' } as const;
const CHIPS = { display: 'flex', gap: 6, flexWrap: 'wrap', width: '100%' } as const;
const CHIP = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 4px 3px 10px', borderRadius: 999, background: 'rgba(255,255,255,.08)', fontSize: 13 } as const;
const REFRESH_MS = 5000;
const fr = (n: number) => n.toLocaleString('fr-FR');
/** Ask before an action nobody can undo for the player it hits. Where the page cannot ask (no dialog), it goes ahead. */
const sure = (question: string) => (typeof window.confirm === 'function' ? window.confirm(question) !== false : true);

const CHARS = CHARACTERS as unknown as Character[];
const TRACK_LIST = TRACKS as unknown as Track[];
const charName = (id: string) => CHARS.find(c => c.id === id)?.name ?? id;
const trackName = (i: number) => TRACK_LIST[i]?.name.split(' — ')[0] ?? 'Circuit ' + i;

/** A timestamp as the admin reads it: date and time in French, or a dash. */
function when(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** A race or lap time: 1:23.456, or a dash. */
function clock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60), rest = sec - m * 60;
  return m + ':' + rest.toFixed(3).padStart(6, '0');
}

/** A catalogue item as the admin reads it: the candidate's name, the part's phrase or the trail's label, with its grade. */
function itemLabel(kind: DashItemKind, id: string): string {
  const grade = gradeOf({ kind, id }) as keyof typeof GRADE_LABEL | null;
  const part = kind === 'part' ? (parsePartKey(id) as { category: string; value: string } | null) : null;
  const name = kind === 'char' ? charName(id) : part ? partPhrase(part.category, part.value) : kind === 'trail' ? 'Traînée ' + trailLabel(id).toLowerCase() : id;
  return name + (grade ? ' · ' + GRADE_LABEL[grade] : '');
}
const ALL = EVERYTHING as unknown as { chars: string[]; parts: string[]; trails: string[] };
const LISTS = { char: 'chars', part: 'parts', trail: 'trails' } as const;
const KIND_NAMES: [DashItemKind, string][] = [['char', 'Candidat·e'], ['part', 'Pièce de kart'], ['trail', 'Traînée']];

/** Minutes since a moment, as "12 min". */
function since(ms: number | null): string {
  if (!ms) return '';
  return Math.max(0, Math.round((Date.now() - ms) / 60_000)) + ' min';
}

/** A duration in seconds as "3 j 4 h" or "12 min". */
function span(sec: number): string {
  if (sec >= 86_400) return Math.floor(sec / 86_400) + ' j ' + Math.floor((sec % 86_400) / 3600) + ' h';
  if (sec >= 3600) return Math.floor(sec / 3600) + ' h ' + Math.floor((sec % 3600) / 60) + ' min';
  return Math.max(0, Math.round(sec / 60)) + ' min';
}

/** The last days as bars: races in a team, solo races, and the accounts that drove. */
function Activity({ days }: { days: DashDay[] }) {
  const last = days.slice(-30);
  if (!last.length) return null;
  const top = Math.max(1, ...last.map(d => d.races + d.solo));
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Activité par jour</Heading>
      <div id="dash-days" role="img" aria-label={'Courses par jour sur ' + last.length + ' jours'} style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', gap: 3, height: 110, width: '100%', borderBottom: '1px solid rgba(255,255,255,.2)' }}>
        {last.map(d => (
          <div key={d.day} title={d.day + ' : ' + d.races + ' en équipe, ' + d.solo + ' solo, ' + d.players + ' comptes'} style={{ flex: 1, minWidth: 4, maxWidth: 28, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' }}>
            <div style={{ height: (d.races / top) * 100 + '%', background: 'var(--red)', borderRadius: '3px 3px 0 0' }} />
            <div style={{ height: (d.solo / top) * 100 + '%', background: 'var(--gold)', borderRadius: d.races ? 0 : '3px 3px 0 0' }} />
          </div>
        ))}
      </div>
      <Disclaimer>{'Du ' + last[0]!.day + ' au ' + last[last.length - 1]!.day + ' (UTC) · rouge : courses en équipe · or : courses solo · au plus haut ' + top + ' courses dans la journée. Survolez une barre pour le détail.'}</Disclaimer>
    </Panel>
  );
}

/** The headline figures: accounts, who is on, races played, the economy, the server. */
function Stats({ stats }: { stats: DashStats | null }) {
  if (!stats) return <Skeleton id="dash-stats" label="Chargement des statistiques…" style={{ ...WIDE, height: 140 }} />;
  const byTrack = Object.entries(stats.races.byTrack).map(([i, n]) => trackName(Number(i)) + ' ' + n).join(' · ');
  const a = stats.accounts, today = stats.races.days?.[stats.races.days.length - 1];
  return (
    <>
      <AdminGrid id="dash-stats" style={WIDE}>
        <Figure id="dash-fig-accounts" value={a.total} label={'comptes · ' + a.new7d + ' cette semaine · ' + a.banned + ' banni·es'} />
        <Figure id="dash-fig-online" value={a.online} label={'comptes en ligne · ' + stats.live.connections + ' connexions dont ' + stats.live.guests + ' invité·es'} />
        <Figure id="dash-fig-rooms" value={stats.live.rooms} label={'salles ouvertes · ' + stats.live.races + ' en course' + (stats.live.racing ? ' (' + stats.live.racing + ' pilotes)' : '')} />
        <Figure id="dash-fig-races" value={stats.races.races + stats.races.solo} label={'courses jouées · ' + stats.races.races + ' en équipe (' + stats.races.finished + ' terminées) · ' + stats.races.solo + ' solo'} />
        {a.active24h !== undefined && <Figure id="dash-fig-active" value={a.active24h} label={'comptes vus en 24 h · ' + (a.active7d ?? 0) + ' en 7 jours · ' + (a.active30d ?? 0) + ' en 30 jours'} />}
        {today && <Figure id="dash-fig-today" value={today.races + today.solo} label={'courses aujourd’hui · ' + today.players + ' comptes au volant'} />}
        {a.coins !== undefined && <Figure id="dash-fig-coins" value={fr(a.coins)} label="politicoins en circulation" />}
        {stats.server && <Figure id="dash-fig-server" value={span(stats.server.uptime)} label={'depuis le démarrage · ' + Math.round(stats.server.rss / 1048576) + ' Mo de mémoire · comptes : ' + stats.server.store} />}
      </AdminGrid>
      {byTrack && <Disclaimer id="dash-tracks">{'Par circuit : ' + byTrack}</Disclaimer>}
      {stats.races.days && <Activity days={stats.races.days} />}
    </>
  );
}

/** The ten best accounts by experience, and the ten richest. A name opens the account. */
function Top({ stats }: { stats: DashStats | null }) {
  if (!stats || !stats.top.length) return null;
  const name = (u: { id: string; name: string }) => <button type="button" style={LINK} onClick={() => { void actions.openUser(u.id); }}>{u.name}</button>;
  const rows: ResultsRow[] = stats.top.map((u, i) => ({ id: u.id, rank: String(i + 1), name: name(u), detail: 'niveau ' + u.level, time: u.xp + ' XP' }));
  const rich: ResultsRow[] = (stats.rich ?? []).filter(u => u.coins > 0).map((u, i) => ({ id: u.id, rank: String(i + 1), name: name(u), time: fr(u.coins) }));
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Meilleurs comptes</Heading>
      <ResultsTable rows={rows} columns={['', 'Compte', 'Expérience']} bodyProps={{ id: 'dash-top' }} />
      {rich.length > 0 && <>
        <Heading level={3} style={{ fontSize: 20 }}>Plus grandes fortunes</Heading>
        <ResultsTable rows={rich} columns={['', 'Compte', 'Politicoins']} bodyProps={{ id: 'dash-rich' }} />
      </>}
    </Panel>
  );
}

/**
 * One account in full: where it is, what it did, what it owns, and every
 * lever on it -- join its room, credit or take back politicoins, give
 * experience, give or take back a candidate, a part or a trail, ban, log out.
 */
function UserDetail({ detail, rooms }: { detail: DashDetail; rooms: DashRoom[] }) {
  const u = detail.user, s = detail.stats, owned = detail.owned;
  const [amount, setAmount] = useState('500');
  const [xp, setXp] = useState('100');
  const [kind, setKind] = useState<DashItemKind>('char');
  const missing = ALL[LISTS[kind]].filter(id => !owned[LISTS[kind]].includes(id));
  const [item, setItem] = useState('');
  const chosen = missing.includes(item) ? item : missing[0] ?? '';
  const [reason, setReason] = useState('');
  const coins = (sign: 1 | -1) => { void actions.grantCoins(u.id, sign * Math.abs(Number(amount.trim()))); };
  const room = u.room ? rooms.find(r => r.code === u.room) : null;
  const favourite = Object.entries(s.byChar ?? {}).sort((a, b) => b[1] - a[1])[0];
  const chips = (k: DashItemKind) => owned[LISTS[k]].map(id => (
    <span key={k + id} style={CHIP}>
      {itemLabel(k, id)}
      {!u.admin && <Button id={'b-dash-take-' + k + '-' + id} variant="ghost" aria-label={'Reprendre ' + itemLabel(k, id)} style={{ padding: '2px 8px', minHeight: 0 }} onClick={() => { void actions.giveItem(u.id, k, id, false); }}>×</Button>}
    </span>
  ));
  const races: ResultsRow[] = detail.races.map((r, i) => ({
    id: (r.id ?? r.at) + '-' + i,
    rank: r.mine ? (r.mine.finished ? String(r.mine.rank + 1) + 'ᵉ' : 'ab.') : '—',
    name: r.id ? <button type="button" style={LINK} onClick={() => { void actions.openRace(r.id!); }}>{trackName(r.trackIdx) + ' · salle ' + r.code}</button> : trackName(r.trackIdx),
    detail: (r.mine ? charName(r.mine.charId) + ' · ' + clock(r.mine.time) : '') + (r.winner ? ' · vainqueur ' + r.winner : ''),
    time: when(r.at),
  }));
  return (
    <Panel id="dash-user" style={{ ...COLUMN, gap: 10, ...WIDE, outline: '2px solid var(--gold)' }}>
      <Row style={{ width: '100%', justifyContent: 'space-between' }}>
        <Heading level={3} style={{ fontSize: 22 }}>{u.name + (u.admin ? ' (admin)' : '')}</Heading>
        <Button id="b-dash-user-close" variant="ghost" onClick={actions.closeUser}>Fermer la fiche</Button>
      </Row>
      <Disclaimer id="dash-user-state">
        {(u.banned ? 'Banni·e' + (u.banned.reason ? ' : ' + u.banned.reason : '') + ' le ' + when(u.banned.at) : u.online ? (u.room ? 'En ligne, dans la salle ' + u.room : 'En ligne, dans les menus') : 'Hors ligne, vu·e ' + when(u.seen)) + ' · inscrit·e ' + when(u.created)}
      </Disclaimer>
      <AdminGrid style={{ width: '100%' }}>
        <Figure id="dash-user-level" value={u.level} label={'niveau · ' + fr(u.xp) + ' XP'} />
        <Figure id="dash-user-coins" value={fr(u.coins)} label={'politicoins · ' + fr(s.coinsEarned ?? 0) + ' gagnés · ' + fr(s.coinsSpent ?? 0) + ' dépensés'} />
        <Figure id="dash-user-races" value={s.races ?? 0} label={'courses · ' + (s.solo ?? 0) + ' solo · ' + (s.team ?? 0) + ' en équipe · ' + (s.dnf ?? 0) + ' abandons'} />
        <Figure id="dash-user-wins" value={s.wins ?? 0} label={'victoires · ' + (s.podiums ?? 0) + ' podiums · ' + (s.boxes ?? 0) + ' Politibox' + (favourite ? ' · préfère ' + charName(favourite[0]) : '')} />
      </AdminGrid>
      <Row style={{ ...LEFT, width: '100%' }}>
        {room && <Button id="b-dash-user-join" onClick={() => actions.godJoin(room.code)}>{room.phase === 'race' ? 'Rejoindre sa course' : 'Rejoindre sa salle'}</Button>}
        <Field label="Politicoins">
          <input id="dash-user-amount" type="number" inputMode="numeric" min={1} max={100_000} step={1} value={amount} onChange={e => setAmount(e.target.value)} style={{ width: 110 }} />
        </Field>
        <Button id="b-dash-user-credit" onClick={() => coins(1)}>Créditer</Button>
        <Button id="b-dash-user-debit" variant="ghost" onClick={() => coins(-1)}>Reprendre</Button>
        <Field label="Expérience">
          <input id="dash-user-xp" type="number" inputMode="numeric" min={1} max={100_000} step={1} value={xp} onChange={e => setXp(e.target.value)} style={{ width: 110 }} />
        </Field>
        <Button id="b-dash-user-xp" variant="ghost" onClick={() => { void actions.grantXp(u.id, Number(xp.trim())); }}>Donner l’XP</Button>
      </Row>
      {!u.admin && (
        <Row style={{ ...LEFT, width: '100%' }}>
          <Field label="Offrir">
            <select id="dash-give-kind" style={SELECT} value={kind} onChange={e => setKind(e.target.value as DashItemKind)}>
              {KIND_NAMES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
          <Field label={missing.length ? 'Ce qu’il lui manque (' + missing.length + ')' : 'Il ne lui manque rien'}>
            <select id="dash-give-item" style={SELECT} value={chosen} disabled={!missing.length} onChange={e => setItem(e.target.value)}>
              {missing.map(id => <option key={id} value={id}>{itemLabel(kind, id)}</option>)}
            </select>
          </Field>
          <Button id="b-dash-give" disabled={!chosen} onClick={() => { void actions.giveItem(u.id, kind, chosen); }}>Offrir</Button>
        </Row>
      )}
      <div style={{ width: '100%', textAlign: 'left' }}>
        <b>{'Candidat·es (' + owned.chars.length + '/' + ALL.chars.length + ', en plus des ' + (Object.keys(CHAR_GRADE).length - ALL.chars.length) + ' de départ)'}</b>
        <div id="dash-user-chars" style={CHIPS}>{owned.chars.length ? chips('char') : <span className="disclaimer">Aucun·e pour l’instant.</span>}</div>
        <b>{'Pièces (' + owned.parts.length + '/' + ALL.parts.length + ')'}</b>
        <div id="dash-user-parts" style={CHIPS}>{owned.parts.length ? chips('part') : <span className="disclaimer">Aucune.</span>}</div>
        <b>{'Traînées (' + owned.trails.length + '/' + ALL.trails.length + ')'}</b>
        <div id="dash-user-trails" style={CHIPS}>{owned.trails.length ? chips('trail') : <span className="disclaimer">Aucune.</span>}</div>
      </div>
      {races.length > 0 && <ResultsTable rows={races} columns={['Place', 'Ses courses en équipe', 'Quand']} bodyProps={{ id: 'dash-user-races-list' }} />}
      {!u.admin && (
        <Row style={{ ...LEFT, width: '100%' }}>
          <Field label="Motif du bannissement">
            <TextInput id="dash-user-reason" maxLength={120} value={reason} placeholder="Banni par l’administrateur" onChange={e => setReason(e.target.value)} />
          </Field>
          {u.banned
            ? <Button id="b-dash-user-unban" onClick={() => { void actions.unbanUser(u.id).then(() => actions.openUser(u.id)); }}>Débannir</Button>
            : <Button id="b-dash-user-ban" variant="ghost" onClick={() => { if (sure('Bannir ' + u.name + ' ? Le compte est déconnecté sur-le-champ.')) void actions.banUser(u.id, reason).then(() => actions.openUser(u.id)); }}>Bannir</Button>}
          <Button id="b-dash-user-logout" variant="ghost" onClick={() => { void actions.logoutUser(u.id); }}>Déconnecter</Button>
        </Row>
      )}
    </Panel>
  );
}

/** One remembered race in full: the ranking, the times, the teams. A human's name opens the account. */
function RaceDetail({ race }: { race: DashRace }) {
  const rows: ResultsRow[] = race.ranking.map(k => ({
    id: String(k.slot),
    rank: k.god ? '⚡' : k.finished ? String(k.rank + 1) : 'ab.',
    name: k.userId ? <button type="button" style={LINK} onClick={() => { void actions.openUser(k.userId!); }}>{k.name}</button> : k.name + (k.isAI ? ' (IA)' : k.god ? ' (dieu)' : ' (invité·e)'),
    detail: charName(k.charId) + (k.team ? ' · ' + TEAM_NAMES[k.team] : '') + (k.pickups ? ' · ' + k.pickups + ' pièces ramassées' : ''),
    time: clock(k.time) + (k.bestLap != null ? ' · meilleur tour ' + clock(k.bestLap) : ''),
  }));
  return (
    <Panel id="dash-race" style={{ ...COLUMN, gap: 8, ...WIDE, outline: '2px solid var(--gold)' }}>
      <Row style={{ width: '100%', justifyContent: 'space-between' }}>
        <Heading level={3} style={{ fontSize: 22 }}>{trackName(race.trackIdx) + ' · salle ' + race.code}</Heading>
        <Button id="b-dash-race-close" variant="ghost" onClick={actions.closeRace}>Fermer la course</Button>
      </Row>
      <Disclaimer>
        {when(race.at) + (race.duration ? ' · ' + span(race.duration) : '') + ' · ' + race.humans + ' pilote' + (race.humans > 1 ? 's' : '') + (race.error ? ' · interrompue' : '')
          + (race.teams.length ? ' · ' + race.teams.map(t => TEAM_NAMES[t.team] + ' ' + t.points + ' pts').join(', ') : '')}
      </Disclaimer>
      <ResultsTable rows={rows} columns={['', 'Pilote', 'Temps']} bodyProps={{ id: 'dash-race-ranking' }} />
    </Panel>
  );
}

const FILTERS: [DashFilter, string][] = [['', 'Tous'], ['online', 'En ligne'], ['room', 'En salle'], ['new', 'Nouveaux (7 j)'], ['banned', 'Banni·es']];
const SORTS: [DashSort, string][] = [['', 'Inscription'], ['seen', 'Dernière visite'], ['xp', 'Expérience'], ['coins', 'Politicoins']];

/** Search, filter, sort and act on accounts: open one in full, join its room, credit politicoins, ban, log out. */
function Users({ ui }: { ui: UiSnapshot }) {
  const d = ui.dashboard;
  const [q, setQ] = useState(d.query);
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('100');
  const search = (e: FormEvent) => { e.preventDefault(); void actions.searchUsers(q); };
  const grant = (id: string) => { void actions.grantCoins(id, Number(amount.trim())); };
  const state = (u: DashUser) => (u.banned ? 'banni·e' + (u.banned.reason ? ' : ' + u.banned.reason : '') : u.online ? (u.room ? 'en ligne · salle ' + u.room : 'en ligne') : 'vu·e ' + when(u.seen));
  const rows: ResultsRow[] = d.users.map(u => ({
    id: u.id,
    rank: u.banned ? '⛔' : u.online ? '●' : '○',
    name: <button type="button" id={'b-dash-open-' + u.id} style={LINK} onClick={() => { void actions.openUser(u.id); }}>{u.name + ' · niv. ' + u.level + ' · ' + fr(u.coins ?? 0) + ' politicoins'}</button>,
    detail: state(u) + ' · inscrit·e ' + when(u.created),
    time: (
      <span style={ACTIONS}>
        {u.room && <Button id={'b-dash-join-' + u.id} onClick={() => actions.godJoin(u.room!)}>Rejoindre</Button>}
        <Button id={'b-grant-' + u.id} variant="ghost" onClick={() => grant(u.id)}>Créditer</Button>
        {u.banned
          ? <Button id={'b-dash-unban-' + u.id} variant="ghost" onClick={() => { void actions.unbanUser(u.id); }}>Débannir</Button>
          : <Button id={'b-dash-ban-' + u.id} variant="ghost" onClick={() => { if (sure('Bannir ' + u.name + ' ? Le compte est déconnecté sur-le-champ.')) void actions.banUser(u.id, reason); }}>Bannir</Button>}
        <Button id={'b-dash-logout-' + u.id} variant="ghost" onClick={() => { void actions.logoutUser(u.id); }}>Déconnecter</Button>
      </span>
    ),
  }));
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Comptes</Heading>
      {/* noValidate: an amount out of range must not silently block a search for a pseudo */}
      <form onSubmit={search} noValidate style={{ width: '100%' }}>
        <Row style={{ alignItems: 'flex-end' }}>
          <AdminGrid style={{ width: 'min(560px, 100%)' }}>
            <Field label="Chercher un pseudo">
              <TextInput id="dash-user-q" maxLength={16} value={q} placeholder="tous les comptes" onChange={e => setQ(e.target.value)} />
            </Field>
            <Field label="Motif du prochain bannissement">
              <TextInput id="dash-ban-reason" maxLength={120} value={reason} placeholder="Banni par l’administrateur" onChange={e => setReason(e.target.value)} />
            </Field>
            <Field label="Politicoins à créditer">
              <input id="dash-grant-amount" type="number" inputMode="numeric" min={-100_000} max={100_000} step={1} value={amount} onChange={e => setAmount(e.target.value)} />
            </Field>
          </AdminGrid>
          <Button id="b-dash-search" type="submit">Chercher</Button>
        </Row>
      </form>
      <Row id="dash-user-filters" style={{ ...LEFT, width: '100%' }}>
        {FILTERS.map(([f, label]) => (
          <Button key={f || 'all'} id={'b-dash-filter-' + (f || 'all')} variant={d.filter === f ? 'primary' : 'ghost'} aria-pressed={d.filter === f} onClick={() => { void actions.searchUsers(q, f); }}>{label}</Button>
        ))}
        <Field label="Trier par">
          <select id="dash-user-sort" style={SELECT} value={d.sort} onChange={e => { void actions.searchUsers(q, d.filter, e.target.value as DashSort); }}>
            {SORTS.map(([v, label]) => <option key={v || 'created'} value={v}>{label}</option>)}
          </select>
        </Field>
      </Row>
      {rows.length
        ? <ResultsTable rows={rows} columns={['', 'Compte', '']} bodyProps={{ id: 'dash-users' }} />
        : <Disclaimer id="dash-users-empty">Aucun compte ne correspond.</Disclaimer>}
      {d.total > d.users.length && <Disclaimer id="dash-users-more">{d.users.length + ' comptes affichés sur ' + d.total + ' : précisez la recherche pour voir les autres.'}</Disclaimer>}
      <Disclaimer>Cliquez un pseudo pour ouvrir sa fiche : inventaire, statistiques, courses, et de quoi lui offrir un·e candidat·e ou une pièce. « Rejoindre » vous fait entrer en dieu dans sa salle ou sa course. Un compte banni est déconnecté sur-le-champ et ne peut plus se connecter. « Créditer » verse le nombre de politicoins saisi (100 000 au plus ; un nombre négatif en reprend).</Disclaimer>
    </Panel>
  );
}

/**
 * Absolute power over one room (DEC-031). In the lobby: start it now, pick
 * its circuit, move a player to the other team, exclude anyone. In a race:
 * the whole god console, aimed at the race's karts.
 */
function RoomControl({ room, reply }: { room: DashRoom; reply: string | null }) {
  const send = (cmd: GodCmd) => { void actions.roomCommand(room.code, cmd); };
  const players = room.players.map(p => {
    const other = p.team === 'bleu' ? 'rouge' : 'bleu';
    return (
      <span key={p.id} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginRight: 10 }}>
        <b>{p.name}</b>
        {!p.god && room.phase === 'lobby' && <Button id={'b-dash-move-' + p.id} variant="ghost" onClick={() => send({ cmd: 'team', id: p.id, team: other })}>{'→ ' + TEAM_NAMES[other]}</Button>}
        <Button id={'b-dash-exclude-' + p.id} variant="ghost" onClick={() => send({ cmd: 'kick', id: p.id })}>Exclure</Button>
      </span>
    );
  });
  return (
    <AdminCard id={'dash-control-' + room.code} style={{ width: '100%', textAlign: 'left' }}>
      <div className="name">{'Salle ' + room.code + (room.phase === 'race' ? ' · en course' : ' · salon')}</div>
      <Row style={{ justifyContent: 'flex-start' }}>{players.length ? players : <span>Personne.</span>}</Row>
      {room.phase === 'lobby' ? (
        <Row style={{ justifyContent: 'flex-start' }}>
          {TRACK_LIST.map((t, i) => (
            <Button key={t.name} id={'b-dash-track-' + room.code + '-' + i} variant={room.trackIdx === i ? 'primary' : 'ghost'} aria-pressed={room.trackIdx === i} onClick={() => send({ cmd: 'track', trackIdx: i })}>{trackName(i)}</Button>
          ))}
          <Button id={'b-dash-start-' + room.code} disabled={!room.players.length} onClick={() => send({ cmd: 'start' })}>Lancer maintenant</Button>
        </Row>
      ) : room.race ? (
        <GodConsole
          idPrefix={'dash-god-' + room.code}
          karts={room.race.map(k => ({ slot: k.slot, label: k.name + (k.isAI ? ' (IA)' : '') + (k.god ? ' ⚡' : '') }))}
          self={null}
          send={send}
          reply={reply}
        />
      ) : <Disclaimer>La course démarre…</Disclaimer>}
    </AdminCard>
  );
}

/** The rooms open right now: who is in, which phase; enter as a god at any moment, take control, or close. */
function Rooms({ rooms: all, reply }: { rooms: DashRoom[]; reply: string | null }) {
  const [managed, setManaged] = useState<string | null>(null);
  const [who, setWho] = useState('');
  const [racing, setRacing] = useState(false);
  const needle = who.trim().toLowerCase();
  const rooms = all.filter(r => (!racing || r.phase === 'race') && (!needle || r.code.toLowerCase().includes(needle) || r.players.some(p => p.name.toLowerCase().includes(needle))));
  const rows: ResultsRow[] = rooms.map(r => ({
    id: r.code,
    rank: r.code,
    name: (r.phase === 'race' ? 'En course' + (r.since ? ' depuis ' + since(r.since) : '') : 'Salon') + ' · ' + trackName(r.trackIdx),
    detail: r.players.map(p => p.name + (p.god ? ' (dieu)' : p.team ? ' (' + TEAM_NAMES[p.team] + ')' : '') + ' · ' + charName(p.charId)).join(', ') || 'vide',
    time: (
      <span style={ACTIONS}>
        <Button id={'b-dash-god-' + r.code} onClick={() => actions.godJoin(r.code)}>{r.phase === 'race' ? 'Entrer dans la course' : 'Entrer en dieu'}</Button>
        <Button id={'b-dash-manage-' + r.code} variant={managed === r.code ? 'primary' : 'ghost'} aria-pressed={managed === r.code} onClick={() => setManaged(managed === r.code ? null : r.code)}>Contrôler</Button>
        <Button id={'b-dash-close-' + r.code} variant="ghost" onClick={() => { if (sure('Fermer la salle ' + r.code + ' ? ' + (r.phase === 'race' ? 'La course en cours est perdue pour ses joueurs.' : 'Ses joueurs sont renvoyés au menu.'))) void actions.closeRoom(r.code); }}>Fermer</Button>
      </span>
    ),
  }));
  const room = all.find(r => r.code === managed);
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Salles et courses en cours</Heading>
      {all.length > 0 && (
        <Row style={{ ...LEFT, width: '100%' }}>
          <Field label="Filtrer par joueur ou par code">
            <TextInput id="dash-room-q" maxLength={16} value={who} placeholder="toutes les salles" onChange={e => setWho(e.target.value)} />
          </Field>
          <Button id="b-dash-rooms-racing" variant={racing ? 'primary' : 'ghost'} aria-pressed={racing} onClick={() => setRacing(!racing)}>En course seulement</Button>
        </Row>
      )}
      {rows.length
        ? <ResultsTable rows={rows} columns={['Code', 'Salle', '']} bodyProps={{ id: 'dash-rooms' }} />
        : <Disclaimer id="dash-rooms-empty">{all.length ? 'Aucune salle ne correspond.' : 'Aucune salle ouverte pour l’instant.'}</Disclaimer>}
      {room && <RoomControl room={room} reply={reply} />}
      <Disclaimer>En dieu, vous entrez dans la salle ou dans la course en cours, à tout moment, hors des six places et des équipes : pouvoir sans recharge, objets à volonté, intouchable, aucun point marqué. « Contrôler » change la salle à distance : départ forcé, circuit, équipes, exclusions, et en course tout ce que permet la console divine.</Disclaimer>
    </Panel>
  );
}

/** Every socket open on the server, account or guest, and where it is. */
function Connections({ connections }: { connections: DashConn[] }) {
  const rows: ResultsRow[] = connections.map(c => ({
    id: c.id,
    rank: c.admin ? '★' : c.guest ? '○' : '●',
    name: c.userId
      ? <button type="button" style={LINK} onClick={() => { void actions.openUser(c.userId!); }}>{(c.name || '(sans nom)') + (c.admin ? ' (admin)' : '')}</button>
      : (c.name || '(sans nom)') + ' (invité·e)',
    detail: c.room ? 'salle ' + c.room : 'dans les menus',
    time: <Button id={'b-dash-kick-' + c.id} variant="ghost" onClick={() => { void actions.kickConnection(c.id); }}>Éjecter</Button>,
  }));
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Connexions</Heading>
      {rows.length
        ? <ResultsTable rows={rows} columns={['', 'Joueur·se', '']} bodyProps={{ id: 'dash-conns' }} />
        : <Disclaimer id="dash-conns-empty">Personne n’est connecté.</Disclaimer>}
    </Panel>
  );
}

/** The last races the server ran, filtered by circuit and by player; a race opens with its ranking. */
function Recent({ stats }: { stats: DashStats | null }) {
  const [who, setWho] = useState('');
  const [track, setTrack] = useState('');
  if (!stats) return null;
  // No team race yet: the section stays, and says so, or the admin looks for it in vain.
  if (!stats.races.recent.length) return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>Dernières courses (0)</Heading>
      <Disclaimer id="dash-recent-empty">Aucune course en équipe pour l'instant. Les courses solo sont seulement comptées.</Disclaimer>
    </Panel>
  );
  const needle = who.trim().toLowerCase();
  const list = stats.races.recent.filter((r: DashRecent) => (track === '' || r.trackIdx === Number(track))
    && (!needle || r.code.toLowerCase().includes(needle) || (r.winner ?? '').toLowerCase().includes(needle) || (r.players ?? []).some(p => p.toLowerCase().includes(needle))));
  const rows: ResultsRow[] = list.map((r, i) => ({
    id: (r.id ?? r.at) + '-' + i,
    rank: r.code,
    name: r.id
      ? <button type="button" id={'b-dash-race-' + r.id} style={LINK} onClick={() => { void actions.openRace(r.id!); }}>{trackName(r.trackIdx) + ' · ' + r.humans + ' pilote' + (r.humans > 1 ? 's' : '') + (r.gods ? ' + ' + r.gods + ' dieu' : '')}</button>
      : trackName(r.trackIdx) + ' · ' + r.humans + ' pilote' + (r.humans > 1 ? 's' : '') + (r.gods ? ' + ' + r.gods + ' dieu' : ''),
    detail: (r.winner ? 'vainqueur ' + r.winner : 'interrompue') + (r.teams.length ? ' · ' + r.teams.map(t => TEAM_NAMES[t.team] + ' ' + t.points).join(', ') : '') + (r.players?.length ? ' · ' + r.players.join(', ') : ''),
    time: when(r.at),
  }));
  return (
    <Panel style={{ ...COLUMN, gap: 8, ...WIDE }}>
      <Heading level={3} style={{ fontSize: 20 }}>{'Dernières courses (' + stats.races.recent.length + ')'}</Heading>
      <Row style={{ ...LEFT, width: '100%' }}>
        <Field label="Filtrer par joueur ou par salle">
          <TextInput id="dash-race-q" maxLength={16} value={who} placeholder="toutes les courses" onChange={e => setWho(e.target.value)} />
        </Field>
        <Field label="Circuit">
          <select id="dash-race-track" style={SELECT} value={track} onChange={e => setTrack(e.target.value)}>
            <option value="">Tous</option>
            {TRACK_LIST.map((t, i) => <option key={t.name} value={i}>{trackName(i)}</option>)}
          </select>
        </Field>
      </Row>
      {rows.length
        ? <ResultsTable rows={rows} columns={['Salle', 'Course', 'Quand']} bodyProps={{ id: 'dash-recent' }} />
        : <Disclaimer id="dash-recent-empty">Aucune course ne correspond.</Disclaimer>}
      <Disclaimer>Cliquez une course pour son classement complet. Le serveur garde les cent dernières courses en équipe ; les courses solo sont comptées, sans détail.</Disclaimer>
    </Panel>
  );
}

/**
 * The admin's dashboard (DEC-030): statistics, accounts to ban or log out,
 * the rooms and connections open right now, with a seat as a god in any room.
 * Rendered only while the logged-in account is the admin's (App.tsx); every
 * figure comes from the game server's admin API and refreshes every few
 * seconds while the screen is up.
 */
export function DashboardScreen({ ui }: { ui: UiSnapshot }) {
  const open = ui.state === 'dashboard';
  useEffect(() => {
    if (!open) return;
    // Not from a tab left in the background: each refresh makes the server read every account.
    const timer = setInterval(() => { if (!document.hidden) void actions.refreshDashboard(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [open]);
  const d = ui.dashboard;
  return (
    <Screen id="s-dashboard" hidden={!open}>
      <Heading size="screen">Tableau de bord</Heading>
      <Disclaimer id="dash-status" role="status" style={{ minHeight: '1.2em', color: d.error ? 'var(--red)' : 'var(--gold)' }}>
        {d.error ?? d.notice ?? (d.updatedAt ? 'Actualisé à ' + new Date(d.updatedAt).toLocaleTimeString('fr-FR') : '')}
      </Disclaimer>
      {d.detail && <UserDetail key={d.detail.user.id} detail={d.detail} rooms={d.rooms} />}
      {d.race && <RaceDetail race={d.race} />}
      <Stats stats={d.stats} />
      <Rooms rooms={d.rooms} reply={d.error ?? d.notice} />
      <Users ui={ui} />
      <Connections connections={d.connections} />
      <Top stats={d.stats} />
      <Recent stats={d.stats} />
      <Row>
        <Button id="b-dash-refresh" variant="ghost" disabled={d.busy} onClick={() => { void actions.refreshDashboard(); }}>Actualiser</Button>
        <Button id="b-dash-back" onClick={actions.closeDashboard}>Retour</Button>
      </Row>
    </Screen>
  );
}
