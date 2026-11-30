import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.editor.mscode',
  appName: 'ms-code-editor',
  webDir: 'dist',
  plugins: {
    SystemBars: {
      insetsHandling: 'disable',
      style: 'DARK',
      hidden: false,
    },
  },
};

export default config;
