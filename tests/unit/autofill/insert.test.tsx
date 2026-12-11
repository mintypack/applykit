import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { prepareFrame } from '../../../src/lib/autofill/frame';
import { insertIntoField } from '../../../src/lib/autofill/insert';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('insertIntoField', () => {
  it('insert fills a React textarea', async () => {
    function Controlled() {
      const [text, setText] = useState('');
      return (
        <>
          <label htmlFor="why">Why us?</label>
          <textarea id="why" value={text} onChange={(e) => setText(e.target.value)} />
          <output data-testid="state">{text}</output>
        </>
      );
    }
    render(<Controlled />);
    const prepared = await prepareFrame({
      profile: EMPTY_PROFILE,
      resumeId: null,
      getResume: async () => null,
      scanOptions: { checkGeometry: false },
    });
    const id = prepared.pending[0]?.id ?? '';
    expect(id).not.toBe('');
    await act(async () => {
      expect(await insertIntoField(id, 'Because payments.')).toEqual({ ok: true });
    });
    expect(screen.getByTestId('state').textContent).toBe('Because payments.');
  });

  it('a field removed from the page since the run is not found and keeps its text', async () => {
    document.body.innerHTML = '<label for="why">Why us?</label><textarea id="why"></textarea>';
    const prepared = await prepareFrame({
      profile: EMPTY_PROFILE,
      resumeId: null,
      getResume: async () => null,
      scanOptions: { checkGeometry: false },
    });
    const id = prepared.pending[0]?.id ?? '';
    expect(id).not.toBe('');
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    textarea.remove();
    expect(await insertIntoField(id, 'Because payments.')).toEqual({ ok: false, reason: 'Field not found, run autofill again' });
    expect(textarea.value).toBe('');
  });

  it('an unknown id reports the field as not found', async () => {
    expect(await insertIntoField('af-nope', 'x')).toEqual({ ok: false, reason: 'Field not found, run autofill again' });
  });
});
