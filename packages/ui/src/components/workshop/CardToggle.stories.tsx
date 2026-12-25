import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { AdminCard } from './AdminCard';
import { AdminGrid } from './AdminGrid';
import { CardToggle } from './CardToggle';
import { Field } from './Field';
import { TextInput } from './TextInput';

const meta = {
  title: 'Workshop/CardToggle',
  component: CardToggle,
  decorators: [
    (Story) => (
      <AdminGrid style={{ width: 300 }}>
        <AdminCard>
          <Story />
        </AdminCard>
      </AdminGrid>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The head of a workshop card that folds: the name in the card’s display type, a quieter second line, and a chevron that turns when the card opens. A real `<button>` with `aria-expanded`; the consumer owns the body and hides it while closed. **Must be inside an AdminCard.**',
      },
    },
  },
  args: { open: false, sub: 'Grand débat', children: 'Emmanuel Macaron' },
} satisfies Meta<typeof CardToggle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = { args: { open: true } };

/** With the mark an edited entry carries. */
export const Edited: Story = { args: { mark: 'modifié' } };

/** Live: the head folds the form below it. */
export const Interactive: Story = {
  render: (args) => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <CardToggle {...args} open={open} onClick={() => setOpen(!open)} />
        <div hidden={!open}>
          <Field label="Nom"><TextInput defaultValue="Emmanuel Macaron" /></Field>
        </div>
      </>
    );
  },
};
