import { api, CLIENT_ID } from './api';

export type SocketStatus = 'connecting' | 'open' | 'closed';

type Handler = (data: any) => void;

/**
 * WebSocket client with authenticated one-time tickets and automatic reconnect.
 * Used for real-time telemetry AND the low-latency drive heartbeat.
 */

export class RobotSocket {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Set<Handler>>();
  private statusHandlers = new Set<(s: SocketStatus) => void>();
  private retry = 0;
  private timer: number | undefined;
  private closedByUser = false;
  private connectAttempt = 0;

  status: SocketStatus = 'connecting';
  lastMessageAt = 0;
  latencyMs: number | null = null;

  private pingTimer: number | undefined;

  connect() {
    this.closedByUser = false;
    const attempt = ++this.connectAttempt;
    window.clearTimeout(this.timer);
    this.setStatus('connecting');
    void this.openSocket(attempt);
  }

  private async openSocket(attempt: number) {
    try {
      // Ticket is short-lived, single-use and issued only to signed-in sessions.
      const result = await api.wsTicket();

      if (this.closedByUser || attempt !== this.connectAttempt) return;
      if (!result?.ticket) throw new Error('Backend did not issue a WebSocket ticket');

      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const base =
        location.hostname === 'localhost' || location.hostname === '127.0.0.1'
          ? `${proto}://${location.host}/ws`
          : 'wss://structure-x.onrender.com/ws';

      const ws = new WebSocket(`${base}?ticket=${encodeURIComponent(result.ticket)}`);

      if (this.closedByUser || attempt !== this.connectAttempt) {
        ws.close();
        return;
      }

      this.ws = ws;

      ws.onopen = () => {
        if (attempt !== this.connectAttempt || this.closedByUser) {
          ws.close();
          return;
        }

        this.retry = 0;
        this.setStatus('open');
        this.send({ t: 'hello', clientId: CLIENT_ID });

        window.clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(
          () => this.send({ t: 'ping', ts: Date.now() }),
          2000,
        );
      };

      ws.onmessage = (ev) => {
        if (attempt !== this.connectAttempt) return;

        this.lastMessageAt = Date.now();
        try {
          const { t, data } = JSON.parse(ev.data as string);
          if (t === 'pong') this.latencyMs = Date.now() - data.ts;
          this.handlers.get(t)?.forEach((h) => h(data));
        } catch {
          // Ignore malformed frames.
        }
      };

      ws.onclose = () => {
        if (attempt !== this.connectAttempt) return;

        window.clearInterval(this.pingTimer);
        if (this.ws === ws) this.ws = null;
        this.setStatus('closed');

        if (this.closedByUser) return;

        const delay = Math.min(3000, 400 * 2 ** this.retry++);
        this.timer = window.setTimeout(() => this.connect(), delay);
      };

      ws.onerror = () => ws.close();
    } catch {
      if (this.closedByUser || attempt !== this.connectAttempt) return;

      this.setStatus('closed');
      const delay = Math.min(3000, 400 * 2 ** this.retry++);
      this.timer = window.setTimeout(() => this.connect(), delay);
    }
  }

  close() {
    this.closedByUser = true;
    ++this.connectAttempt; // Cancel any pending ticket request.
    window.clearTimeout(this.timer);
    window.clearInterval(this.pingTimer);

    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  reconnectNow() {
    window.clearTimeout(this.timer);
    window.clearInterval(this.pingTimer);
    this.retry = 0;

    const old = this.ws;
    this.ws = null;
    old?.close();

    // connect() invalidates callbacks from the previous connection.
    this.connect();
  }

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(msg: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  on(type: string, h: Handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(h);
    return () => this.handlers.get(type)?.delete(h);
  }

  onStatus(h: (s: SocketStatus) => void) {
    this.statusHandlers.add(h);
    return () => this.statusHandlers.delete(h);
  }

  private setStatus(s: SocketStatus) {
    this.status = s;
    this.statusHandlers.forEach((h) => h(s));
  }
}
