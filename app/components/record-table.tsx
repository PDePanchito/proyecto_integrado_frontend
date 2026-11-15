import type { ReactNode } from "react";
import { Table } from "@heroui/react";

type Column<T> = { id: string; label: string; render: (row: T) => ReactNode };

type Props<T extends { id: string }> = {
  label: string;
  columns: readonly [Column<T>, ...Column<T>[]];
  rows: readonly T[];
};

export function RecordTable<T extends { id: string }>({ label, columns, rows }: Props<T>) {
  return (
    <Table className="min-w-0 max-w-full">
      <Table.ScrollContainer className="max-w-full overflow-x-auto">
        <Table.Content aria-label={label}>
          <Table.Header>
            {columns.map((column, index) => (
              <Table.Column key={column.id} id={column.id} isRowHeader={index === 0}>
                {column.label}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={row.id} id={row.id}>
                {columns.map((column) => (
                  <Table.Cell key={column.id} className="whitespace-normal wrap-anywhere">
                    {column.render(row)}
                  </Table.Cell>
                ))}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}
