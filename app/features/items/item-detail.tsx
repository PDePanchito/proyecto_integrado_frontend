import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ConfirmAction } from "../../components/confirm-action";
import { evaluateStockAlert } from "./item-alerts";
import { getItemWarehouseBalance, itemError, updateItem } from "./item-api";
import { itemUnitLabels, type Item } from "./item";
import { StockAlertBadge } from "./stock-alert-badge";
import { WarehouseSelector } from "./warehouse-selector";

type StockState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; warehouseId: number; quantity: string };

export function ItemDetail({
  item,
  manage,
  onUpdated,
  onRefresh,
  refreshing = false,
  selectedWarehouseId,
  onWarehouseChange,
}: {
  item: Item;
  manage: boolean;
  onUpdated: (saved: Item) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  selectedWarehouseId?: number;
  onWarehouseChange?: (warehouseId: number | undefined) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [localWarehouseId, setLocalWarehouseId] = useState<number | undefined>();
  const isControlledWarehouse = onWarehouseChange !== undefined;
  const warehouseId = isControlledWarehouse ? selectedWarehouseId : localWarehouseId;
  const handleWarehouseChange = isControlledWarehouse ? onWarehouseChange : setLocalWarehouseId;
  const [stockAttempt, setStockAttempt] = useState(0);
  const [stock, setStock] = useState<StockState>({ status: "idle" });
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    setFailure(undefined);
  }, [item.id, item.version]);
  useEffect(() => {
    if (failure) notice.current?.focus();
  }, [failure]);

  useEffect(() => {
    if (warehouseId === undefined) {
      setStock({ status: "idle" });
      return;
    }
    const selectedWarehouse = warehouseId;
    const controller = new AbortController();
    async function loadStock() {
      setStock({ status: "loading" });
      try {
        const balance = await getItemWarehouseBalance(selectedWarehouse, item.id, controller.signal);
        if (!controller.signal.aborted) {
          setStock({
            status: "ready",
            warehouseId: selectedWarehouse,
            quantity: balance?.quantity ?? "0.000",
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setStock({ status: "error", message: itemError(error) });
        }
      }
    }
    void loadStock();
    return () => controller.abort();
  }, [warehouseId, item.id, stockAttempt]);

  async function toggleActive() {
    if (pending.current || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure(undefined);
    try {
      const saved = await updateItem(item.id, item.version, { isActive: !item.isActive }, controller.signal);
      if (!controller.signal.aborted) onUpdated(saved);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  const rows: Array<[string, string]> = [
    ["Código", item.itemCode],
    ["Nombre", item.name],
    ["Unidad", itemUnitLabels[item.unit]],
    ["Estado", item.isActive ? "Activo" : "Inactivo"],
    ["Ubicación en bodega", item.location ?? "Sin especificar"],
    ["Descripción", item.description ?? "Sin especificar"],
    ["Stock mínimo", item.minimumStock],
    ["Stock crítico", item.criticalStock],
  ];
  if (item.currentListPrice !== undefined) {
    rows.push(["Precio de lista actual", `${item.currentListPrice} CLP`]);
  }

  return (
    <div className="space-y-6">
      <dl className="grid gap-3 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="break-words font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3 rounded-xl border border-separator p-4">
        <h2 className="text-lg font-semibold">Existencias por bodega (solo lectura)</h2>
        <WarehouseSelector selectedId={warehouseId} onChange={handleWarehouseChange} />
        {(stock.status === "loading" || (refreshing && stock.status === "ready")) && (
          <p role="status">
            {stock.status === "loading"
              ? "Consultando existencias…"
              : "Actualizando datos y umbrales del artículo…"}
          </p>
        )}
        {stock.status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-danger">
            <span>{stock.message}</span>
            <Button variant="secondary" size="sm" className="min-h-11" onPress={() => setStockAttempt(n => n + 1)}>
              Reintentar existencias
            </Button>
          </div>
        )}
        {!refreshing && stock.status === "ready" && stock.warehouseId === warehouseId && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-base">
              Existencia actual: <strong>{stock.quantity} {item.unit}</strong>
            </p>
            <StockAlertBadge alert={evaluateStockAlert(stock.quantity, item.minimumStock, item.criticalStock)} />
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11"
              onPress={() => {
                setStockAttempt(n => n + 1);
                onRefresh?.();
              }}
            >
              Actualizar consulta
            </Button>
          </div>
        )}
        <p className="text-xs text-muted">
          Las existencias se modifican únicamente mediante movimientos de inventario.
        </p>
      </section>

      {manage && (
        busy ? (
          <p role="status">{item.isActive ? "Desactivando artículo…" : "Reactivando artículo…"}</p>
        ) : (
          <div className="flex flex-wrap gap-3">
            <Link
              className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground"
              to={`/items/${item.id}/edit`}
            >
              Editar artículo
            </Link>
            <ConfirmAction
              trigger={item.isActive ? "Desactivar artículo" : "Reactivar artículo"}
              title={item.isActive ? "¿Desactivar este artículo?" : "¿Reactivar este artículo?"}
              description={
                item.isActive
                  ? `El artículo ${item.itemCode} seguirá en el historial, pero no podrá usarse en nuevos movimientos hasta que se reactive.`
                  : `El artículo ${item.itemCode} volverá a quedar disponible para nuevos movimientos.`
              }
              confirmLabel={item.isActive ? "Sí, desactivar" : "Sí, reactivar"}
              onConfirm={() => void toggleActive()}
            />
          </div>
        )
      )}

      {failure !== undefined && (
        <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
          <p>{itemError(failure)}</p>
          <Link reloadDocument className="mt-3 inline-flex min-h-11 items-center text-accent underline" to={`/items/${item.id}`}>
            Consultar ficha actual
          </Link>
        </div>
      )}
    </div>
  );
}
