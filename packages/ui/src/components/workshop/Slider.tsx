import type { ComponentPropsWithRef, ReactNode } from 'react';

import { cx } from '../../cx';

export interface SliderProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'> {
  /** The caption, which is also the range's accessible name. */
  label: string;
  /** The current value. The slider is controlled. */
  value: number;
  /** The lowest value. */
  min: number;
  /** The highest value. */
  max: number;
  /** The distance between two stops. Defaults to 0.01. */
  step?: number;
  /** Called with the new value as the thumb moves. */
  onChange: (value: number) => void;
  /** How the value reads next to the caption. Defaults to two decimals with a French comma. */
  format?: (value: number) => ReactNode;
  /**
   * The value the setting has when nobody touched it. When given and
   * different from `value`, the readout turns gold, so an edited setting
   * stands out in a long form.
   */
  origin?: number;
}

const twoDecimals = (value: number) => value.toFixed(2).replace('.', ',');

/**
 * A range slider with its caption and its value on one line.
 *
 * The caption in the workshop's small capitals on the left, the value in
 * tabular figures on the right, a native `<input type="range">` below with a
 * gold thumb -- native, so the arrow keys, Home, End and a thumb's drag all
 * work as the platform does them. The readout turns gold once the value
 * leaves its `origin`.
 *
 * **Must be inside an `AdminGrid`**, like the workshop's other controls.
 *
 * ```tsx
 * <Slider label="Vitesse" min={0.6} max={1.6} value={speed} origin={1} onChange={setSpeed} />
 * ```
 */
export function Slider({ label, value, min, max, step = 0.01, onChange, format = twoDecimals, origin, className, ...rest }: SliderProps) {
  const edited = origin !== undefined && origin !== value;
  return (
    <label className={cx('slider', edited && 'edited', className)}>
      <span className="slider-head">
        <span className="slider-label">{label}</span>
        <span className="slider-value">{format(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        {...rest}
      />
    </label>
  );
}
