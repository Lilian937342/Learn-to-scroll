<script setup lang="ts">
import {useGlobalState} from "@/composables/useGlobalState.ts";
import {ref, watch} from "vue";
import Card from "@/components/Card.vue";

const {iframeUrl, algorithm, ready, updateQueue, queue} = useGlobalState()

watch(ready, async () => {
  if (ready && algorithm.value) {
    console.log("Ready", algorithm.value.pool)
    await algorithm.value!.startSession()
    console.log("Session", algorithm.value.currentSubject)
    await updateQueue()
  }
})

// const iframeRef = ref<HTMLIFrameElement | null>(null);
// watch(iframeRef, (el) => {
//   console.log(el)
// });
// const handleLoad = ()=> {
//   console.log("Sending message", iframeRef.value)
//   setTimeout(()=>{iframeRef.value?.contentWindow?.postMessage({event: "test"}, "*")},2000)
//   onmessage= (e)=>{
//     console.log("Main receive", e)
//   }
//
// }

</script>

<template>
  <div v-if="queue.length > 0">
    <Card  :card="queue[0]"/>
  </div>
  <!--  <iframe-->
  <!--      v-if="iframeUrl"-->
  <!--      ref="iframeRef"-->
  <!--      :src="iframeUrl"-->
  <!--      :title="`local mini-app`"-->
  <!--      sandbox="allow-scripts allow-forms"-->
  <!--      class="h-full w-full border-0 bg-[#F7F7F5]"-->
  <!--      @load="handleLoad"-->
  <!--  />-->
</template>

<style scoped>

</style>