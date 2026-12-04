import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import DeckView from '@/views/DeckView.vue';
import DecksView from '@/views/DecksView.vue';
import SettingsView from '@/views/SettingsView.vue';
import TestView from '@/views/TestView.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'deck',
    component: DeckView,
    meta: {
      title: 'Quadsort',
      depth: 0,
    },
  },
  {
    path: '/decks',
    name: 'decks',
    component: DecksView,
    meta: {
      title: 'Decks · Quadsort',
      depth: 1,
    },
  },
  {
    path: '/settings',
    name: 'settings',
    component: SettingsView,
    meta: {
      title: 'Settings · Quadsort',
      depth: 1,
    },
  },
  {
    path: '/test',
    name: 'test',
    component: TestView,
    meta: {
      title: 'Test · Quadsort',
      depth: 1,
    },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: { name: 'deck' },
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) {
      return savedPosition;
    }
    return { top: 0 };
  },
});

router.afterEach((to) => {
  if (typeof document !== 'undefined' && typeof to.meta.title === 'string') {
    document.title = to.meta.title;
  }
});
