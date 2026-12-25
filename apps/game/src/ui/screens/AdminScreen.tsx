import { useRef, useState, type ChangeEvent } from 'react';
import {
  AdPreview,
  AdminCard,
  AdminGrid,
  Announcement,
  Button,
  CardToggle,
  ChoiceGroup,
  ColorSwatch,
  ColorsRow,
  Disclaimer,
  Field,
  FileInput,
  Heading,
  LiveryThumb,
  Panel,
  Row,
  Screen,
  Slider,
  Tabs,
  TextInput,
} from '@politikart/ui';

import { announcement, ANNOUNCE_MAX, CD_RANGE, getDraft, MULT_RANGE, STAT_RANGE } from '../../engine/custom.js';
import { BASE, CHARACTERS } from '../../engine/data.js';
import { builtinStyle, mergeStyle } from '../../engine/kartstyle.js';
import { CFG } from '../../engine/state.js';
import { hex } from '../../engine/util.js';
import { chips, EXHAUSTS, MASTS, NOSES, parseRaceNumber, PODS, SKINS, SPOILERS, STICKERS, TRAILS, UNDERGLOWS, WHEELS } from '../kartChoices';
import { readImage } from '../readImage';
import { actions, type UiSnapshot } from '../store';
import type { BaseCharacter, Character, CharacterStats, CustomCharacter, CustomData, GameSettings, KartStyle } from '../types';

const PANEL = { width: 'min(980px,100%)', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 10 } as const;
const POSTERS_LABEL = { fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 18, color: 'var(--gold)' } as const;
const SECTION = { width: 'min(980px,100%)', display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' } as const;
const TOOLBAR = { gridTemplateColumns: 'minmax(0,1fr)', textAlign: 'left' } as const;
const CARD_TITLE = { fontFamily: 'var(--font-display)', fontSize: 19, lineHeight: 1.05 } as const;
const NOTE = { fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.4, margin: 0 } as const;
const ERROR = { color: 'var(--red)', maxWidth: '70ch' } as const;

/** A section's panel: laid out while its tab is picked, out of the page otherwise (an inline `display` would beat `hidden`). */
const panelStyle = (shown: boolean) => (shown ? SECTION : { display: 'none' });

const [STAT_MIN, STAT_MAX] = STAT_RANGE as [number, number];
const [CD_MIN, CD_MAX] = CD_RANGE as [number, number];
const [MULT_MIN, MULT_MAX] = MULT_RANGE as [number, number];

/** The four driving stats, as the sliders name them. */
const STATS: readonly (readonly [keyof CharacterStats, string])[] = [
  ['speed', 'Vitesse'],
  ['accel', 'Accélération'],
  ['handling', 'Maniabilité'],
  ['weight', 'Poids'],
];

/** The multipliers one tap away. */
const PRESETS = [1, 1.5, 2, 3] as const;

type Section = 'chars' | 'game' | 'ads';
const SECTIONS = [
  { id: 'chars', label: 'Candidat·es', props: { id: 'adm-tab-chars', 'aria-controls': 'adm-panel-chars' } },
  { id: 'game', label: 'Réglages du jeu', props: { id: 'adm-tab-game', 'aria-controls': 'adm-panel-game' } },
  { id: 'ads', label: 'Affiches', props: { id: 'adm-tab-ads', 'aria-controls': 'adm-panel-ads' } },
] as const;

const draft = () => getDraft() as unknown as CustomData;

/** The draft's edits for one character, read-only: nothing is created by reading. */
const draftOf = (id: string): CustomCharacter => draft().chars[id] ?? {};

/** The draft's edits for one character, created on first write as the original did. */
function editsFor(id: string): CustomCharacter {
  const c = draft();
  return c.chars[id] ?? (c.chars[id] = {});
}

/** `1.5` as the game writes a multiplier: « ×1,5 ». */
const times = (n: number) => '×' + String(n).replace('.', ',');
const round2 = (n: number) => Math.round(n * 100) / 100;
/** A name as the search compares it: lower case, without accents. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

type TextKey = 'name' | 'title' | 'quote' | 'suit' | 'kart';
/** The kart defaults the admin sets per character; the body colour is the "Kart" swatch. */
type StyleKey = Exclude<keyof KartStyle, 'body'>;

/**
 * One character's card: a head that folds (the name, the power, a mark once
 * the draft holds an edit) over the form. Folded by default, so sixteen forms
 * are sixteen lines; the form stays mounted while folded, its inputs keeping
 * what was typed. `shown` is the search's verdict.
 *
 * The text inputs are uncontrolled and start from the draft (the cast in
 * force when the workshop opened, or the default cast after a reset); every
 * change is written straight into the draft -- the object saveAdmin() sends
 * to the server. The kart defaults and the stats are partial: only what the
 * admin touches is stored, a stat put back on its built-in value is dropped,
 * and a player's Garage edits still win over the kart defaults.
 */
function CharacterForm({ c, base, shown }: { c: Character; base: BaseCharacter; shown: boolean }) {
  const d = draftOf(c.id);
  const [open, setOpen] = useState(false);
  const [edited, setEdited] = useState(() => Object.keys(d).length > 0);
  const [livery, setLivery] = useState(d.livery || null);
  const [style, setStyle] = useState<KartStyle>(() => mergeStyle(builtinStyle({ kart: base.kart }), d.style) as KartStyle);
  const [stats, setStats] = useState<CharacterStats>(() => ({ ...base.stats, ...d.stats }));
  const [cd, setCd] = useState(d.cdMult ?? 1);
  const write = (key: TextKey) => (e: ChangeEvent<HTMLInputElement>) => { editsFor(c.id)[key] = e.currentTarget.value; setEdited(true); };
  const writeStyle = (key: StyleKey, value: KartStyle[StyleKey] | undefined) => {
    const e = editsFor(c.id);
    const next: Partial<KartStyle> = { ...e.style };
    if (value === undefined) delete next[key]; else (next as Record<string, unknown>)[key] = value;
    e.style = next;
    setStyle(s => ({ ...s, [key]: value === undefined ? (builtinStyle({ kart: base.kart }) as KartStyle)[key] : value }));
    setEdited(true);
  };
  const writeStat = (key: keyof CharacterStats, value: number) => {
    const e = editsFor(c.id);
    const next: Partial<CharacterStats> = { ...e.stats };
    if (value === base.stats[key]) delete next[key]; else next[key] = value;
    if (Object.keys(next).length) e.stats = next; else delete e.stats;
    setStats(s => ({ ...s, [key]: value }));
    setEdited(true);
  };
  const writeCd = (value: number) => {
    const e = editsFor(c.id);
    if (value === 1) delete e.cdMult; else e.cdMult = value;
    setCd(value);
    setEdited(true);
  };
  const resetTuning = () => {
    const e = editsFor(c.id);
    delete e.stats; delete e.cdMult;
    if (!Object.keys(e).length) delete draft().chars[c.id];     // nothing else was edited: no empty entry is sent
    setStats({ ...base.stats }); setCd(1);
  };
  const onLivery = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files && e.currentTarget.files[0];
    if (!f) return;
    readImage(f, 512, url => { editsFor(c.id).livery = url; setLivery(url); setEdited(true); });
  };
  // An empty number is "no number", the built-in default; anything not 0-99 is ignored.
  const onNumber = (e: ChangeEvent<HTMLInputElement>) => {
    const n = parseRaceNumber(e.currentTarget.value);
    if (n !== undefined) writeStyle('number', n === null ? undefined : n);
  };
  const text = (key: 'name' | 'title' | 'quote') => (d[key] || '').trim() || base[key];
  const cooldown = (c.power.cd || (CFG as { powerCooldown: number }).powerCooldown) * cd;
  const tuned = cd !== 1 || STATS.some(([key]) => stats[key] !== base.stats[key]);
  return (
    <AdminCard hidden={!shown}>
      <CardToggle id={'adm-open-' + c.id} open={open} sub={c.power.name} mark={edited ? 'modifié' : undefined} aria-controls={'adm-body-' + c.id} onClick={() => setOpen(o => !o)}>
        {base.name}
      </CardToggle>
      <div className="card-body" id={'adm-body-' + c.id} hidden={!open}>
        <Field label="Nom"><TextInput data-k="name" maxLength={28} id={'adm-name-' + c.id} defaultValue={text('name')} onChange={write('name')} /></Field>
        <Field label="Titre"><TextInput data-k="title" maxLength={40} id={'adm-title-' + c.id} defaultValue={text('title')} onChange={write('title')} /></Field>
        <Field label="Réplique"><TextInput data-k="quote" maxLength={64} id={'adm-quote-' + c.id} defaultValue={text('quote')} onChange={write('quote')} /></Field>
        <span className="choice-label" style={CARD_TITLE}>Pilotage</span>
        {STATS.map(([key, label]) => (
          <Slider key={key} id={'adm-stat-' + key + '-' + c.id} label={label} min={STAT_MIN} max={STAT_MAX} step={0.01} value={stats[key]} origin={base.stats[key]} onChange={v => writeStat(key, round2(v))} />
        ))}
        <Slider
          id={'adm-cd-' + c.id}
          label="Recharge du pouvoir"
          min={CD_MIN}
          max={CD_MAX}
          step={0.05}
          value={cd}
          origin={1}
          format={v => times(v) + ' · ' + String(round2(cooldown)).replace('.', ',') + ' s'}
          onChange={v => writeCd(round2(v))}
        />
        <div>
          <Button id={'adm-tuning-reset-' + c.id} variant="ghost" disabled={!tuned} onClick={resetTuning}>Valeurs d’origine</Button>
        </div>
        <span className="choice-label" style={CARD_TITLE}>Couleurs et kart</span>
        <ColorsRow>
          <Field label="Veste"><ColorSwatch data-k="suit" id={'adm-suit-' + c.id} defaultValue={d.suit || hex(base.suit)} onChange={write('suit')} /></Field>
          <Field label="Kart"><ColorSwatch data-k="kart" id={'adm-kart-' + c.id} defaultValue={d.kart || hex(base.kart)} onChange={write('kart')} /></Field>
          <Field label="Accents"><ColorSwatch id={'adm-accent-' + c.id} defaultValue={style.accent} onChange={e => writeStyle('accent', e.currentTarget.value)} /></Field>
          <Field label="Numéro (0-99)">
            <TextInput id={'adm-number-' + c.id} inputMode="numeric" pattern="[0-9]*" maxLength={2} size={4} placeholder="aucun" defaultValue={style.number ?? ''} onChange={onNumber} />
          </Field>
        </ColorsRow>
        <ColorsRow>
          <Field label="Livrée (image)"><FileInput accept="image/*" data-k="livery" id={'adm-livery-' + c.id} onChange={onLivery} /></Field>
          <LiveryThumb id={'adm-livimg-' + c.id} src={livery || undefined} />
        </ColorsRow>
        <ChoiceGroup label="Roues" options={chips('adm-wheels-' + c.id + '-', WHEELS)} value={style.wheels} onChange={v => writeStyle('wheels', v)} />
        <ChoiceGroup label="Aileron" options={chips('adm-spoiler-' + c.id + '-', SPOILERS)} value={style.spoiler} onChange={v => writeStyle('spoiler', v)} />
        <ChoiceGroup label="Pontons latéraux" options={chips('adm-pods-' + c.id + '-', PODS)} value={style.pods ? 'on' : 'off'} onChange={v => writeStyle('pods', v === 'on')} />
        <ChoiceGroup label="Autocollant" options={chips('adm-sticker-' + c.id + '-', STICKERS)} value={style.sticker} onChange={v => writeStyle('sticker', v)} />
        {/* The catalogue's other parts and the trail: a roster default may be any option, the admin owning the whole catalogue (A-031). */}
        <ChoiceGroup label="Échappement" options={chips('adm-exhaust-' + c.id + '-', EXHAUSTS)} value={style.exhaust} onChange={v => writeStyle('exhaust', v)} />
        <ChoiceGroup label="Néons" options={chips('adm-underglow-' + c.id + '-', UNDERGLOWS)} value={style.underglow} onChange={v => writeStyle('underglow', v)} />
        <ChoiceGroup label="Mât" options={chips('adm-mast-' + c.id + '-', MASTS)} value={style.mast} onChange={v => writeStyle('mast', v)} />
        <ChoiceGroup label="Nez" options={chips('adm-nose-' + c.id + '-', NOSES)} value={style.nose} onChange={v => writeStyle('nose', v)} />
        <ChoiceGroup label="Carrosserie" options={chips('adm-skin-' + c.id + '-', SKINS)} value={style.skin} onChange={v => writeStyle('skin', v)} />
        <ChoiceGroup label="Traînée" options={chips('adm-trail-' + c.id + '-', TRAILS)} value={style.trail} onChange={v => writeStyle('trail', v)} />
      </div>
    </AdminCard>
  );
}

/** One reward multiplier: its slider, and the usual values one tap away. */
function Multiplier({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <>
      <Slider id={id} label={label} min={MULT_MIN} max={MULT_MAX} step={0.05} value={value} origin={1} format={times} onChange={v => onChange(round2(v))} />
      <ChoiceGroup
        label={label + ' : valeurs courantes'}
        className="presets"
        options={PRESETS.map(p => ({ value: String(p), label: times(p), id: id + '-' + String(p).replace('.', '_') }))}
        value={String(value)}
        onChange={v => onChange(Number(v))}
      />
    </>
  );
}

/**
 * The game's own settings: the line every player reads on the title screen,
 * shown as it will be, and the multipliers of a race's experience and
 * politicoins. Controlled, and written into the draft's `game` at each
 * change; a default (no text, a multiplier of 1) is left out of it.
 */
function GameForm() {
  const [game, setGame] = useState<Required<GameSettings>>(() => ({ announce: '', xpMult: 1, coinMult: 1, ...draft().game }));
  const write = (patch: Partial<GameSettings>) => {
    const next = { ...game, ...patch };
    const kept: GameSettings = {};
    if (next.announce.trim()) kept.announce = next.announce;
    if (next.xpMult !== 1) kept.xpMult = next.xpMult;
    if (next.coinMult !== 1) kept.coinMult = next.coinMult;
    const c = draft();
    if (Object.keys(kept).length) c.game = kept; else delete c.game;
    setGame(next);
  };
  const preview = announcement({ ...game, announce: game.announce.trim() }) as string;
  return (
    <AdminGrid id="admin-game">
      <AdminCard>
        <div className="name">Annonce de l’écran titre</div>
        <Field label={'Message (' + game.announce.length + ' / ' + ANNOUNCE_MAX + ')'}>
          <TextInput id="adm-announce" maxLength={ANNOUNCE_MAX as number} placeholder="Ex. : Week-end de campagne, tout le monde sur la grille !" value={game.announce} onChange={e => write({ announce: e.currentTarget.value })} />
        </Field>
        <p style={NOTE}>Aperçu, tel que chaque joueur·se le verra sous le logo :</p>
        <div id="adm-announce-preview" style={{ display: 'flex', justifyContent: 'center', minHeight: 34 }}>
          {preview
            ? <Announcement>{preview}</Announcement>
            : <span className="disclaimer">Aucune annonce : rien ne s’affiche.</span>}
        </div>
      </AdminCard>
      <AdminCard>
        <div className="name">Récompenses des courses</div>
        <Multiplier id="adm-xp-mult" label="Expérience" value={game.xpMult} onChange={v => write({ xpMult: v })} />
        <Multiplier id="adm-coin-mult" label="Politicoins" value={game.coinMult} onChange={v => write({ coinMult: v })} />
        <p style={NOTE}>
          Un multiplicateur différent de ×1 est annoncé sur l’écran titre. Le bonus du jour, les bonus de niveau et le plafond quotidien des courses solo ne changent pas.
        </p>
      </AdminCard>
    </AdminGrid>
  );
}

function onPosters(e: ChangeEvent<HTMLInputElement>) {
  const files = [...(e.currentTarget.files || [])].slice(0, 8);
  if (!files.length) return;
  const c = draft();
  c.ads = [];
  let left = files.length;
  files.forEach((f, i) => readImage(f, 640, url => { c.ads[i] = url; if (--left === 0) actions.adsChanged(); }));
}

/** "Exporter": the draft as a JSON file, which "Importer" reads back (here or on another server). */
function exportDraft() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(getDraft(), null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'politikart-atelier.json';
  document.body.append(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

/** "Importer": the picked file's text goes to the store, which checks it and re-reads the form. */
function onImport(e: ChangeEvent<HTMLInputElement>) {
  const input = e.currentTarget, f = input.files && input.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => { actions.importAdmin(typeof r.result === 'string' ? r.result : ''); input.value = ''; };   // emptied, so the same file can be picked again
  r.readAsText(f);
}

/**
 * The workshop: the admin renames and recolours the candidates, tunes their
 * driving stats and their power's cooldown, sets their kart defaults, adds
 * liveries and campaign posters, and sets the game's announcement and reward
 * multipliers. Three sections behind tabs -- all three stay mounted, so a
 * change of tab loses nothing -- and the candidates' cards fold, with a
 * search by name. Rendered only while the logged-in account is the admin's
 * (App.tsx); saving sends the whole draft to the game server with the
 * account's token -- the page's own, or the remote one the Pages build names
 * -- and every player gets it. The draft can be exported to a file and
 * imported back.
 */
export function AdminScreen({ ui }: { ui: UiSnapshot }) {
  const characters = CHARACTERS as unknown as Character[];
  const bases = BASE as unknown as BaseCharacter[];
  const ads = draft().ads;
  const [section, setSection] = useState<Section>('chars');
  const [query, setQuery] = useState('');
  const importer = useRef<HTMLInputElement>(null);
  const q = fold(query.trim());
  const matches = characters.map((c, i) => !q || [bases[i]!.name, draftOf(c.id).name ?? '', c.power.name].some(s => fold(s).includes(q)));
  const found = matches.filter(Boolean).length;
  return (
    <Screen id="s-admin" hidden={ui.state !== 'admin'}>
      <Heading size="screen">Atelier</Heading>
      <Disclaimer style={{ maxWidth: '70ch' }}>
        Tout ce qui est réglé ici est gardé sur le serveur du jeu et vu par tous les joueurs ; chacun peut encore changer son propre kart au Garage. Rien ne change avant « Enregistrer ». « Réinitialiser » remet la distribution et les réglages d’origine dans ce formulaire. Les visages restent modélisés par le jeu.
      </Disclaimer>
      <Tabs aria-label="Sections de l’Atelier" tabs={SECTIONS} active={section} onChange={setSection} />
      <div id="adm-panel-chars" role="tabpanel" aria-labelledby="adm-tab-chars" hidden={section !== 'chars'} style={panelStyle(section === 'chars')}>
        <AdminGrid style={TOOLBAR}>
          <Field label={q ? 'Rechercher un·e candidat·e (' + found + ' sur ' + characters.length + ')' : 'Rechercher un·e candidat·e'}>
            <TextInput id="adm-search" autoComplete="off" spellCheck={false} placeholder="Nom ou pouvoir…" value={query} onChange={e => setQuery(e.currentTarget.value)} />
          </Field>
        </AdminGrid>
        {/* Keyed by formVersion so an open, a reset or an import re-reads every character into fresh inputs. */}
        <AdminGrid id="admin-chars" key={ui.formVersion}>
          {characters.map((c, i) => <CharacterForm key={c.id} c={c} base={bases[i]!} shown={matches[i]!} />)}
        </AdminGrid>
        <Disclaimer id="adm-search-empty" hidden={found > 0}>Aucun·e candidat·e ne correspond à « {query.trim()} ».</Disclaimer>
      </div>
      <div id="adm-panel-game" role="tabpanel" aria-labelledby="adm-tab-game" hidden={section !== 'game'} style={panelStyle(section === 'game')}>
        <GameForm key={ui.formVersion} />
      </div>
      <div id="adm-panel-ads" role="tabpanel" aria-labelledby="adm-tab-ads" hidden={section !== 'ads'} style={panelStyle(section === 'ads')}>
        <Panel style={PANEL}>
          <b style={POSTERS_LABEL}>Affiches de campagne (jusqu’à 8 images, remplacent les panneaux)</b>
          <FileInput id="ad-files" accept="image/*" multiple onChange={onPosters} />
          <AdPreview id="ad-preview" className="row" style={{ justifyContent: 'flex-start' }} key={ui.adsVersion}>
            {ads.length
              ? ads.map((u, i) => <img key={i} alt="" src={u} />)
              : <span className="disclaimer">Aucune affiche personnalisée : les panneaux du jeu sont utilisés.</span>}
          </AdPreview>
        </Panel>
      </div>
      <Disclaimer id="admin-error" role="alert" hidden={!ui.adminError} style={ERROR}>{ui.adminError ?? ''}</Disclaimer>
      <Row>
        <Button id="b-admin-export" variant="ghost" onClick={exportDraft} disabled={ui.adminBusy}>Exporter</Button>
        <Button id="b-admin-import" variant="ghost" onClick={() => importer.current?.click()} disabled={ui.adminBusy}>Importer</Button>
        <input ref={importer} id="adm-import-file" type="file" accept="application/json,.json" hidden onChange={onImport} />
        <Button id="b-admin-reset" variant="ghost" onClick={actions.resetAdmin} disabled={ui.adminBusy}>Réinitialiser</Button>
        <Button id="b-admin-save" onClick={() => { void actions.saveAdmin(); }} disabled={ui.adminBusy}>Enregistrer et revenir</Button>
      </Row>
    </Screen>
  );
}
