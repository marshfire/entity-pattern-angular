import { Injectable } from '@angular/core';
import { EntityService, VersionedRecord } from './entity-service';

export const bookId = 'B-104';
export const inventoryId = 'I-12';

export interface Book extends VersionedRecord {
  title: string;
  author: string;
}

export interface InventoryItem extends VersionedRecord {
  label: string;
  quantity: number;
}

@Injectable({ providedIn: 'root' })
export class BookService extends EntityService<Book> {
  constructor() {
    super('books', true);
  }

  correctTitle() {
    return this.patchField(bookId, '/title', 'Bridges of the North');
  }

  correctAuthor() {
    return this.patchField(bookId, '/author', 'Lena M. Hart');
  }
}

@Injectable({ providedIn: 'root' })
export class InventoryService extends EntityService<InventoryItem> {
  constructor() {
    super('inventory', false);
  }
}
