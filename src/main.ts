import { createApp } from 'vue';
import App from './App.vue';
import './index.css';
import { hydrateSettingsFromPreferences } from '@/composables/useSettings';
import { initDatabase } from '@/db/client';
import { router } from '@/router';
import { initNativeShell } from '@/services/capacitor';
import { ensureDataServiceWorkerReady } from '@/services/dataServiceWorker';
import { initNavigationHandler } from '@/services/navigation';
import { hydrateThemeStylesheetFromPreferences } from '@/services/themeStylesheet';
import { hydrateVolumeStateFromPreferences } from '@/services/volumeState';

async function bootstrap() {
  void initNativeShell();
  void initNavigationHandler(router);
  void ensureDataServiceWorkerReady();

  await Promise.all([
    hydrateSettingsFromPreferences(),
    hydrateThemeStylesheetFromPreferences(),
    hydrateVolumeStateFromPreferences(),
    initDatabase().catch((error) => {
      console.error('[bootstrap] Database initialization warning:', error);
    }),
  ]);

  createApp(App).use(router).mount('#app');
}

void bootstrap();
