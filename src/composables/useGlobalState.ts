import {ref} from "vue";
import {db} from "@/db/client.ts";
import {Directory, Filesystem} from "@capacitor/filesystem";
import {Card, AlgorithmBridge, WorkerRequests} from "@/services/workerBridge.ts";
import {LocalDatabase} from "@/services/localDatabase.ts";
import {Capacitor} from "@capacitor/core";
import {generateBlob} from "@/services/iframeLoader.ts";
import {ScrollerAlgorithm, SubjectAlgo} from "@/services/ScrollAlgo.ts";
import {requestHandler} from "@/composables/useWorkerRequests.ts";

export class CardBridge {
    card: Card
    bridge: AlgorithmBridge
    frame: HTMLIFrameElement | null = null
    id: string

    constructor(card: Card, bridge: AlgorithmBridge) {
        this.card = card
        this.bridge = bridge
        this.id = Math.random().toLocaleString().substring(2, 7)
    }

    async review(dir: string) {
        await this.bridge.reviewCard(this.card, dir)
    }

    async handleMessage(action: string, payload: Object) {

    }

    attachIframe(iframe: HTMLIFrameElement) {
        this.frame = iframe
        iframe.contentWindow?.postMessage({
            action: "state",
            payload: {
                cardId: this.id
            }
        })
    }
}

const queue = ref<CardBridge[]>([])
const cards = ref<CardBridge[]>([])
const algorithm = ref<ScrollerAlgorithm | null>(null)
const workers = ref<Record<string, AlgorithmBridge>>({})
const iframeUrl = ref<string | null>(null)
const ready = ref<boolean>(false)


const validateMessage = (msg: any) => {
    if (typeof msg !== "object") return null;
    let m = msg as Object
    if (!(m.hasOwnProperty("action") && m.hasOwnProperty("payload"))) return null
    return {...m} as { action: string, payload: Object } & Object
}

export const messageHandler = (e: MessageEvent<any>) => {
    const msg = validateMessage(e.data)
    console.log("Main receiver", e)
    if (!msg) return
    const {action, payload} = msg
    if (action === "response" && msg.hasOwnProperty("requestId")) {
        console.log("errer", msg["error"])
        if (msg["error"]) {
            requestHandler.handle(msg["requestId"], msg["error"], true)
        } else {
            requestHandler.handle(msg["requestId"], payload, false)
        }
    }
    if (msg.hasOwnProperty("bridge")) {
        const {bridge} = msg
        const targetBridge = workers.value[bridge]
        if (!targetBridge) return
        targetBridge.handleMessage(action, payload)
    } else if (msg.hasOwnProperty("card")) {
        const {card,} = msg
        const targetCard = cards.value.find(c => c.id === card)
        if (targetCard) {
            targetCard.handleMessage(action, payload)
        }
    }
}
export function useGlobalState() {

    async function initSubjects() {
        const subjects = await db.query.subjects.findMany({
            where: {excluded: 0},
            with: {sessions: true}
        })
        const algoCandidates: SubjectAlgo[] = []
        for (const subject of subjects) {
            // Find files at root

            const files = await Filesystem.readdir({
                directory: Directory.Data,
                path: subject.root
            })
            const algorithmFile = files.files.find(f => f.name === "algorithm.js")
            if (!algorithmFile) continue
            console.log(files, subject.root)
            const algorithmContent = await Filesystem.readFile({
                directory: Directory.Data,
                path: subject.root + "algorithm.js",
            })

            let blob = new Blob([algorithmContent.data])
            const worker = new Worker(URL.createObjectURL(blob))

            const db = new LocalDatabase({directory: Directory.Data, path: subject.root + "database.sqlite"})
            await db.load()
            const bridge = new AlgorithmBridge(worker, db)
            bridge.rootPath = subject.root
            workers.value[subject.id] = bridge
            algoCandidates.push({
                ...subject,
                totalTime: subject.sessions.reduce((acc, s) => acc + s.durationMs, 0),
                totalSession: subject.sessions.length,
                currentDebt: 0,
                bridge
            })
        }

        window.addEventListener("message", messageHandler)
        algorithm.value = new ScrollerAlgorithm(algoCandidates)
        ready.value = true
    }

    async function updateQueue() {
        if (!algorithm.value || !algorithm.value.currentSubject) return
        const currentQueue = await algorithm.value.currentSubject.bridge?.getQueue()
        if (currentQueue) {
            queue.value = currentQueue
        }
    }

    return {
        queue,
        initSubjects,
        iframeUrl,
        algorithm,
        ready,
        updateQueue
    }
}