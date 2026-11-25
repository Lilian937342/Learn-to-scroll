import { createApp } from 'vue';
import App from './App.vue';
import './index.css';
import { initNativeShell } from '@/services/capacitor';

void initNativeShell();

createApp(App).mount('#app');
