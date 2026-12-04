import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import {
  Button,
  ChoiceGroup,
  CitationList,
  Dialog,
  Disclosure,
  Field,
  TextInput,
  fieldDescribedBy,
} from '../components/ui';
import type { Citation } from '../types/api';

describe('Button', () => {
  it('is a plain button by default and never submits a form by accident', () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    render(
      <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
        <Button>Weiter</Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Weiter' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('is disabled and busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Beurteilen
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Beurteilen' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Field + TextInput', () => {
  it('links label, hint and error to the input', () => {
    const describedBy = fieldDescribedBy('age', { hint: 'h', error: 'e' });
    render(
      <Field id="age" label="Alter in Jahren" hint="Ganze Jahre" error="Bitte ein Alter von 0 bis 120 eingeben." required>
        <TextInput id="age" invalid aria-describedby={describedBy} />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: /Alter in Jahren/ });
    expect(input).toHaveAttribute('id', 'age');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/Ganze Jahre/);
    expect(input).toHaveAccessibleDescription(/Bitte ein Alter von 0 bis 120 eingeben\./);
    // The required marker is spoken, not only shown as "*".
    expect(screen.getByText(`(${i18n.t('common.required')})`, { exact: false })).toBeInTheDocument();
  });

  it('describes nothing when there is no hint or error', () => {
    expect(fieldDescribedBy('x', {})).toBeUndefined();
    expect(fieldDescribedBy('x', { hint: 'h' })).toBe('x-hint');
    expect(fieldDescribedBy('x', { error: 'e' })).toBe('x-error');
  });

  it('is not marked invalid without an error', () => {
    render(
      <Field id="canton" label="Kanton">
        <TextInput id="canton" />
      </Field>,
    );
    expect(screen.getByRole('textbox', { name: 'Kanton' })).not.toHaveAttribute('aria-invalid');
  });
});

describe('ChoiceGroup', () => {
  const options = [
    { value: 'yes', label: 'Ja' },
    { value: 'no', label: 'Nein' },
    { value: 'unknown', label: 'Unbekannt' },
  ];

  function Controlled({ onChange }: { onChange?: (v: string) => void }) {
    const [value, setValue] = useState('unknown');
    return (
      <ChoiceGroup
        name="pregnant"
        legend="Schwanger"
        options={options}
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
      />
    );
  }

  it('is a labelled radio group', () => {
    render(<Controlled />);
    expect(screen.getByRole('group', { name: 'Schwanger' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Unbekannt' })).toBeChecked();
  });

  it('works with the keyboard alone', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <button type="button">vorher</button>
        <Controlled onChange={onChange} />
      </>,
    );
    screen.getByRole('button', { name: 'vorher' }).focus();
    await user.tab();
    expect(screen.getByRole('radio', { name: 'Unbekannt' })).toHaveFocus();

    // Arrow keys move the selection within the group (native radio behaviour).
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('radio', { name: 'Nein' })).toBeChecked();
    expect(onChange).toHaveBeenLastCalledWith('no');

    // Space selects the focused option.
    screen.getByRole('radio', { name: 'Ja' }).focus();
    await user.keyboard(' ');
    expect(screen.getByRole('radio', { name: 'Ja' })).toBeChecked();
    expect(onChange).toHaveBeenLastCalledWith('yes');
  });

  it('marks every radio invalid and describes the error', () => {
    render(<ChoiceGroup name="x" legend="Frage" options={options} value="" onChange={() => {}} error="Bitte wählen." />);
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-invalid', 'true');
      expect(radio).toHaveAccessibleDescription(/Bitte wählen\./);
    }
  });
});

describe('Dialog', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Beurteilung löschen
        </button>
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          title="Beurteilung löschen?"
          description="Alle Angaben werden entfernt."
          footer={
            <button type="button" onClick={() => setOpen(false)}>
              Abbrechen
            </button>
          }
        />
      </>
    );
  }

  function dialogEl() {
    // Closed <dialog> elements are hidden from the accessibility tree in browsers but not always in jsdom.
    return document.querySelector('dialog')!;
  }

  it('opens with a title and description', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(dialogEl()).not.toHaveAttribute('open');
    await user.click(screen.getByRole('button', { name: 'Beurteilung löschen' }));
    expect(dialogEl()).toHaveAttribute('open');
    expect(dialogEl()).toHaveAccessibleName('Beurteilung löschen?');
    expect(dialogEl()).toHaveAccessibleDescription('Alle Angaben werden entfernt.');
  });

  it('closes on Esc and returns focus to the button that opened it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Beurteilung löschen' });
    await user.click(opener);
    expect(dialogEl()).toHaveAttribute('open');
    // Browsers fire `cancel` on Esc for a modal dialog.
    fireEvent(dialogEl(), new Event('cancel', { cancelable: true }));
    expect(dialogEl()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
  });

  it('closes from the close button and the footer', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Beurteilung löschen' });

    await user.click(opener);
    await user.click(screen.getByRole('button', { name: i18n.t('common.close') }));
    expect(dialogEl()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();

    await user.click(opener);
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(dialogEl()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
  });
});

describe('Disclosure', () => {
  it('toggles aria-expanded, the label and the content', async () => {
    const user = userEvent.setup();
    render(
      <Disclosure id="calc" showLabel="Berechnung anzeigen" hideLabel="Berechnung ausblenden">
        <p>Letzte Dosis + 1 Jahr</p>
      </Disclosure>,
    );
    const toggle = screen.getByRole('button', { name: 'Berechnung anzeigen' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'calc-content');
    expect(screen.getByText('Letzte Dosis + 1 Jahr')).not.toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Berechnung ausblenden');
    expect(screen.getByText('Letzte Dosis + 1 Jahr')).toBeVisible();
    expect(document.getElementById('calc-content')).toContainElement(screen.getByText('Letzte Dosis + 1 Jahr'));

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('CitationList', () => {
  const base: Omit<Citation, 'doc_id' | 'url'> = {
    title: 'Synthetic placeholder document',
    version: '2026',
    page: 4,
    section: '2.1',
    quote: 'Synthetic placeholder quote.',
  };

  it('links only http(s) URLs, opening safely in a new tab', () => {
    const citations: Citation[] = [
      { ...base, doc_id: 'web', url: 'https://example.org/doc.pdf' },
      { ...base, doc_id: 'plain-http', url: 'http://example.org/doc.pdf' },
      { ...base, doc_id: 'script', url: 'javascript:alert(1)' },
      { ...base, doc_id: 'data', url: 'data:text/html,<b>x</b>' },
      { ...base, doc_id: 'relative', url: '/etc/passwd' },
      { ...base, doc_id: 'none' },
    ];
    render(<CitationList citations={citations} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.org/doc.pdf', 'http://example.org/doc.pdf']);
    for (const a of links) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
      expect(a.getAttribute('rel')).toContain('noreferrer');
      expect(a).toHaveAccessibleName(`${i18n.t('citation.open')} ${i18n.t('citation.openExternal')}`);
    }
  });

  it('shows the document, version, page, section and quote', () => {
    render(<CitationList citations={[{ ...base, doc_id: 'doc-a' }]} />);
    expect(screen.getByText(/doc-a/)).toBeInTheDocument();
    expect(screen.getByText(i18n.t('citation.page', { page: 4 }), { exact: false })).toBeInTheDocument();
    expect(screen.getByText(i18n.t('citation.section', { section: '2.1' }), { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Synthetic placeholder quote.', { exact: false })).toBeInTheDocument();
  });
});
