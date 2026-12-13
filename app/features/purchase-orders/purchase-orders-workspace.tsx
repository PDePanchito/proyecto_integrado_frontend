import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { useJobRead } from "../jobs/use-job-read";
import { PurchaseOrderForm } from "./purchase-order-form";
import { PageControls, PurchaseOrderCards, PurchaseOrderDetail, SearchField } from "./purchase-order-views";
import { explainPurchaseOrderError, getPurchaseOrder, listPurchaseOrders, type PurchaseOrder } from "./purchase-orders-api";

export type PurchaseOrderRole = "finance" | "management" | "warehouse";
type View = { kind: "list" } | { kind: "new" } | { kind: "detail"; id: number; order?: PurchaseOrder };

const explainError = (error: unknown) => ({ message: explainPurchaseOrderError(error) });

function OrderCollection({ prices, query, onQuery, onOpen }: {
  prices: boolean; query: { q: string; offset: number }; onQuery: (query: { q: string; offset: number }) => void;
  onOpen: (id: number) => void;
}) {
  const request = useMemo(() => (signal: AbortSignal) => listPurchaseOrders({ ...query, prices, signal }), [query, prices]);
  const { read, retry } = useJobRead(request, explainError);
  const page = read.state === "ready" ? read.result : undefined;
  const count = page?.total ?? 0;
  return <section aria-label="Órdenes registradas" className="grid min-w-0 gap-4">
    <SearchField label="Buscar por número o proveedor" initial={query.q} onSearch={q => onQuery({ q, offset: 0 })} />
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando órdenes de compra…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={retry} />}
    {page && (page.items.length
      ? <p role="status" className="text-sm text-muted">{count} {count === 1 ? "orden" : "órdenes"}.</p>
      : query.offset > 0
        ? <p role="status">No hay órdenes en esta página. Vuelve a la página anterior.</p>
        : <CollectionFeedback state="empty" title={query.q ? "Sin resultados" : "Aún no hay órdenes de compra"}
            message={query.q ? "No hay órdenes que coincidan con la búsqueda." : "Las órdenes registradas por Finanzas aparecerán aquí."} />)}
    {page && page.items.length > 0 && <PurchaseOrderCards orders={page.items} onOpen={onOpen} />}
    <PageControls label="Páginas de órdenes de compra" offset={query.offset} total={page?.total}
      onPage={offset => onQuery({ ...query, offset })} />
  </section>;
}

function OrderLoader({ id, prices }: { id: number; prices: boolean }) {
  const request = useMemo(() => (signal: AbortSignal) => getPurchaseOrder(id, prices, signal), [id, prices]);
  const { read, retry } = useJobRead(request, explainError);
  if (read.state === "loading") return <CollectionFeedback state="loading" message="Cargando la orden de compra…" />;
  if (read.state === "error") return <CollectionFeedback state="error" message={read.message} onRetry={retry} />;
  return <PurchaseOrderDetail order={read.result} />;
}

export function PurchaseOrdersWorkspace({ role }: { role: PurchaseOrderRole }) {
  const prices = role !== "warehouse";
  const [view, setView] = useState<View>({ kind: "list" });
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState({ q: "", offset: 0 });
  const heading = useRef<HTMLHeadingElement>(null);
  const viewKey = view.kind === "detail" ? `detail:${view.id}` : view.kind;

  const blocker = useBlocker(locked);
  useEffect(() => {
    if (!locked) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [locked]);
  useEffect(() => { if (!locked && blocker.state === "blocked") blocker.reset(); }, [locked, blocker]);
  useLayoutEffect(() => { heading.current?.focus(); }, [viewKey]);

  const back = <Button variant="secondary" className="min-h-11 justify-self-start" isDisabled={locked}
    onPress={() => { setNotice(""); setView({ kind: "list" }); }}>Volver a órdenes</Button>;

  if (view.kind === "list") {
    return <section className="grid min-w-0 gap-4">
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Listado de órdenes</h2>
      {role === "finance" && <Button className="min-h-11 justify-self-start"
        onPress={() => { setNotice(""); setView({ kind: "new" }); }}>Nueva orden de compra</Button>}
      {role === "warehouse" && <p className="text-sm text-muted">
        Usa el número de la orden como referencia al registrar el ingreso por compra en Movimientos. Bodega no ve precios ni montos.
      </p>}
      <OrderCollection prices={prices} query={query} onQuery={setQuery}
        onOpen={id => { setNotice(""); setView({ kind: "detail", id }); }} />
    </section>;
  }

  if (view.kind === "detail") {
    return <section className="grid min-w-0 gap-4">
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold wrap-anywhere">
        {view.order ? `Orden ${view.order.orderNumber}` : "Detalle de la orden"}
      </h2>
      {back}
      {notice && <p role="status" className="text-success wrap-anywhere">{notice}</p>}
      {view.order ? <PurchaseOrderDetail order={view.order} /> : <OrderLoader id={view.id} prices={prices} />}
    </section>;
  }

  return <section className="grid min-w-0 gap-4">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Nueva orden de compra</h2>
    {back}
    {blocker.state === "blocked" && <div className="grid justify-items-start gap-2">
      <p role="alert">Confirma el resultado del envío antes de salir de Órdenes de compra.</p>
      <Button variant="secondary" className="min-h-11" onPress={blocker.reset}>Continuar aquí</Button>
    </div>}
    <PurchaseOrderForm onLockedChange={setLocked} onCreated={(order, recovered) => {
      setLocked(false);
      setQuery({ q: "", offset: 0 });
      setNotice(recovered ? `Confirmamos que la orden ${order.orderNumber} quedó registrada.` : `Orden ${order.orderNumber} registrada.`);
      setView({ kind: "detail", id: order.id, order });
    }} />
  </section>;
}
