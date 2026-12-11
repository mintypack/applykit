import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { send } from '../../../src/lib/messaging';
import { saveMaster } from '../../../src/lib/storage/master';
import { EMPTY_PROFILE, getProfile, saveProfile } from '../../../src/lib/storage/profile';
import { addResume } from '../../../src/lib/storage/resumes';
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

describe('ProfileTab demographics', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('offers standard choices and saves the pick', async () => {
    render(<ProfileTab />);
    const gender = (await screen.findByLabelText('Gender')) as HTMLSelectElement;
    expect(gender.tagName).toBe('SELECT');
    const veteran = screen.getByLabelText('Veteran status') as HTMLSelectElement;
    expect([...veteran.options].map((o) => o.text)).toContain('I am not a protected veteran');
    fireEvent.change(gender, { target: { value: 'Female' } });
    await waitFor(async () => expect((await getProfile()).eeo.gender).toBe('Female'));
  });

  it('keeps a stored value that is not one of the choices', async () => {
    await saveProfile({ ...EMPTY_PROFILE, eeo: { ...EMPTY_PROFILE.eeo, race: 'Asian American' } });
    render(<ProfileTab />);
    await waitFor(() => expect((screen.getByLabelText('Race') as HTMLSelectElement).value).toBe('Asian American'));
  });
});

describe('ProfileTab sponsorship', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('saves the future option', async () => {
    render(<ProfileTab />);
    const select = (await screen.findByLabelText('Sponsorship')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      'Not set',
      'No, never',
      'Yes, I need it now',
      'Not now, but in the future (OPT, STEM OPT)',
    ]);
    fireEvent.change(select, { target: { value: 'future' } });
    await waitFor(async () => expect((await getProfile()).workAuth.sponsorship).toBe('future'));
  });
});

describe('ProfileTab dates', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('rejects a date that is not YYYY-MM', async () => {
    await saveProfile({ ...EMPTY_PROFILE, work: [work] });
    render(<ProfileTab />);
    const [start] = (await screen.findAllByLabelText('Start')) as HTMLInputElement[];
    if (!start) throw new Error('no Start field');
    fireEvent.change(start, { target: { value: '01/2020' } });
    fireEvent.blur(start);
    expect(screen.getByText('Use YYYY-MM, like 2024-06')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await getProfile()).work[0]?.start).toBe('2020-01');

    fireEvent.change(start, { target: { value: '2021-06' } });
    fireEvent.blur(start);
    expect(screen.queryByText('Use YYYY-MM, like 2024-06')).toBeNull();
    await waitFor(async () => expect((await getProfile()).work[0]?.start).toBe('2021-06'));
  });
});

describe('ProfileTab carryover', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('applykit');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
  afterEach(cleanup);

  it('an empty end date saves as Present', async () => {
    await saveProfile({ ...EMPTY_PROFILE, work: [{ ...work, end: '2021-05' }] });
    render(<ProfileTab />);
    const [end] = (await screen.findAllByLabelText('End (empty is Present)')) as HTMLInputElement[];
    if (!end) throw new Error('no End field');
    expect(end.value).toBe('2021-05');
    fireEvent.change(end, { target: { value: '' } });
    fireEvent.blur(end);
    await waitFor(async () => expect((await getProfile()).work[0]?.end).toBeNull());
  });

  it('ProfileTab lists resumes and the master', async () => {
    await addResume({ name: 'Backend resume', text: 'one two' });
    await saveMaster('Everything I have built');
    render(<ProfileTab />);
    expect(await screen.findByText('Backend resume')).toBeTruthy();
    expect(await screen.findByDisplayValue('Everything I have built')).toBeTruthy();
  });
});

describe('ProfileTab restore', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('a restore replaces the profile on screen', async () => {
    await saveProfile({ ...EMPTY_PROFILE, email: 'old@x.co', skills: ['Go'] });
    render(<ProfileTab />);
    const email = (await screen.findByDisplayValue('old@x.co')) as HTMLInputElement;
    await fakeBrowser.storage.local.set({ profile: { ...EMPTY_PROFILE, email: 'restored@x.co', skills: ['Rust', 'SQL'] } });
    await waitFor(() => expect(email.value).toBe('restored@x.co'));
    expect(screen.getByDisplayValue('Rust, SQL')).toBeTruthy();
    fireEvent.focus(email);
    fireEvent.blur(email);
    fireEvent.blur(screen.getByLabelText('Skills, comma separated'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await getProfile()).email).toBe('restored@x.co');
    expect((await getProfile()).skills).toEqual(['Rust', 'SQL']);
  });
});
