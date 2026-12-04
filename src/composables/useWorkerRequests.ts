import {WorkerRequests} from "@/services/workerBridge.ts";

class SubProcessRequestHandler {
    requests: WorkerRequests<any>[] = []

    handle(id: string, payload: Object, error: boolean) {
        const request = this.requests.find(r=>r.requestId === id)
        if(error) {
            console.log("Error when", request)
            request?.reject(payload)
        } else {
            request?.resolve(payload)
        }
        if(request?.timeout) {
            clearTimeout(request.timeout)
        }
        this.requests = this.requests.filter(r=>r.requestId !== id)
    }

    async sendRequest<T>(action: string,payload: Object, target: Worker | Window, timeout: number = 10000) {
        const id = Math.random().toLocaleString().substring(2, 7) + Date.now().toString()
        return await new Promise<T>((resolve, reject)=> {
            this.requests.push({requestId: id, resolve, reject, timeout: window.setTimeout(()=> {
                    this.handle(id, {error: "Timeout"}, true)
                }, timeout)})
            target.postMessage({
                action, payload, requestId: id
            })

        })
    }
}

export const requestHandler = new SubProcessRequestHandler()