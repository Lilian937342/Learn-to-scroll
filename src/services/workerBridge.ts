import {LocalDatabase} from "@/services/localDatabase.ts";
import {CardBridge, messageHandler} from "@/composables/useGlobalState.ts";
import {requestHandler} from "@/composables/useWorkerRequests.ts";

export type WorkerRequests<T> = {
    requestId: string
    resolve: (res: T) => void
    reject: (reason?: any) => void
    timeout?: number
}

export type Card = {
    versoPath: string
    data: Object
    state: Object

    endState?: Object
}

export class AlgorithmBridge {
    worker: Worker
    database: LocalDatabase | null = null
    pendingWorkerRequests: WorkerRequests<any>[] = []
    queue: Card[] = []
    rootPath: string | null = null
    id: string

    constructor(worker: Worker, database?: LocalDatabase) {
        this.worker = worker
        if (database)
            this.database = database
        this.id = Math.random().toFixed(4).slice(2, 6) + Date.now().toFixed(0);

        this.init()
    }

    async sendWorkerRequest<T>(action: string, payload: Object, timeout: number = 10000) {
        return await requestHandler.sendRequest(action, payload, this.worker)
        // const requestId = Date.now().toFixed(0) + Math.random().toFixed(4).slice(2, 6);
        // return new Promise<T>((resolve, reject) => {
        //     this.worker.postMessage({
        //         requestId,
        //         payload,
        //         action
        //     })
        //     this.pendingWorkerRequests.push({requestId, resolve, reject})
        //     window.setTimeout(() => {
        //         reject("timeout")
        //         this.pendingWorkerRequests = this.pendingWorkerRequests.filter(r => r.requestId !== requestId)
        //     }, timeout)
        // })
    }

    validateMessage(msg: Object) {
        // @ts-ignore
        return msg.hasOwnProperty("requestId") && msg.hasOwnProperty("payload") && msg.hasOwnProperty("event") && msg["bridge"] === this.id
    }

    handleMessage(action: string, payload: Object) {

    }

    init() {
        this.worker.addEventListener("message", messageHandler)
        // this.worker.addEventListener("message", async (m) => {
        //     const msg = m.data
        //     console.log(msg)
        //
        //     // Type validation
        //     if (typeof msg !== "object" || !this.validateMessage(msg)) return
        //     const {requestId, payload, event} = msg
        //     switch (event) {
        //         case "response":
        //             const request = this.pendingWorkerRequests.find(r => requestId === r.requestId)
        //             if (request) {
        //                 if (msg["error"])
        //                     request.reject(msg["error"])
        //                 else
        //                     request.resolve(payload)
        //             }
        //             break
        //         case "sql":
        //             const {sql, params, method} = payload
        //             const res = await this.database?.execute(sql, params, method)
        //             console.log("LOCAL", res);
        //             this.worker.postMessage({
        //                 requestId, event: "response", payload: res!.rows
        //             })
        //
        //     }
        // })
        this.worker.postMessage({
            action: "state",
            payload: {
                bridgeId: this.id
            }
        })
    }

    async getQueue() {
        const {queue} = await this.sendWorkerRequest<{ queue: Card[] }>("queue", {})

        return queue.map(c => {
            return new CardBridge({...c, versoPath: this.rootPath + c.versoPath}, this)
        })
    }

    async reviewCard(card: Card, dir: string) {
        const res = await this.sendWorkerRequest("review", {card})
    }

    async getUrgencyCoeff() {
        // Urgency coeff : negative = ineligibility / 0-1 = reduce urgency / 1+ = urgent
        const {urgency} = await this.sendWorkerRequest<{ urgency: number }>("urgency", {})
        return urgency || 1
    }

}