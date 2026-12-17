export class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: object) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) { super(404, 'NOT_FOUND', message); }
}

interface Shortage {
  productId: number;
  productName: string;
  saleDate: string;
  saleId: number;
  requestedQty: number;
  availableQty: number;
  deficitQty: number;
}

export class InsufficientStockError extends DomainError {
  constructor(override readonly details: Shortage) {
    const date = details.saleDate.split('-').reverse().join('.');
    super(409, 'INSUFFICIENT_STOCK', `Недостаточно остатка по «${details.productName}» на ${date}: требуется ${details.requestedQty} шт., доступно ${details.availableQty} шт.`, details);
  }
}
