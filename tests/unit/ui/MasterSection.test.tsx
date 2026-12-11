import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getMaster, saveMaster } from '../../../src/lib/storage/master';
import { addResume } from '../../../src/lib/storage/resumes';
import { MasterSection } from '../../../src/ui/MasterSection';

const TEX = String.raw`\begin{document}
\section{Skills}
\resumeItem{Wrote 7 parsers}
\end{document}`;

async function wipeResumes() {
  const dbs = await indexedDB.databases();
  await Promise.all(
    dbs.map((db) => new Promise((resolve) => Object.assign(indexedDB.deleteDatabase(db.name ?? ''), { onsuccess: resolve, onerror: resolve }))),
  );
}

describe('MasterSection', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await wipeResumes();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('saves after typing stops', async () => {
    render(<MasterSection />);
    const box = await screen.findByLabelText('Master');
    vi.useFakeTimers();
    fireEvent.change(box, { target: { value: 'I built things' } });
    await act(() => vi.advanceTimersByTimeAsync(799));
    expect((await getMaster()).text).toBe('');
    await act(() => vi.advanceTimersByTimeAsync(2));
    expect((await getMaster()).text).toBe('I built things');
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText('14 characters')).toBeTruthy();
  });

  it('notes when the master is over 12,000 characters', async () => {
    await saveMaster('x'.repeat(12001));
    render(<MasterSection />);
    expect(await screen.findByText('Drafts read the first 12,000 characters')).toBeTruthy();
  });

  it('Start from .tex shows only when empty', async () => {
    const { unmount } = render(<MasterSection />);
    expect(await screen.findByText('Start from a .tex file')).toBeTruthy();
    unmount();
    await saveMaster('already here');
    render(<MasterSection />);
    await screen.findByLabelText('Master');
    expect(screen.queryByText('Start from a .tex file')).toBeNull();
  });

  it("uses the default resume's tex first", async () => {
    await addResume({ name: 'Main', tex: TEX });
    render(<MasterSection />);
    fireEvent.click(await screen.findByText('Start from a .tex file'));
    const box = (await screen.findByLabelText('Master')) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(box.value).toBe('## Skills\n\n- Wrote 7 parsers'));
    await vi.waitFor(async () => expect((await getMaster()).text).toBe('## Skills\n\n- Wrote 7 parsers'));
    expect(screen.queryByText('Start from a .tex file')).toBeNull();
  });

  it('falls back to a file input when the default resume has no tex', async () => {
    render(<MasterSection />);
    await screen.findByText('Start from a .tex file');
    const input = screen.getByTestId('master-tex-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([TEX], 'r.tex')] } });
    await vi.waitFor(async () => expect((await getMaster()).text).toContain('- Wrote 7 parsers'));
  });

  it('export makes a markdown file', async () => {
    await saveMaster('hello master');
    const create = vi.fn(() => 'blob:fake');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    let downloaded = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = this.download;
    });
    render(<MasterSection />);
    await screen.findByDisplayValue('hello master');
    fireEvent.click(screen.getByText('Export as .md'));
    expect(downloaded).toBe('master.md');
    const blob = (create.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toBe('text/markdown');
    expect(await blob.text()).toBe('hello master');
    expect(revoke).toHaveBeenCalledWith('blob:fake');
  });
});
