import { createApp } from 'vue';
import App from './App.vue';
import './index.css';
import { hydrateDeckFromDb } from '@/composables/useInfiniteDeck';
import { hydrateSettingsFromDb } from '@/composables/useSettings';
import { hydrateSubjectsFromDb } from '@/composables/useSubjects';
import { initDatabase } from '@/db/client';
import { router } from '@/router';
import { initNativeShell } from '@/services/capacitor';
import { initNavigationHandler } from '@/services/navigation';

async function bootstrap() {
  void initNativeShell();
  void initNavigationHandler(router);

  try {
    await initDatabase();
    await Promise.all([
      hydrateSettingsFromDb(),
      hydrateDeckFromDb(),
      hydrateSubjectsFromDb(),
    ]);
  } catch {
    // Hydrate deck fallback so the UI still launches if SQLite fails.
    await hydrateDeckFromDb();
  }

  createApp(App).use(router).mount('#app');
}

void bootstrap();
