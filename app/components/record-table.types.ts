import type { ReactNode } from "react";

type RecordTableColumn<T> = {
  id: string;
  label: string;
  cellClassName?: string;
  render: (row: T) => ReactNode;
};

export type RecordTableColumns<T> = readonly [RecordTableColumn<T>, ...RecordTableColumn<T>[]];
