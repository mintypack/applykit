import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getSettings } from '../../../src/lib/storage/settings';
import { SettingsTab } from '../../../src/ui/SettingsTab';

describe('SettingsTab', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(cleanup);

  it('renders with defaults', async () => {
    render(<SettingsTab />);
    expect(await screen.findByDisplayValue('https://openrouter.ai/api/v1')).toBeTruthy();
    expect((screen.getByLabelText('Tailoring and cover letters') as HTMLSelectElement).value).toBe('high');
    expect(screen.getByText('Stored on this computer in plain text.')).toBeTruthy();
  });

  it('saves a Default effort as null on blur', async () => {
    render(<SettingsTab />);
    const select = (await screen.findByLabelText('Tailoring and cover letters')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.blur(select);
    await waitFor(async () => expect((await getSettings()).effort.tailoring).toBeNull());
  });

  it('masks the API key', async () => {
    render(<SettingsTab />);
    const input = (await screen.findByLabelText('API key')) as HTMLInputElement;
    expect(input.type).toBe('password');
  });
});
