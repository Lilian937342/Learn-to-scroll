import {db} from "@/db/client.ts";
import {gt} from "drizzle-orm"
import {AlgorithmBridge} from "@/services/workerBridge.ts";

export type SubjectAlgo = {
    id: string

    // Algo params
    sessionDurationMs: number
    timeProportion: number
    sessionProportion: number
    lambda: number

    // State
    totalTime: number
    totalSession: number
    currentDebt: number

    urgency?: number

    bridge?: AlgorithmBridge
}

export class ScrollerAlgorithm {
    pool: SubjectAlgo[] = []
    totalSessions: number = 0
    totalTime: number = 0

    currentSession: {id: string, date: number} | null = null


    get currentSubject() {
        return this.pool.find(s => s.id === this.currentSession?.id) || null
    }

    async startSession() {
        if(this.currentSession) return
        await this.update()

        const current = this.pool.sort((a, b) => b.currentDebt - a.currentDebt)[0]
        this.currentSession = {id: current.id, date: Date.now()}
    }

    endSession() {
        if(this.currentSubject) {
            const duration = Date.now() - this.currentSession!.date
            this.currentSubject.totalTime += duration
            this.currentSubject.totalSession += 1
            this.totalTime += duration
            this.totalSessions += 1
            this.currentSession = null
        }
    }

    constructor(pool: SubjectAlgo[]) {
        this.pool = pool
    }

    async loadFromDb() {
        const subjects = await db.query.subjects.findMany({
            where: {
                excluded: 0
            },
            with: {
                sessions: true
            }
        })
        subjects.forEach(s => {
            this.pool.push({
                ...s,
                totalTime: s.sessions.reduce((acc, s) => acc + s.durationMs, 0),
                totalSession: s.sessions.length,
                currentDebt: 0
            })
        })
        this.totalTime = this.pool.reduce((acc, s) => acc + s.totalTime, 0)
        this.totalSessions = this.pool.reduce((acc, s) => acc + s.totalSession, 0)
    }

    async getUrgency() {
        for (const sub of this.pool) {
            sub.urgency = await sub.bridge?.getUrgencyCoeff()
        }
    }

    async update() {
        await this.getUrgency()
        this.computeDebts()
    }

    computeDebts() {
        for (const subject of this.pool) {
            const timeProportion = subject.totalTime / this.totalTime
            const sessionProportion = subject.totalSession / this.totalSessions

            const timeDeficit = subject.timeProportion - timeProportion
            const sessionDeficit = subject.sessionProportion - sessionProportion

            subject.currentDebt = (subject.lambda * timeDeficit + (1 - subject.lambda) * sessionDeficit) * (subject.urgency || 1)
        }
    }

    registerSession(id: string, duration: number) {
        const target = this.pool.find(s => s.id === id)
        if (target) {
            target.totalTime += duration
            target.totalSession += 1
            this.totalTime += duration
            this.totalSessions += 1
            this.computeDebts()
        }
    }
}