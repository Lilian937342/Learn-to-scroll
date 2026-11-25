import { createApp } from 'vue';
import App from './App.vue';
import './index.css';
import { router } from '@/router';
import { initNativeShell } from '@/services/capacitor';
import { initNavigationHandler } from '@/services/navigation';

void initNativeShell();
void initNavigationHandler(router);

createApp(App).use(router).mount('#app');
