import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal, type WritableSignal } from '@angular/core';
import { Observable, ReplaySubject, Subscription, finalize, tap } from 'rxjs';
import { CatalogSocket } from './catalog-socket';

export interface VersionedRecord {
  id: string;
  revision: number;
}

export type Resource = 'books' | 'inventory';

@Injectable({ providedIn: 'root' })
export class RequestTrace {
  readonly lines = signal<string[]>([]);

  add(line: string): void {
    this.lines.update(lines => [line, ...lines].slice(0, 12));
  }
}

interface Entry<T> {
  values: ReplaySubject<T>;
  readError: WritableSignal<string>;
  listeners: number;
  pending: boolean;
  live?: Subscription;
  expiry?: ReturnType<typeof setTimeout>;
}

interface CacheAdapter<T> {
  get(id: string): T | undefined;
  set(id: string, record: T): void;
  delete(id: string): void;
}

export abstract class EntityService<T extends VersionedRecord> {
  private readonly http = inject(HttpClient);
  private readonly socket = inject(CatalogSocket);
  private readonly trace = inject(RequestTrace);
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pendingReads = signal(0);

  readonly reading = computed(() => this.pendingReads() > 0);

  protected constructor(
    private readonly resource: Resource,
    private readonly liveUpdates: boolean,
    private readonly cache: CacheAdapter<T> = new Map<string, T>(),
  ) {}

  get(id: string): Observable<T> {
    return new Observable<T>(observer => {
      const entry = this.entryFor(id);
      clearTimeout(entry.expiry);
      entry.listeners++;

      const listener = entry.values.subscribe(observer);
      if (!this.cache.get(id)) {
        this.read(id, entry, false);
      }
      if (this.liveUpdates && !entry.live) {
        entry.live = this.socket.watch<T>(this.resource, id).subscribe(record => {
          this.accept(id, entry, record, `${this.resource}.updated`);
        });
      }

      return () => {
        listener.unsubscribe();
        entry.listeners--;
        if (entry.listeners === 0) {
          this.retain(id, entry);
        }
      };
    });
  }

  refresh(id: string, slow = false): void {
    const entry = this.entries.get(id);
    if (entry) {
      this.read(id, entry, slow);
    }
  }

  readError(id: string): string {
    return this.entries.get(id)?.readError() ?? '';
  }

  protected patchField(id: string, path: string, value: string): Observable<T> {
    const entry = this.entries.get(id);
    const url = this.url(id);
    return this.http.patch<T>(url, [{ op: 'replace', path, value }], {
      headers: { 'Content-Type': 'application/json-patch+json' },
    }).pipe(tap({
      subscribe: () => {
        this.trace.add(`PATCH ${url} ${path}`);
      },
      next: record => {
        if (entry) {
          this.accept(id, entry, record, 'PATCH');
        }
      },
    }));
  }

  private entryFor(id: string): Entry<T> {
    const existing = this.entries.get(id);
    if (existing) {
      return existing;
    }
    const entry: Entry<T> = {
      values: new ReplaySubject<T>(1),
      readError: signal(''),
      listeners: 0,
      pending: false,
    };
    const cached = this.cache.get(id);
    if (cached) {
      entry.values.next(cached);
    }
    this.entries.set(id, entry);
    return entry;
  }

  private read(id: string, entry: Entry<T>, slow: boolean): void {
    if (entry.pending) {
      this.trace.add(`Joined pending GET for ${id}`);
      return;
    }
    entry.pending = true;
    this.pendingReads.update(count => count + 1);
    entry.readError.set('');
    const url = this.url(id);
    this.trace.add(`GET ${url}${slow ? ' (delayed)' : ''}`);
    this.http.get<T>(url, { params: slow ? { slow: '1' } : {} }).pipe(
      finalize(() => {
        entry.pending = false;
        this.pendingReads.update(count => count - 1);
      }),
    ).subscribe({
      next: record => this.accept(id, entry, record, 'GET'),
      error: () => {
        if (this.entries.get(id) === entry) {
          entry.readError.set(this.cache.get(id)
            ? 'Couldn’t refresh this record.'
            : 'Couldn’t load this record.');
        }
      },
    });
  }

  private accept(id: string, entry: Entry<T>, record: T, source: string): void {
    if (this.entries.get(id) !== entry || record.id !== id) {
      return;
    }
    const current = this.cache.get(id);
    if (current && record.revision <= current.revision) {
      if (record.revision < current.revision) {
        this.trace.add(`${id}: kept r${current.revision}, ignored r${record.revision} from ${source}`);
      }
      return;
    }
    this.cache.set(id, record);
    entry.readError.set('');
    this.trace.add(`${id}: accepted r${record.revision} from ${source}`);
    entry.values.next(record);
  }

  private retain(id: string, entry: Entry<T>): void {
    clearTimeout(entry.expiry);
    entry.expiry = setTimeout(() => {
      if (this.entries.get(id) !== entry || entry.listeners > 0) {
        return;
      }
      this.entries.delete(id);
      this.cache.delete(id);
      entry.live?.unsubscribe();
      entry.values.complete();
      this.trace.add(`${id}: expired unused cache entry`);
    }, 10_000);
  }

  private url(id: string): string {
    return `/api/${this.resource}/${encodeURIComponent(id)}`;
  }
}
