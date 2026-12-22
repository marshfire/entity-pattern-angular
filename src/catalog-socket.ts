import { Injectable, signal } from '@angular/core';
import { Observable } from 'rxjs';
import type { Resource, VersionedRecord } from './entity-service';

interface Listener {
  type: Resource;
  id: string;
  emit: (record: VersionedRecord) => void;
}

@Injectable({ providedIn: 'root' })
export class CatalogSocket {
  private socket?: WebSocket;
  private paused = false;
  private readonly listeners = new Map<string, Listener>();
  readonly status = signal<'Disconnected' | 'Connecting' | 'Connected'>('Disconnected');

  watch<T extends VersionedRecord>(type: Resource, id: string): Observable<T> {
    return new Observable<T>(observer => {
      const key = `${type}.updated:${id}`;
      const listener: Listener = { type, id, emit: record => observer.next(record as T) };
      this.listeners.set(key, listener);
      this.open();
      this.send('subscribe', listener);

      return () => {
        this.listeners.delete(key);
        this.send('unsubscribe', listener);
        if (this.listeners.size === 0) {
          this.close();
        }
      };
    });
  }

  toggle(): void {
    if (this.socket) {
      this.paused = true;
      this.close();
    } else {
      this.paused = false;
      this.open();
    }
  }

  private open(): void {
    if (this.paused || this.socket || this.listeners.size === 0) {
      return;
    }
    const url = new URL('/events', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    this.socket = socket;
    this.status.set('Connecting');
    socket.addEventListener('open', () => {
      if (this.socket !== socket) {
        return;
      }
      this.status.set('Connected');
      for (const listener of this.listeners.values()) {
        this.send('subscribe', listener);
      }
    });
    socket.addEventListener('message', event => {
      if (this.socket !== socket) {
        return;
      }
      const { event: name, data } = JSON.parse(event.data) as { event: string; data: VersionedRecord };
      this.listeners.get(`${name}:${data.id}`)?.emit(data);
    });
    socket.addEventListener('close', () => {
      if (this.socket === socket) {
        this.socket = undefined;
        this.status.set('Disconnected');
      }
    });
  }

  private send(event: 'subscribe' | 'unsubscribe', { type, id }: Listener): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ event, data: { type, id } }));
    }
  }

  private close(): void {
    this.socket?.close();
    this.socket = undefined;
    this.status.set('Disconnected');
  }
}
