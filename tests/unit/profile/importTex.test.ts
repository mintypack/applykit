import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildImportPrompt, importProfileFromTex } from '../../../src/lib/profile/importTex';
import { chatJson } from '../../../src/lib/llm/client';
import { DEFAULT_SETTINGS } from '../../../src/lib/storage/settings';

vi.mock('../../../src/lib/llm/client', () => ({ chatJson: vi.fn() }));

describe('buildImportPrompt', () => {
  it('includes the tex text', () => {
    const messages = buildImportPrompt('\\section{Experience} Acme Corp');
    expect(messages.some((m) => m.content.includes('\\section{Experience} Acme Corp'))).toBe(true);
  });
});

describe('importProfileFromTex', () => {
  beforeEach(() => vi.mocked(chatJson).mockReset());

  it('validates the model output', async () => {
    vi.mocked(chatJson).mockResolvedValue({
      firstName: 'Zoe',
      foo: 'dropped',
      skills: ['Python', 3, 'SQL'],
      work: [
        { company: 'Acme', title: 'Dev', start: '2020-01', end: null },
        { title: 'No company', start: '2019-01', end: '2019-12' },
      ],
      education: [{ degree: 'BS' }, { school: 'State U', degree: 'BS', gpa: 3.9 }],
    });
    const result = await importProfileFromTex(DEFAULT_SETTINGS, 'tex');
    expect(result.work).toHaveLength(1);
    expect(result.work?.[0]?.end).toBeNull();
    expect(result.work?.[0]?.location).toBe('');
    expect(result.education).toEqual([
      { school: 'State U', degree: 'BS', field: '', start: '', end: null, gpa: '' },
    ]);
    expect(result.skills).toEqual(['Python', 'SQL']);
    expect(result.firstName).toBe('Zoe');
    expect('foo' in result).toBe(false);
  });

  it('import empties a bad date', async () => {
    vi.mocked(chatJson).mockResolvedValue({
      work: [{ company: 'Acme', title: 'Dev', start: 'Jan 2020', end: '2021' }],
      education: [{ school: 'State U', start: '2016-13', end: 'Present' }],
    });
    const result = await importProfileFromTex(DEFAULT_SETTINGS, 'tex');
    expect(result.work?.[0]).toMatchObject({ start: '', end: '' });
    expect(result.education?.[0]).toMatchObject({ start: '', end: null });
  });

  it('rejects non-object output', async () => {
    vi.mocked(chatJson).mockResolvedValue(['nope']);
    await expect(importProfileFromTex(DEFAULT_SETTINGS, 'tex')).rejects.toThrow();
  });
});
