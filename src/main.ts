import { AsyncPipe } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { Component, inject, input, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { BookService, InventoryService, bookId, inventoryId } from './catalog-services';
import { CatalogSocket } from './catalog-socket';
import { RequestTrace } from './entity-service';

@Component({
  selector: 'app-book-view',
  imports: [AsyncPipe],
  template: `
    <article class="card">
      <h2>{{ heading() }}</h2>
      @let book = book$ | async;
      @let readError = books.readError(id);
      @if (book) {
        <p class="record">{{ book.title }}</p>
        <p>{{ book.author }} · Revision {{ book.revision }}</p>
      } @else if (!readError) {
        <p>Waiting for the book record.</p>
      }
      @if (readError) {
        <p role="status">{{ readError }}</p>
        <button type="button" (click)="books.refresh(id)" [disabled]="books.reading()">Retry</button>
      }
    </article>
  `,
})
class BookView {
  readonly heading = input.required<string>();
  protected readonly id = bookId;
  protected readonly books = inject(BookService);
  readonly book$ = this.books.get(this.id);
}

@Component({
  selector: 'app-catalog',
  imports: [AsyncPipe, BookView],
  template: `
    <main>
      <header>
        <h1>Library catalog</h1>
        <p>Delay a read, then save an edit to see which version the catalog keeps.</p>
      </header>

      <section class="actions" aria-label="Catalog actions">
        <button type="button" (click)="slowRefresh()" [disabled]="books.reading() || (!detail() && !editor())">Start slow refresh</button>
        <button type="button" (click)="save('title')">Correct title</button>
        <button type="button" (click)="save('author')">Correct author</button>
        <button type="button" (click)="socket.toggle()">
          {{ socket.status() === 'Disconnected' ? 'Reconnect live updates' : 'Disconnect live updates' }}
        </button>
        <button type="button" (click)="detail.set(!detail())" [attr.aria-pressed]="detail()">Detail panel</button>
        <button type="button" (click)="editor.set(!editor())" [attr.aria-pressed]="editor()">Edit preview</button>
      </section>

      <p class="connection">Live updates · {{ socket.status() }}</p>
      @if (notice()) {
        <p role="status">{{ notice() }}</p>
      }

      <div class="views">
        @if (detail()) {
          <app-book-view heading="Detail panel" />
        }
        @if (editor()) {
          <app-book-view heading="Edit preview" />
        }
      </div>

      <section class="card inventory">
        <h2>Inventory</h2>
        @let item = item$ | async;
        @let readError = inventory.readError(stockId);
        @if (item) {
          <p>{{ item.label }} · {{ item.quantity }} in stock</p>
        } @else if (!readError) {
          <p>Waiting for the inventory record.</p>
        }
        @if (readError) {
          <p role="status">{{ readError }}</p>
          <button type="button" (click)="inventory.refresh(stockId)" [disabled]="inventory.reading()">Retry</button>
        }
        <p class="muted">Uses the same base service with live updates off.</p>
      </section>

      <section class="card">
        <h2>Request trace</h2>
        <ol class="trace">
          @for (line of trace.lines(); track $index) {
            <li>{{ line }}</li>
          }
        </ol>
      </section>
    </main>
  `,
})
class Catalog {
  protected readonly books = inject(BookService);
  protected readonly socket = inject(CatalogSocket);
  protected readonly trace = inject(RequestTrace);
  protected readonly stockId = inventoryId;
  protected readonly inventory = inject(InventoryService);
  protected readonly item$ = this.inventory.get(this.stockId);
  protected readonly detail = signal(true);
  protected readonly editor = signal(true);
  protected readonly notice = signal('');

  protected slowRefresh(): void {
    this.notice.set('');
    this.books.refresh(bookId, true);
  }

  protected save(field: 'title' | 'author'): void {
    const request = field === 'title' ? this.books.correctTitle() : this.books.correctAuthor();
    request.subscribe({
      next: record => this.notice.set(`Saved revision ${record.revision}.`),
      error: () => this.notice.set('The edit could not be saved. Try again.'),
    });
  }
}

bootstrapApplication(Catalog, { providers: [provideHttpClient()] })
  .catch(error => console.error(error));
