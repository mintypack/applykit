import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addResume, deleteResume, setDefaultResume } from '../../../src/lib/storage/resumes';
import { ResumesSection } from '../../../src/ui/ResumesSection';

vi.mock('../../../src/lib/storage/resumes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/storage/resumes')>();
  return {
    ...actual,
    setDefaultResume: vi.fn(actual.setDefaultResume),
    deleteResume: vi.fn(actual.deleteResume),
  };
});

const NO_TEXT = 'No text found in this PDF. Scoring needs a text PDF or the .tex.';
const CONFIRM = "Delete this resume? This can't be undone.";

function cardOf(name: string): HTMLElement {
  const card = screen.getByText(name).closest('.card');
  if (!(card instanceof HTMLElement)) throw new Error(`no card for ${name}`);
  return card;
}

beforeEach(async () => {
  vi.mocked(setDefaultResume).mockClear();
  vi.mocked(deleteResume).mockClear();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

afterEach(() => {
  cleanup();
});

describe('ResumesSection', () => {
  it('ResumesSection shows the word count or the no-text message', async () => {
    await addResume({ name: 'Wordy', tex: 'x', text: 'one two three' });
    await addResume({ name: 'Blank', text: '' });
    render(<ResumesSection />);
    expect(await screen.findByText('3 words')).toBeTruthy();
    expect(screen.getByText(NO_TEXT)).toBeTruthy();
  });

  it('ResumesSection sets the default', async () => {
    await addResume({ name: 'First', text: 'a' });
    await addResume({ name: 'Second', text: 'b' });
    render(<ResumesSection />);
    await screen.findByText('Second');
    expect(within(cardOf('First')).queryByText('Default')).toBeTruthy();
    fireEvent.click(within(cardOf('Second')).getByText('Set default'));
    await vi.waitFor(() => expect(within(cardOf('Second')).queryByText('Default')).toBeTruthy());
    expect(within(cardOf('First')).queryByText('Default')).toBeNull();
  });

  it('ResumesSection shows a failed set-default', async () => {
    await addResume({ name: 'First', text: 'a' });
    await addResume({ name: 'Second', text: 'b' });
    vi.mocked(setDefaultResume).mockRejectedValueOnce(new Error('boom'));
    render(<ResumesSection />);
    await screen.findByText('Second');
    fireEvent.click(within(cardOf('Second')).getByText('Set default'));
    expect(await screen.findByText("Couldn't set the default: boom")).toBeTruthy();
  });

  it('ResumesSection delete asks first', async () => {
    await addResume({ name: 'Only', text: 'a' });
    render(<ResumesSection />);
    await screen.findByText('Only');
    fireEvent.click(within(cardOf('Only')).getByText('Delete'));
    expect(screen.getByText(CONFIRM)).toBeTruthy();
    expect(deleteResume).not.toHaveBeenCalled();
    fireEvent.click(within(cardOf('Only')).getByText('Cancel'));
    expect(screen.queryByText(CONFIRM)).toBeNull();
    expect(screen.getByText('Only')).toBeTruthy();
    fireEvent.click(within(cardOf('Only')).getByText('Delete'));
    const confirm = screen.getByText(CONFIRM).closest('.confirm') as HTMLElement;
    fireEvent.click(within(confirm).getByText('Delete'));
    await vi.waitFor(() => expect(screen.queryByText('Only')).toBeNull());
    expect(deleteResume).toHaveBeenCalledTimes(1);
  });

  it('ResumesSection shows a failed delete', async () => {
    await addResume({ name: 'Only', text: 'a' });
    vi.mocked(deleteResume).mockRejectedValueOnce(new Error('boom'));
    render(<ResumesSection />);
    await screen.findByText('Only');
    fireEvent.click(within(cardOf('Only')).getByText('Delete'));
    const confirm = screen.getByText(CONFIRM).closest('.confirm') as HTMLElement;
    fireEvent.click(within(confirm).getByText('Delete'));
    expect(await screen.findByText("Couldn't delete the resume: boom")).toBeTruthy();
    expect(screen.getByText('Only')).toBeTruthy();
  });
});
