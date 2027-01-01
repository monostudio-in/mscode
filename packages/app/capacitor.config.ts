import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.editor.monostudio',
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
