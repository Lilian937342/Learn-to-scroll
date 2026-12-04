<script setup lang="ts">
import {Card} from "@/services/workerBridge.ts";
import {onBeforeUnmount, onMounted, ref, watch} from 'vue';
import {CardBridge, useGlobalState} from "@/composables/useGlobalState.ts";
import {generateBlob} from "@/services/iframeLoader.ts";
import {Directory} from "@capacitor/filesystem";

const props = defineProps<{
  card: CardBridge;
}>();
const {queue} = useGlobalState();
const iframeUrl = ref<string | null>(null);
onMounted(async ()=> {
  console.log("Loading iframe for", props.card)
  iframeUrl.value = URL.createObjectURL(await generateBlob({directory: Directory.Data, path: props.card.card.versoPath}));
})
const iframeRef= ref<HTMLIFrameElement|null>()
const loadIframe = ()=> {
  iframeRef.value?.contentWindow?.postMessage({
    test: 1
  })


  console.log("Iframe loaded", iframeRef.value)
  window.addEventListener("message", (e)=> {
    console.log("Received", e, e.source)
  })
}
watch(iframeRef, ()=> {
  if(iframeRef.value) {
    props.card.attachIframe(iframeRef.value)
  }
})
</script>

<template>
  <div v-if="iframeUrl">
    <iframe :src="iframeUrl" width="100%" height="100%" @load="loadIframe" ref="iframeRef" id="test"></iframe>
  </div>
</template>

<style scoped>

</style>