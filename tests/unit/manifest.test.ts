import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const manifestPath = resolve(process.cwd(), '.output/chrome-mv3/manifest.json');

describe('built manifest', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  it('is manifest v3 with a side panel', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.side_panel.default_path).toBeTruthy();
  });

  it('declares a toolbar action so the icon can open the panel', () => {
    expect(manifest.action).toBeDefined();
    expect(manifest.action.default_title).toBe('Open Applykit');
  });

  it('requests the needed permissions', () => {
    expect(manifest.permissions).toEqual(
      expect.arrayContaining(['sidePanel', 'webNavigation', 'scripting']),
    );
  });

  it('injects the content script into all frames', () => {
    expect(manifest.content_scripts[0].all_frames).toBe(true);
  });

  it('registers the autofill command', () => {
    expect(manifest.commands.autofill.suggested_key.default).toBe('Alt+Shift+F');
  });

  it('allows wasm in extension pages', () => {
    expect(manifest.content_security_policy.extension_pages).toContain("'wasm-unsafe-eval'");
  });

  it('tracker page is built', () => {
    expect(existsSync(resolve(process.cwd(), '.output/chrome-mv3/tracker.html'))).toBe(true);
  });
});
