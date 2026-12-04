<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue';
import { RouterView, useRouter } from 'vue-router';
import {initSample} from "@/services/sandbox.ts";
import {useGlobalState} from "@/composables/useGlobalState.ts";
import * as clearCache from "capacitor-clear-cache";
const router = useRouter();
const transitionName = ref<'nav-forward' | 'nav-back'>('nav-forward');

const unregisterGuard = router.beforeResolve((to, from) => {
  const toDepth = Number(to.meta.depth ?? 0);
  const fromDepth = Number(from.meta.depth ?? 0);
  transitionName.value = toDepth >= fromDepth ? 'nav-forward' : 'nav-back';
});

const algoState = useGlobalState()
onMounted(()=> {
  initSample().then(()=> {
    void algoState.initSubjects().catch((error) => {
      console.error('Failed to initialize subjects', error);
    })
  })
  clearCache.ClearCache.clear().then(()=> {
    console.log("CLEARED")
  })
})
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