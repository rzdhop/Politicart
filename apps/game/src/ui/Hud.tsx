import { lazy, memo, Suspense } from 'react';
import {
  CenterAnnounce,
  CoinMeter,
  GoalTracker,
  DriftGauge,
  HitVignette,
  HudCorner,
  HudHint,
  HudLayer,
  ItemSlot,
  LapCounter,
  LatencyReadout,
  LayoutReadout,
  MinimapFrame,
  PositionReadout,
  PowerGauge,
  RaceTimer,
  SpeedReadout,
  StatusBadges,
  Toast,
  WrongWay,
  type CoinMeterHandle,
  type DriftGaugeHandle,
  type GoalTrackerHandle,
  type HitVignetteHandle,
  type ItemSlotHandle,
  type Latency,
  type LatencyReadoutHandle,
  type LayoutReadoutHandle,
  type PositionReadoutHandle,
  type PowerGaugeHandle,
  type SpeedReadoutHandle,
  type StatusBadgesHandle,
  type TextReadoutHandle,
  type ToastHandle,
  type WrongWayHandle,
} from '@politikart/ui';

import { attachMinimap } from '../engine/minimap.js';
import { isAdmin, useUi } from './store';
import { TouchControls } from './TouchControls';

// The god console ships with the admin's screens (vite.config.js screens-admin): fetched the first time a live race of the admin's shows it.
const GodPanel = lazy(() => import('./GodConsole').then(m => ({ default: m.GodPanel })));

/**
 * The HUD's imperative handles, filled in by the readouts' refs when the HUD
 * mounts. game.js writes through these every frame; React never re-renders
 * the readouts after the first paint. A handle is null until mounted, and the
 * writer skips a frame rather than throwing if one is missing.
 */
export interface HudHandles {
  pos: PositionReadoutHandle | null;
  lap: TextReadoutHandle | null;
  time: TextReadoutHandle | null;
  item: ItemSlotHandle | null;
  power: PowerGaugeHandle | null;
  hint: TextReadoutHandle | null;
  speed: SpeedReadoutHandle | null;
  drift: DriftGaugeHandle | null;
  center: TextReadoutHandle | null;
  toast: ToastHandle | null;
  wrong: WrongWayHandle | null;
  /** The team race's connection: round trip and render delay (DEC-052), coloured by the round trip; hidden in solo play. */
  net: LatencyReadoutHandle | null;
  /** The layout the race's seed drew (DEC-049), under the countdown and in the pause. */
  layout: LayoutReadoutHandle | null;
  /** Stage 4's (DEC-053): the tinted edges and the statuses on the kart. */
  vignette: HitVignetteHandle | null;
  status: StatusBadgesHandle | null;
  /** The run's rewards (DEC-064): the politicoins carried and the three goals. */
  coins: CoinMeterHandle | null;
  goals: GoalTrackerHandle | null;
}

export const hud: HudHandles = {
  pos: null, lap: null, time: null, item: null, power: null, hint: null, speed: null, drift: null, center: null, toast: null, wrong: null, net: null,
  vignette: null, status: null, layout: null, coins: null, goals: null,
};

/** The connection's line, in French. */
export const formatNet = ({ rtt, delay }: Latency) => 'ping ' + (rtt ?? '…') + ' ms · délai ' + delay + ' ms';

/**
 * The readouts, rendered exactly once. Memoised with no props so the layer's
 * hidden toggle above never re-renders them: everything they show after the
 * first paint arrives through the handles, and a re-render would be wasted
 * work at best. The ids are the contract the E2E suite drives (DEC-009); the
 * ones on inner parts go through the library's part props (DEC-012).
 */
const Readouts = memo(function Readouts() {
  return (
    <>
      <HitVignette id="h-hit" ref={(h) => { hud.vignette = h; }} />
      <HudCorner corner="topLeft">
        <PositionReadout id="h-pos" position={6} ref={(h) => { hud.pos = h; }} />
        <LapCounter id="h-lap" ref={(h) => { hud.lap = h; }}>TOUR UNIQUE · SECTEUR 1/4</LapCounter>
        <RaceTimer id="h-time" ref={(h) => { hud.time = h; }}>0:00.00</RaceTimer>
        {/* the team race's ping and delay, coloured by the round trip; hidden and empty in solo play */}
        <LatencyReadout id="h-net" format={formatNet} ref={(h) => { hud.net = h; }} />
        <StatusBadges id="h-status" ref={(h) => { hud.status = h; }} />
        <GoalTracker id="h-goals" label="Objectifs" ref={(h) => { hud.goals = h; }} />
      </HudCorner>
      <HudCorner corner="topRight">
        <MinimapFrame id="minimap" ref={(canvas) => { attachMinimap(canvas); }} />
      </HudCorner>
      <HudCorner corner="bottomLeft">
        <CoinMeter id="h-coins" coins={0} max={10} ref={(h) => { hud.coins = h; }} />
        <ItemSlot id="h-item" icon="·" label="aucun objet" ref={(h) => { hud.item = h; }} />
        <PowerGauge
          id="h-power"
          name="Pouvoir"
          charge={0}
          keyHint="F · recharge"
          nameProps={{ id: 'h-pname' }}
          fillProps={{ id: 'h-pbar' }}
          keyHintProps={{ id: 'h-pkey' }}
          ref={(h) => { hud.power = h; }}
        />
        <HudHint id="h-hint" ref={(h) => { hud.hint = h; }}>Ramassez une urne pour obtenir un objet.</HudHint>
      </HudCorner>
      <HudCorner corner="bottomRight">
        <SpeedReadout value={0} valueProps={{ id: 'h-speed' }} ref={(h) => { hud.speed = h; }} />
        <DriftGauge value={0} fillProps={{ id: 'h-drift' }} ref={(h) => { hud.drift = h; }} />
      </HudCorner>
      <CenterAnnounce id="h-center" ref={(h) => { hud.center = h; }} />
      <LayoutReadout id="hud-layout" label="Tracé du jour" hidden ref={(h) => { hud.layout = h; }} />
      <Toast id="h-toast" ref={(h) => { hud.toast = h; }} />
      <WrongWay id="h-wrong" hidden ref={(h) => { hud.wrong = h; }}>SENS INTERDIT !</WrongWay>
    </>
  );
});

/** The HUD layer: visible while a race is live or paused, hidden on every menu. The touch buttons, and the admin's god console, ride on it. */
export function Hud() {
  const ui = useUi();
  const live = ui.state === 'countdown' || ui.state === 'race' || ui.state === 'paused';
  return (
    <HudLayer id="hud" hidden={!live}>
      <Readouts />
      <TouchControls live={live} paused={ui.state === 'paused'} />
      {/* The admin's absolute power over the race (DEC-031); nobody else gets it, nor downloads its chunk:
          rendering the lazy component is what fetches it, so the test is here and not only inside the panel. */}
      {live && isAdmin(ui) && <Suspense fallback={null}><GodPanel ui={ui} /></Suspense>}
    </HudLayer>
  );
}
