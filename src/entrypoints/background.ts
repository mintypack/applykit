import { importProfileFromTex } from '@/lib/profile/importTex';
import { listen } from '@/lib/messaging';
import { testConnection } from '@/lib/llm/client';
import { getSettings } from '@/lib/storage/settings';

export default defineBackground(() => {
  void browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  listen({
    'llm:test': async () => testConnection(await getSettings()),
    'profile:importTex': async ({ tex }) => {
      try {
        return { ok: true, profile: await importProfileFromTex(await getSettings(), tex) };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  });
});
