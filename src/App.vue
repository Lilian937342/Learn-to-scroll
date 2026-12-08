<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterView, useRouter } from 'vue-router';
import ImportNotificationBar from '@/components/ImportNotificationBar.vue';
import { useScroller } from '@/composables/useScroller';
import { initSample } from '@/services/sandbox';

const router = useRouter();
const transitionName = ref<'nav-forward' | 'nav-back'>('nav-forward');

const unregisterGuard = router.beforeResolve((to, from) => {
  const toDepth = Number(to.meta.depth ?? 0);
  const fromDepth = Number(from.meta.depth ?? 0);
  transitionName.value = toDepth >= fromDepth ? 'nav-forward' : 'nav-back';
});

const scroller = useScroller();

onMounted(() => {
  void (async () => {
    try {
      await initSample();
    } catch (error) {
      console.error('Failed to sync sample deck:', error);
    }

    try {
      await scroller.initSubjects();
    } catch (error) {
      console.error('Failed to initialize subjects:', error);
    }
  })();
});

onBeforeUnmount(() => {
  unregisterGuard();
});
</script>

<template>
  <RouterView v-slot="{ Component }">
    <Transition :name="transitionName" mode="out-in">
      <component :is="Component" />
    </Transition>
  </RouterView>
  <ImportNotificationBar />
</template>