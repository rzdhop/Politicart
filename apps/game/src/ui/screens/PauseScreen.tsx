import { Button, Heading, KartCard, LatencyReadout, Panel, Row, Screen, Subtitle } from '@politikart/ui';

import { CHARACTERS } from '../../engine/data.js';
import { charGrade, GRADE_LABELS, kartCardOf } from '../kartChoices';
import { formatNet } from '../Hud';
import { actions, type UiSnapshot } from '../store';
import type { Character } from '../types';

const COLUMN = { display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' } as const;

/**
 * The card of the kart this screen drives: the candidate with their grade,
 * every catalogue part fitted and the trail (DEC-036), with the roster
 * portrait when it was rendered. Read from the snapshot's race kart, which
 * the store captures when a grid is built (solo or team); nothing before the
 * first race.
 */
export function RaceKartCard({ ui, id }: { ui: UiSnapshot; id: string }) {
  const kart = ui.raceKart;
  const char = kart ? (CHARACTERS as unknown as Character[]).find(c => c.id === kart.charId) : undefined;
  if (!kart || !char) return null;
  const { parts, trail } = kartCardOf(char, kart.style);
  const grade = charGrade(char.id);
  return <KartCard id={id} name={char.name} title={char.title} grade={grade} gradeLabel={GRADE_LABELS[grade]} parts={parts} trail={trail} image={ui.thumbs[char.id]} />;
}

/** The pause menu, over the frozen race: the layout the seed drew, the connection in a team race, the kart card. */
export function PauseScreen({ ui }: { ui: UiSnapshot }) {
  return (
    <Screen id="s-pause" hidden={ui.state !== 'paused'}>
      <Panel style={COLUMN}>
        <Heading>Suspension de séance</Heading>
        {ui.raceLayout ? <Subtitle id="pause-layout" style={{ fontSize: 16 }}>{'Tracé du jour : « ' + ui.raceLayout + ' »'}</Subtitle> : null}
        <LatencyReadout id="pause-net" latency={ui.pauseNet} format={formatNet} />
        <RaceKartCard ui={ui} id="pause-kart" />
        <Row>
          <Button id="b-resume" onClick={actions.resume}>Reprendre</Button>
          <Button id="b-quit" variant="ghost" onClick={actions.toTitle}>Quitter la course</Button>
        </Row>
      </Panel>
    </Screen>
  );
}

/**
 * « Quitter la course ? » in a team race (owner decision D12 a): the race
 * cannot pause, so this is a question over it, not a pause. It says what
 * leaving costs before the button that does it.
 */
export function QuitPrompt({ ui }: { ui: UiSnapshot }) {
  return (
    <Screen id="s-quit" hidden={!ui.quitAsk}>
      <Panel style={COLUMN}>
        <Heading>Quitter la course ?</Heading>
        <Subtitle id="quit-note" style={{ fontSize: 16 }}>La course continue sans vous : votre kart est confié à l’IA et vous ne touchez pas de récompense.</Subtitle>
        <LatencyReadout id="quit-net" latency={ui.pauseNet} format={formatNet} />
        <Row>
          <Button id="b-stay" onClick={actions.cancelQuit}>Continuer la course</Button>
          <Button id="b-leave-race" variant="ghost" onClick={actions.quitNetRace}>Quitter</Button>
        </Row>
      </Panel>
    </Screen>
  );
}
