// @politikart/ui -- the Politikart design system.
//
// The game's visual language, extracted from the single-file original, as React
// components. Components are added group by group in the stages that follow;
// this entry point re-exports every public component and type.

// The stylesheet is imported here so that the library build collects every
// rule into a single dist/index.css, and so that a consumer gets the whole look
// from one `import '@politikart/ui/styles.css'`.
import './styles.css';

export { cx } from './cx';

// Foundation: the layout primitives every screen is built from.
export { Bar, type BarProps } from './components/foundation/Bar';
export { Panel, type PanelProps } from './components/foundation/Panel';
export { Row, type RowProps } from './components/foundation/Row';
export { Screen, type ScreenProps } from './components/foundation/Screen';
export { Skeleton, type SkeletonProps } from './components/foundation/Skeleton';

// Typography.
export { Disclaimer, type DisclaimerProps } from './components/typography/Disclaimer';
export { GameTitle, type GameTitleProps } from './components/typography/GameTitle';
export {
  Heading,
  type HeadingProps,
  type HeadingSize,
} from './components/typography/Heading';
export { Subtitle, type SubtitleProps } from './components/typography/Subtitle';

// Brand.
export { Tricolore, type TricoloreProps } from './components/brand/Tricolore';

// Controls.
export { Button, type ButtonProps, type ButtonVariant } from './components/controls/Button';
export {
  ChoiceGroup,
  type ChoiceGroupProps,
  type ChoiceOption,
} from './components/controls/ChoiceGroup';
export {
  ControlsGrid,
  type ControlsGridProps,
} from './components/controls/ControlsGrid';
export { KeyCap, type KeyCapProps } from './components/controls/KeyCap';

// Character select.
export {
  CharacterTile,
  type CharacterTileProps,
} from './components/select/CharacterTile';
export { PowerBox, type PowerBoxProps } from './components/select/PowerBox';
export { Roster, type RosterProps } from './components/select/Roster';
export {
  SelectLayout,
  type SelectLayoutProps,
} from './components/select/SelectLayout';
export { Showcase, type ShowcaseProps } from './components/select/Showcase';
export {
  ShowcaseStage,
  type ShowcaseStageProps,
} from './components/select/ShowcaseStage';
export { StatBar, type StatBarProps } from './components/select/StatBar';
export { StatGrid, type StatGridProps } from './components/select/StatGrid';

// Track select.
export { CardGrid, type CardGridProps } from './components/tracks/CardGrid';
export { TrackCard, type TrackCardProps, type TrackThumbState } from './components/tracks/TrackCard';
export {
  type TrackClimate,
  TrackMeta,
  type TrackMetaItem,
  type TrackMetaProps,
} from './components/tracks/TrackMeta';

// Lobby: the team race's waiting room (stage 8).
export { type Invitee, InviteRow, type InviteRowProps } from './components/lobby/InviteRow';
export { PlayerCard, type PlayerCardProps } from './components/lobby/PlayerCard';
export { PlayerGrid, type PlayerGridProps } from './components/lobby/PlayerGrid';
export { COPIED_MS, RoomCode, type RoomCodeProps } from './components/lobby/RoomCode';
export { type TeamOption, TeamPicker, type TeamPickerProps } from './components/lobby/TeamPicker';

// HUD. The live readouts also expose imperative handles -- see handles.ts for
// why, and read that before driving the HUD from a game loop.
export {
  replayClass,
  type TextReadoutHandle,
} from './components/hud/handles';
export {
  CenterAnnounce,
  type CenterAnnounceProps,
} from './components/hud/CenterAnnounce';
export {
  DriftGauge,
  type DriftGaugeHandle,
  type DriftGaugeProps,
} from './components/hud/DriftGauge';
export {
  HudCorner,
  type HudCornerPosition,
  type HudCornerProps,
} from './components/hud/HudCorner';
export {
  HitVignette,
  type HitVignetteHandle,
  type HitVignetteProps,
  type HitVignetteTone,
} from './components/hud/HitVignette';
export { HudHint, type HudHintProps } from './components/hud/HudHint';
export { HudLayer, type HudLayerProps } from './components/hud/HudLayer';
export {
  ItemSlot,
  type ItemSlotHandle,
  type ItemSlotProps,
  type ItemTier,
} from './components/hud/ItemSlot';
export {
  CoinMeter,
  type CoinMeterHandle,
  type CoinMeterProps,
} from './components/hud/CoinMeter';
export {
  GoalTracker,
  type Goal,
  type GoalTrackerHandle,
  type GoalTrackerProps,
} from './components/hud/GoalTracker';
export { LapCounter, type LapCounterProps } from './components/hud/LapCounter';
export {
  FAIR_MS,
  formatLatency,
  GOOD_MS,
  type Latency,
  type LatencyQuality,
  latencyQuality,
  LatencyReadout,
  type LatencyReadoutHandle,
  type LatencyReadoutProps,
} from './components/hud/LatencyReadout';
export {
  LayoutReadout,
  type LayoutReadoutHandle,
  type LayoutReadoutProps,
} from './components/hud/LayoutReadout';
export {
  MinimapFrame,
  type MinimapFrameProps,
} from './components/hud/MinimapFrame';
export {
  PositionReadout,
  type PositionReadoutHandle,
  type PositionReadoutProps,
} from './components/hud/PositionReadout';
export {
  PowerGauge,
  type PowerGaugeHandle,
  type PowerGaugeProps,
} from './components/hud/PowerGauge';
export { RaceTimer, type RaceTimerProps } from './components/hud/RaceTimer';
export {
  SpeedReadout,
  type SpeedReadoutHandle,
  type SpeedReadoutProps,
} from './components/hud/SpeedReadout';
export {
  StatusBadges,
  badgeValue,
  type StatusBadge,
  type StatusBadgesHandle,
  type StatusBadgesProps,
} from './components/hud/StatusBadges';
export { Toast, type ToastHandle, type ToastProps } from './components/hud/Toast';
export {
  WrongWay,
  type WrongWayHandle,
  type WrongWayProps,
} from './components/hud/WrongWay';

// Results.
export {
  GainBreakdown,
  type GainBreakdownProps,
  type GainLine,
} from './components/results/GainBreakdown';
export {
  RunSummary,
  type RunGoal,
  type RunSummaryProps,
} from './components/results/RunSummary';
export { Podium, type PodiumEntry, type PodiumProps } from './components/results/Podium';
export {
  ResultsTable,
  type ResultsRow,
  type ResultsTableProps,
} from './components/results/ResultsTable';
export {
  type TeamStanding,
  TeamStandings,
  type TeamStandingsProps,
} from './components/results/TeamStandings';

// Workshop (admin). Every one of these except AdPreview must be rendered
// inside an AdminGrid -- the stylesheet scopes them to `.admin`.
export { AdPreview, type AdPreviewProps } from './components/workshop/AdPreview';
export { AdminCard, type AdminCardProps } from './components/workshop/AdminCard';
export { AdminGrid, type AdminGridProps } from './components/workshop/AdminGrid';
export {
  ColorSwatch,
  type ColorSwatchProps,
} from './components/workshop/ColorSwatch';
export { ColorsRow, type ColorsRowProps } from './components/workshop/ColorsRow';
export { CardToggle, type CardToggleProps } from './components/workshop/CardToggle';
export { Field, type FieldProps } from './components/workshop/Field';
export { Slider, type SliderProps } from './components/workshop/Slider';
export { FileInput, type FileInputProps } from './components/workshop/FileInput';
export {
  LiveryThumb,
  type LiveryThumbProps,
} from './components/workshop/LiveryThumb';
export { TextInput, type TextInputProps } from './components/workshop/TextInput';

// Misc.
export { NoteBanner, type NoteBannerProps } from './components/misc/NoteBanner';

// Menu: the title screen's hero composition over the 3D stage (DEC-070).
export { HeroButton, type HeroButtonProps } from './components/menu/HeroButton';
export { MenuCard, type MenuCardProps, type MenuCardTone } from './components/menu/MenuCard';
export {
  MENU_GLYPHS,
  MenuGlyph,
  type MenuGlyphName,
  type MenuGlyphProps,
} from './components/menu/MenuGlyph';
export { SettingsChip, type SettingsChipProps } from './components/menu/SettingsChip';
export { Sheet, type SheetProps } from './components/menu/Sheet';
export { Announcement, type AnnouncementProps } from './components/menu/Announcement';
export { Tagline, type TaglineProps } from './components/menu/Tagline';
export { TitleLayout, type TitleLayoutProps } from './components/menu/TitleLayout';
export { TitleLogo, type TitleLogoProps } from './components/menu/TitleLogo';

// Economy: grades, politicoins, the shop and the Politibox reveal. The grade
// motion is fx.css, keyed on the `grade-<g>` classes these set.
export { CoinCount, type CoinCountProps } from './components/economy/CoinCount';
export {
  DropHistory,
  type DropHistoryItem,
  type DropHistoryProps,
} from './components/economy/DropHistory';
export {
  GRADES,
  type Grade,
  GradeBadge,
  type GradeBadgeProps,
} from './components/economy/GradeBadge';
export {
  KartCard,
  type KartCardProps,
  type KartPart,
  type KartTrail,
} from './components/economy/KartCard';
export { type OddsRow, OddsTable, type OddsTableProps } from './components/economy/OddsTable';
export {
  type DropKind,
  KindGlyph,
  RevealCard,
  type RevealCardProps,
} from './components/economy/RevealCard';
export {
  RevealStage,
  type RevealPhase,
  type RevealStageProps,
} from './components/economy/RevealStage';
export { ShopCard, type ShopCardProps } from './components/economy/ShopCard';
export { ShopHero, type ShopHeroPerk, type ShopHeroProps, UrneArt } from './components/economy/ShopHero';
export { type CollectionShare, CollectionMeter, type CollectionMeterProps } from './components/economy/CollectionMeter';
export { type Tab, Tabs, type TabsProps } from './components/economy/Tabs';
export { type TrailKind, TrailStrip, type TrailStripProps } from './components/economy/TrailStrip';

/** Package version, exported so a consumer can confirm which build it loaded. */
export const version = '0.1.0';
