import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { AdminGrid } from './AdminGrid';
import { Slider } from './Slider';

const meta = {
  title: 'Workshop/Slider',
  component: Slider,
  decorators: [
    (Story) => (
      <AdminGrid style={{ width: 280 }}>
        <Story />
      </AdminGrid>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A range slider with its caption and its value on one line: small capitals on the left, tabular figures on the right, a native range below with a gold thumb. The readout turns gold once the value leaves its `origin`, so an edited setting stands out in a long form. **Must be inside an AdminGrid.**',
      },
    },
  },
  args: { label: 'Vitesse', min: 0.6, max: 1.6, value: 1, origin: 1, onChange: () => {} },
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Away from its origin: the readout is gold. */
export const Edited: Story = { args: { value: 1.35 } };

/** A multiplier, written the way the game writes one. */
export const Multiplier: Story = {
  args: { label: 'Recharge du pouvoir', min: 0.5, max: 2, step: 0.05, value: 0.75, format: (v: number) => '×' + String(v).replace('.', ',') },
};

/** Live: the four driving stats of a candidate. */
export const Interactive: Story = {
  render: () => {
    const [stats, setStats] = useState({ Vitesse: 1, Accélération: 1.08, Maniabilité: 0.9, Poids: 1.2 });
    return (
      <>
        {Object.entries(stats).map(([label, value]) => (
          <Slider key={label} label={label} min={0.6} max={1.6} value={value} onChange={(v) => setStats((s) => ({ ...s, [label]: v }))} />
        ))}
      </>
    );
  },
};
