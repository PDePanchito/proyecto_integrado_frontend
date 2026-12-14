import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import type { SessionView } from "../auth/session";
import { WorkspaceSidebar } from "../navigation/workspace-sidebar";
import {
  evaluateStockAlert,
  normalizeManualItemCode,
  validateScannedQrText,
} from "./item-alerts";
import { getItem, getItemBalanceByCode, itemError } from "./item-api";
import { itemPermissions, itemUnitLabels, type Item } from "./item";
import { QrScanner } from "./qr-scanner";
import { StockAlertBadge } from "./stock-alert-badge";
import { WarehouseSelector } from "./warehouse-selector";

type LookupState =
  | { status: "idle" }
  | { status: "loading"; code: string; warehouseId: number }
  | { status: "not_found"; code: string; warehouseId: number }
  | { status: "error"; code: string; warehouseId: number; message: string }
  | { status: "ready"; item: Item; quantity: string; warehouseId: number };

export default function ItemSearchRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const role = session?.user.role;
  const permissions = itemPermissions(role);

  const [warehouseId, setWarehouseId] = useState<number | undefined>();
  const [codeInput, setCodeInput] = useState("");
  const [codeError, setCodeError] = useState<string | undefined>();
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });

  const heading = useRef<HTMLHeadingElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const requestSeq = useRef(0);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (document.activeElement === document.body && !heading.current?.closest("[hidden]")) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [session]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  function handleWarehouseChange(nextWarehouseId: number | undefined) {
    activeRequest.current?.abort();
    activeRequest.current = null;
    requestSeq.current += 1;
    setWarehouseId(nextWarehouseId);
    setCodeError(undefined);
    setLookup({ status: "idle" });
  }

  async function runLookup(targetWarehouseId: number, code: string) {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const seq = ++requestSeq.current;

    setCodeError(undefined);
    setLookup({ status: "loading", code, warehouseId: targetWarehouseId });

    try {
      const balance = await getItemBalanceByCode(targetWarehouseId, code, controller.signal);
      const item = await getItem(balance.itemId, controller.signal);
      if (controller.signal.aborted || seq !== requestSeq.current) return;
      setLookup({
        status: "ready",
        item,
        quantity: balance.quantity,
        warehouseId: balance.warehouseId,
      });
    } catch (error) {
      if (controller.signal.aborted || seq !== requestSeq.current) return;
      if (error instanceof AppError && error.status === 404) {
        setLookup({ status: "not_found", code, warehouseId: targetWarehouseId });
        return;
      }
      setLookup({
        status: "error",
        code,
        warehouseId: targetWarehouseId,
        message: itemError(error),
      });
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
      }
    }
  }

  function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (warehouseId === undefined) {
      setCodeError("Selecciona una bodega antes de buscar un artículo.");
      return;
    }
    const checked = normalizeManualItemCode(codeInput);
    if (!checked.code) {
      setCodeError(checked.error);
      return;
    }
    setCodeInput(checked.code);
    void runLookup(warehouseId, checked.code);
  }

  function handleQrScan(rawText: string) {
    if (warehouseId === undefined) {
      setCodeError("Selecciona una bodega antes de escanear un código QR.");
      return;
    }
    const checked = validateScannedQrText(rawText);
    if (!checked.code) {
      activeRequest.current?.abort();
      requestSeq.current += 1;
      setLookup({ status: "idle" });
      setCodeError(checked.error);
      return;
    }
    setCodeInput(checked.code);
    void runLookup(warehouseId, checked.code);
  }

  function renderResult() {
    if (lookup.status === "idle") return null;
    if (warehouseId === undefined || lookup.warehouseId !== warehouseId) return null;

    if (lookup.status === "loading") {
      return <CollectionFeedback state="loading" message={`Consultando artículo ${lookup.code}…`} />;
    }

    if (lookup.status === "not_found") {
      return (
        <div role="alert" className="rounded-xl border border-danger/50 bg-danger/10 p-4">
          <p className="font-semibold text-danger">
            No encontramos ningún artículo con el código {lookup.code}.
          </p>
          <p className="mt-1 text-sm">
            Verifica el código e intenta escanear nuevamente o escribirlo de forma manual.
          </p>
        </div>
      );
    }

    if (lookup.status === "error") {
      return (
        <CollectionFeedback
          state="error"
          message={lookup.message}
          onRetry={() => void runLookup(lookup.warehouseId, lookup.code)}
        />
      );
    }

    const { item, quantity } = lookup;
    const alert = evaluateStockAlert(quantity, item.minimumStock, item.criticalStock);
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
      <section className="space-y-5 rounded-xl border border-separator p-4 sm:p-5" aria-label="Resultado de búsqueda QR">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">{item.itemCode} · {item.name}</h2>
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-base">
                Existencia actual: <strong>{quantity} {item.unit}</strong>
              </p>
              <StockAlertBadge alert={alert} />
            </div>
          </div>
          <Button
            variant="secondary"
            className="min-h-11"
            onPress={() => void runLookup(lookup.warehouseId, item.itemCode)}
          >
            Actualizar consulta
          </Button>
        </div>

        <dl className="grid gap-3 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="break-words font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap items-center gap-4">
          <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/items/${item.id}`}>
            Ver ficha completa
          </Link>
          {permissions.manage && (
            <Link
              className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground"
              to={`/items/${item.id}/edit`}
            >
              Editar artículo
            </Link>
          )}
        </div>
      </section>
    );
  }

  return (
    <>
      <title>Búsqueda por QR · Omega FYAG</title>
      <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
        <WorkspaceSidebar user={session?.user} />
        <section className="min-w-0 space-y-5 rounded-2xl border border-separator bg-surface p-4 sm:p-6">
          <h1
            ref={heading}
            tabIndex={-1}
            className="rounded text-3xl font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus"
          >
            Búsqueda por QR
          </h1>

          {!permissions.read ? (
            <p role="alert">Tu perfil no tiene permiso para consultar la búsqueda por QR.</p>
          ) : (
            <>
              <p className="text-sm text-muted">
                La búsqueda por QR es solo de consulta: identifica el artículo y su nivel de stock sin registrar movimientos.
              </p>

              <div className="rounded-xl border border-separator p-4">
                <WarehouseSelector selectedId={warehouseId} onChange={handleWarehouseChange} />
              </div>

              <QrScanner onDetected={handleQrScan} disabled={warehouseId === undefined} scopeKey={warehouseId} />

              <form onSubmit={handleManualSubmit} className="grid gap-4 rounded-xl border border-separator p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-y-1 sm:[&>div]:row-[1/span_3] sm:[&>div]:grid sm:[&>div]:grid-rows-subgrid sm:[&_label]:self-end">
                <LabeledField
                  name="itemCode"
                  label="Código del artículo (ingreso manual)"
                  value={codeInput}
                  error={codeError}
                  hint="Ingresa el código en texto plano, por ejemplo ART-001."
                  validationBehavior="aria"
                  onChange={value => {
                    setCodeInput(value);
                    setCodeError(undefined);
                  }}
                  autoComplete="off"
                />
                <Button type="submit" variant="secondary" className="min-h-11 w-full sm:w-auto sm:col-start-2 sm:row-start-2">
                  Buscar artículo
                </Button>
              </form>

              {renderResult()}
            </>
          )}
        </section>
      </div>
    </>
  );
}
