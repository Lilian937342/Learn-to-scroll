import {
  insertSessionRecord,
  listActiveSubjectsWithSessions,
} from '@/db/repositories/subjects';
import type { AlgorithmBridge } from '@/services/algoBridge';

export interface SubjectAlgo {
  id: string;
  name?: string | null;
  description?: string | null;
  root?: string;

  // Algo params
  sessionDurationMs: number;
  timeProportion: number;
  sessionProportion: number;
  lambda: number;

  // State
  totalTime: number;
  totalSession: number;
  currentDebt: number;

  urgency?: number;

  bridge?: AlgorithmBridge;
}

export interface ActiveSession {
  id: string;
  date: number;
}

export class ScrollerAlgorithm {
  pool: SubjectAlgo[] = [];
  totalSessions = 0;
  totalTime = 0;
  currentSession: ActiveSession | null = null;

  constructor(pool: SubjectAlgo[] = []) {
    this.pool = [...pool];
    this.recomputeTotals();
  }

  get currentSubject(): SubjectAlgo | null {
    if (!this.currentSession) return null;
    return this.pool.find((s) => s.id === this.currentSession?.id) ?? null;
  }

  private recomputeTotals(): void {
    this.totalTime = this.pool.reduce((acc, s) => acc + Math.max(0, s.totalTime), 0);
    this.totalSessions = this.pool.reduce((acc, s) => acc + Math.max(0, s.totalSession), 0);
  }

  async loadFromDb(): Promise<void> {
    const subjects = await listActiveSubjectsWithSessions();
    const existingById = new Map(this.pool.map((s) => [s.id, s]));

    this.pool = subjects.map((subject) => {
      const existing = existingById.get(subject.id);
      return {
        ...subject,
        totalTime: subject.sessions.reduce((acc, s) => acc + s.durationMs, 0),
        totalSession: subject.sessions.length,
        currentDebt: existing?.currentDebt ?? 0,
        urgency: existing?.urgency,
        bridge: existing?.bridge,
      };
    });

    this.recomputeTotals();
  }

  /**
   * Queries every subject's AlgorithmBridge in parallel (`Promise.all`) for its urgency coefficient.
   * Negative values indicate ineligibility; 0..1 reduces priority; >1 boosts urgency.
   */
  async getUrgency(): Promise<void> {
    await Promise.all(
      this.pool.map(async (sub) => {
        if (!sub.bridge) {
          sub.urgency = 1;
          return;
        }
        try {
          sub.urgency = await sub.bridge.getUrgencyCoeff();
        } catch (error) {
          console.warn(`[ScrollAlgo] Failed to query urgency for "${sub.id}":`, error);
          sub.urgency = 1;
        }
      }),
    );
  }

  computeDebts(): void {
    if (this.pool.length === 0) return;

    const totalTimeWeight = this.pool.reduce(
      (sum, s) => sum + (s.timeProportion > 0 ? s.timeProportion : 0),
      0,
    );
    const totalSessionWeight = this.pool.reduce(
      (sum, s) => sum + (s.sessionProportion > 0 ? s.sessionProportion : 0),
      0,
    );
    const equalShare = 1 / this.pool.length;

    for (const subject of this.pool) {
      const targetTimeProp =
        totalTimeWeight > 0 ? Math.max(0, subject.timeProportion) / totalTimeWeight : equalShare;
      const targetSessionProp =
        totalSessionWeight > 0
          ? Math.max(0, subject.sessionProportion) / totalSessionWeight
          : equalShare;

      const actualTimeProp = this.totalTime > 0 ? subject.totalTime / this.totalTime : 0;
      const actualSessionProp =
        this.totalSessions > 0 ? subject.totalSession / this.totalSessions : 0;

      const timeDeficit = targetTimeProp - actualTimeProp;
      const sessionDeficit = targetSessionProp - actualSessionProp;
      const lambda = Number.isFinite(subject.lambda)
        ? Math.max(0, Math.min(1, subject.lambda))
        : 0.5;
      const urgency =
        typeof subject.urgency === 'number' && Number.isFinite(subject.urgency)
          ? subject.urgency
          : 1;

      const baseDebt = lambda * timeDeficit + (1 - lambda) * sessionDeficit;
      subject.currentDebt = urgency < 0 ? Number.NEGATIVE_INFINITY : baseDebt * Math.max(0, urgency);
    }
  }

  async update(): Promise<void> {
    await this.getUrgency();
    this.computeDebts();
  }

  async startSession(forceNext = false): Promise<SubjectAlgo | null> {
    if (this.currentSession && !forceNext) {
      return this.currentSubject;
    }
    if (this.pool.length === 0) {
      this.currentSession = null;
      return null;
    }

    await this.update();

    const eligible = this.pool.filter((s) => (s.urgency ?? 1) >= 0);
    const candidates = eligible.length > 0 ? eligible : this.pool;
    const sorted = [...candidates].sort((a, b) => b.currentDebt - a.currentDebt);
    const selected = sorted[0] ?? null;

    if (!selected) {
      this.currentSession = null;
      return null;
    }

    this.currentSession = { id: selected.id, date: Date.now() };
    return selected;
  }

  endSession(): void {
    const active = this.currentSubject;
    const session = this.currentSession;
    if (!active || !session) return;

    const duration = Math.max(1000, Date.now() - session.date);
    this.currentSession = null;
    this.registerSession(active.id, duration);
  }

  registerSession(id: string, durationMs: number): void {
    const safeDuration = Math.max(1000, Math.round(durationMs));
    const target = this.pool.find((s) => s.id === id);
    if (!target) return;

    target.totalTime += safeDuration;
    target.totalSession += 1;
    this.totalTime += safeDuration;
    this.totalSessions += 1;
    this.computeDebts();

    void insertSessionRecord(id, safeDuration).catch((error) => {
      console.warn(`[ScrollAlgo] Failed to persist session for "${id}":`, error);
    });
  }
}