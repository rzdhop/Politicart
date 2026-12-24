import type { Meta, StoryObj } from '@storybook/react-vite';

import { Announcement } from './Announcement';

const meta = {
  title: 'Menu/Announcement',
  component: Announcement,
  parameters: {
    docs: {
      description: {
        component:
          'One line of news on the title screen: a small gold-edged plate under the quip, bold body type after a gold dot. Text only — no action, nothing to dismiss — and it wraps on a phone rather than being cut. `role="status"`.',
      },
    },
  },
  args: { children: 'Week-end de campagne — XP ×2 · Politicoins ×1,5' },
} satisfies Meta<typeof Announcement>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Short: Story = { args: { children: 'XP ×2' } };

/** The longest the game allows (140 characters): it wraps. */
export const Long: Story = {
  args: {
    children:
      'Grand débat national ce week-end : toutes les courses rapportent double, les Politibox restent au même prix et la buvette est ouverte.',
  },
  decorators: [(Story) => <div style={{ width: 320 }}><Story /></div>],
};
