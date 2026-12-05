import { Injectable } from '@angular/core';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { formatDecimal } from '../format/format';

@Injectable()
export class PtBrPaginatorIntl extends MatPaginatorIntl {
  override itemsPerPageLabel = 'Itens por página';
  override nextPageLabel = 'Próxima página';
  override previousPageLabel = 'Página anterior';
  override firstPageLabel = 'Primeira página';
  override lastPageLabel = 'Última página';
  override getRangeLabel = (page: number, size: number, length: number): string => {
    if (length === 0 || size === 0) return `0 de ${formatDecimal(length, 0)}`;
    const start = page * size;
    const end = Math.min(start + size, length);
    return `${formatDecimal(start + 1, 0)}–${formatDecimal(end, 0)} de ${formatDecimal(length, 0)}`;
  };
}
