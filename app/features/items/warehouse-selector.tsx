import { Button } from "@heroui/react";
import { useEffect, useId, useState } from "react";
import { itemError, listWarehouses } from "./item-api";
import type { WarehouseLookup } from "./item";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; warehouses: WarehouseLookup[] };

export function WarehouseSelector({
  selectedId,
  onChange,
}: {
  selectedId: number | undefined;
  onChange: (warehouseId: number | undefined) => void;
}) {
  const selectId = useId();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setState({ status: "loading" });
      try {
        const warehouses = await listWarehouses(controller.signal);
        if (controller.signal.aborted) return;
        setState({ status: "ready", warehouses });
        if (warehouses.length === 1) {
          onChange(warehouses[0].id);
        } else if (selectedId !== undefined && !warehouses.some(w => w.id === selectedId)) {
          onChange(undefined);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setState({ status: "error", message: itemError(error) });
        }
      }
    }
    void load();
    return () => controller.abort();
    // onChange is expected to be stable or idempotent when selecting the single warehouse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (state.status === "loading") {
    return <p role="status" className="text-sm text-muted">Cargando bodegas…</p>;
  }

  if (state.status === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
        <span>{state.message}</span>
        <Button variant="secondary" size="sm" className="min-h-11" onPress={() => setAttempt(n => n + 1)}>
          Reintentar bodegas
        </Button>
      </div>
    );
  }

  if (state.warehouses.length === 0) {
    return <p className="text-sm text-muted">No hay bodegas registradas para consultar existencias.</p>;
  }

  if (state.warehouses.length === 1) {
    return (
      <p className="text-sm text-muted">
        Bodega seleccionada: <strong className="text-foreground">{state.warehouses[0].name}</strong>
      </p>
    );
  }

  return (
    <div className="grid max-w-sm gap-1">
      <label htmlFor={selectId} className="text-sm font-medium">
        Bodega para consultar existencias
      </label>
      <select
        id={selectId}
        value={selectedId ?? ""}
        onChange={event => {
          const raw = event.currentTarget.value;
          onChange(raw ? Number(raw) : undefined);
        }}
        className="min-h-11 rounded-lg border border-(--field-border) bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus"
      >
        <option value="">Selecciona una bodega</option>
        {state.warehouses.map(warehouse => (
          <option key={warehouse.id} value={warehouse.id}>
            {warehouse.name}
          </option>
        ))}
      </select>
    </div>
  );
}
