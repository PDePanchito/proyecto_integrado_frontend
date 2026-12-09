import { Table } from "@heroui/react";
import { clsx } from "clsx";
import type { RecordTableColumns } from "./record-table.types";

type Props<T extends { id: string }> = {
  label: string;
  columns: RecordTableColumns<T>;
  rows: readonly T[];
};

export function RecordTable<T extends { id: string }>({ label, columns, rows }: Props<T>) {
  return (
    <Table className="min-w-0 max-w-full">
      <Table.ScrollContainer className="min-w-0 max-w-full overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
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
                  <Table.Cell key={column.id} className={clsx("whitespace-normal break-normal hyphens-none", column.cellClassName)}>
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
