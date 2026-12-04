<script setup lang="ts">
  import {useGlobalState} from "@/composables/useGlobalState.ts";

  const {state, increment} = useGlobalState()
</script>

<template>
  <div class="flex flex-col items-center justify-center h-full gap-4">
    <p>Current state: {{ state }}</p>
    <button @click="increment" class="bg-blue-500 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded">
      Increment
    </button>
  </div>
</template>

<style scoped>

</style>