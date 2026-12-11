import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addResume,
  deleteResume,
  getDefaultResume,
  getResumePdf,
  getResumePdfWire,
  listResumes,
  setDefaultResume,
  setResumeText,
} from '../../../src/lib/storage/resumes';

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe('resume store', () => {
  it('first resume is default', async () => {
    const a = await addResume({ name: 'A' });
    const b = await addResume({ name: 'B' });
    expect(a.isDefault).toBe(true);
    expect(b.isDefault).toBe(false);
    expect((await getDefaultResume())?.id).toBe(a.id);
  });

  it('setDefaultResume leaves exactly one default', async () => {
    const a = await addResume({ name: 'A' });
    const b = await addResume({ name: 'B' });
    await setDefaultResume(b.id);
    const all = await listResumes();
    expect(all.filter((r) => r.isDefault).map((r) => r.id)).toEqual([b.id]);
    expect(all[0]?.id).toBe(b.id);
    expect(all.map((r) => r.id)).toContain(a.id);
  });

  it('deleting default promotes another', async () => {
    const a = await addResume({ name: 'A' });
    const b = await addResume({ name: 'B' });
    await deleteResume(a.id);
    const all = await listResumes();
    expect(all).toHaveLength(1);
    expect(all[0]?.id).toBe(b.id);
    expect(all[0]?.isDefault).toBe(true);
  });

  it('pdf round trips bytes', async () => {
    const bytes = new Uint8Array([1, 2, 255]);
    const r = await addResume({
      name: 'A',
      pdf: { name: 'a.pdf', type: 'application/pdf', bytes: bytes.buffer },
    });
    expect(r.pdfName).toBe('a.pdf');
    const wire = await getResumePdfWire(r.id);
    expect(wire?.type).toBe('application/pdf');
    expect(wire?.name).toBe('a.pdf');
    const decoded = Uint8Array.from(atob(wire?.base64 ?? ''), (c) => c.charCodeAt(0));
    expect([...decoded]).toEqual([1, 2, 255]);
  });

  it('large pdf encodes without overflowing the stack', async () => {
    const bytes = new Uint8Array(3_000_000).fill(7);
    const r = await addResume({
      name: 'big',
      pdf: { name: 'big.pdf', type: 'application/pdf', bytes: bytes.buffer },
    });
    const wire = await getResumePdfWire(r.id);
    expect(atob(wire?.base64 ?? '')).toHaveLength(3_000_000);
  });

  it('resume without pdf gives null wire', async () => {
    const r = await addResume({ name: 'A', tex: '\\documentclass{article}' });
    expect(r.pdfName).toBeNull();
    expect(r.tex).toBe('\\documentclass{article}');
    expect(await getResumePdfWire(r.id)).toBeNull();
  });

  it('deleting a resume deletes its pdf', async () => {
    const r = await addResume({
      name: 'A',
      pdf: { name: 'a.pdf', type: 'application/pdf', bytes: new Uint8Array([1]).buffer },
    });
    await deleteResume(r.id);
    expect(await getResumePdfWire(r.id)).toBeNull();
    expect(await getDefaultResume()).toBeNull();
  });

  it('setDefaultResume with unknown id keeps the current default', async () => {
    const a = await addResume({ name: 'A' });
    await addResume({ name: 'B' });
    await setDefaultResume('missing');
    expect((await getDefaultResume())?.id).toBe(a.id);
  });

  it('deleting a non-default resume leaves the default unchanged', async () => {
    const a = await addResume({ name: 'A' });
    const b = await addResume({ name: 'B' });
    await deleteResume(b.id);
    expect((await getDefaultResume())?.id).toBe(a.id);
    expect(await listResumes()).toHaveLength(1);
  });

  it('deleting an unknown id is a no-op', async () => {
    const a = await addResume({ name: 'A' });
    await deleteResume('missing');
    expect((await getDefaultResume())?.id).toBe(a.id);
    expect(await listResumes()).toHaveLength(1);
  });

  it('resumes storage keeps text and bytes', async () => {
    const plain = await addResume({ name: 'A', tex: 'x', text: 'one two' });
    expect((await listResumes()).find((r) => r.id === plain.id)?.text).toBe('one two');
    await setResumeText(plain.id, 'new text');
    expect((await listResumes()).find((r) => r.id === plain.id)?.text).toBe('new text');
    expect(await getResumePdf(plain.id)).toBeNull();
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const withPdf = await addResume({ name: 'B', pdf: { name: 'b.pdf', type: 'application/pdf', bytes } });
    const pdf = await getResumePdf(withPdf.id);
    expect(pdf?.bytes.byteLength).toBe(4);
    expect([...new Uint8Array(pdf!.bytes)]).toEqual([1, 2, 3, 4]);
  });
});
