import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.quadsort.app',
  appName: 'Quadsort',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    url: "http://10.25.95.55:3004/",
    cleartext: true
  },
  ios: {
    contentInset: 'automatic',
    scrollEnabled: false,
  },
  android: {
    allowMixedContent: true,
    zoomEnabled: false,
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#F7F7F5',
    },
    CapacitorSQLite: {
      iosDatabaseLocation: 'Library/CapacitorDatabase',
      iosIsEncryption: false,
      iosBiometric: {
        biometricAuth: false,
      },
      androidIsEncryption: false,
      androidBiometric: {
        biometricAuth: false,
      },
    },
  },
};

export default config;
