<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { RouterView, useRouter } from 'vue-router';

const router = useRouter();
const transitionName = ref<'nav-forward' | 'nav-back'>('nav-forward');

const unregisterGuard = router.beforeResolve((to, from) => {
  const toDepth = Number(to.meta.depth ?? 0);
  const fromDepth = Number(from.meta.depth ?? 0);
  transitionName.value = toDepth >= fromDepth ? 'nav-forward' : 'nav-back';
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
</template>
