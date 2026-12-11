import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Applykit',
    permissions: ['storage', 'sidePanel', 'webNavigation', 'scripting', 'tabs'],
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open Applykit' },
    commands: {
      autofill: {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Autofill this page',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
