import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { send } from '../../../src/lib/messaging';
import { EMPTY_PROFILE, getProfile, saveProfile } from '../../../src/lib/storage/profile';
import { ProfileTab } from '../../../src/ui/ProfileTab';

vi.mock('../../../src/lib/messaging', () => ({ send: vi.fn() }));

const work = { company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' };

function pickFile() {
  const input = screen.getByTestId('import-file') as HTMLInputElement;
  const file = new File(['tex'], 'r.tex');
  fireEvent.change(input, { target: { files: [file] } });
}

describe('ProfileTab import', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.mocked(send).mockReset();
  });
  afterEach(cleanup);

  it('keeps a field edited while the import is pending', async () => {
    let finish: (value: unknown) => void = () => {};
    vi.mocked(send).mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    render(<ProfileTab />);
    const email = (await screen.findByLabelText('Email')) as HTMLInputElement;
    pickFile();
    fireEvent.change(email, { target: { value: 'typed@x.co' } });
    finish({ ok: true, profile: { email: 'imported@x.co', firstName: 'Zoe' } });
    await waitFor(async () => expect((await getProfile()).firstName).toBe('Zoe'));
    expect((await getProfile()).email).toBe('typed@x.co');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('typed@x.co');
  });

  it('does not offer Replace for empty arrays and keeps existing work', async () => {
    await saveProfile({ ...EMPTY_PROFILE, work: [work] });
    vi.mocked(send).mockResolvedValue({ ok: true, profile: { firstName: 'Zoe', work: [] } });
    render(<ProfileTab />);
    await screen.findByLabelText('Email');
    pickFile();
    await waitFor(async () => expect((await getProfile()).firstName).toBe('Zoe'));
    expect(screen.queryByText('Replace')).toBeNull();
    expect((await getProfile()).work).toEqual([work]);
  });
});
