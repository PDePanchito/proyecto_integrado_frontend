import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import type { SessionView } from "../auth/session";
import { WorkspaceNavigation } from "../navigation/workspace-navigation";
import { evaluateStockAlert } from "./item-alerts";
import { getItem, getWarehouseBalancesForItems, itemError, listItems } from "./item-api";
import { itemPermissions, maxInteger, pageSize, type Item, type ItemPage } from "./item";
import { ItemDetail } from "./item-detail";
import { ItemForm } from "./item-form";
import { validateItemSearchQuery } from "./item-validation";
import { StockAlertBadge } from "./stock-alert-badge";
import { WarehouseSelector } from "./warehouse-selector";

type Result = { baseKey: string; key: string; item?: Item; list?: ItemPage; error?: unknown };
type StockMapState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; warehouseId: number; quantities: Map<number, string> };

function parseActiveFilter(raw: string | null): boolean | undefined | "invalid" {
  if (raw === null) return undefined;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return "invalid";
}

export default function ItemRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { itemId, action } = useParams();
  const [params, setParams] = useSearchParams();
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  const rawQ = params.get("q") ?? "";
  const activeFilter = parseActiveFilter(params.get("isActive"));
  const [searchInput, setSearchInput] = useState(rawQ);
  const [searchError, setSearchError] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ baseKey: "", key: "" });
  const [warehouseId, setWarehouseId] = useState<number | undefined>();
  const [detailWarehouse, setDetailWarehouse] = useState<{ itemId?: string; warehouseId?: number }>({});
  const [stockMap, setStockMap] = useState<StockMapState>({ status: "idle" });
  const [stockAttempt, setStockAttempt] = useState(0);
  const [slowRead, setSlowRead] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();

  const role = session?.user.role;
  const permissions = itemPermissions(role);
  const creating = itemId === "new";
  const editing = action === "edit";
  const id = Number(itemId);
  const qError = validateItemSearchQuery(rawQ);

  const valid =
    (!itemId || creating || (/^[1-9]\d*$/.test(itemId) && Number.isInteger(id) && id <= maxInteger)) &&
    (!action || (editing && !creating && Boolean(itemId))) &&
    /^[1-9]\d*$/.test(rawPage) &&
    params.getAll("page").length <= 1 &&
    params.getAll("q").length <= 1 &&
    params.getAll("isActive").length <= 1 &&
    activeFilter !== "invalid" &&
    !qError &&
    Number.isSafeInteger(page) &&
    (page - 1) * pageSize <= maxInteger;

  const baseKey = JSON.stringify([session?.user.id, role, itemId, action, page, rawQ.trim(), activeFilter]);
  const key = JSON.stringify([baseKey, attempt]);
  const detailWarehouseId = detailWarehouse.itemId === itemId ? detailWarehouse.warehouseId : undefined;

  useEffect(() => {
    setSearchInput(rawQ);
    setSearchError(undefined);
  }, [rawQ]);

  useEffect(() => {
    if (!permissions.read || !valid || creating || (editing && !permissions.manage)) return;
    const controller = new AbortController();
    setSlowRead(false);
    const timer = setTimeout(() => {
      if (!controller.signal.aborted) setSlowRead(true);
    }, 4_000);
    async function read() {
      try {
        const data = itemId
          ? { item: await getItem(id, controller.signal) }
          : {
              list: await listItems(
                {
                  page,
                  q: rawQ.trim() || undefined,
                  isActive: activeFilter === "invalid" ? undefined : activeFilter,
                },
                controller.signal,
              ),
            };
        if (!controller.signal.aborted) setResult({ baseKey, key, ...data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ baseKey, key, error });
      } finally {
        clearTimeout(timer);
        if (!controller.signal.aborted) setSlowRead(false);
      }
    }
    void read();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [baseKey, key, permissions.read, permissions.manage, valid, creating, editing, itemId, id, page, rawQ, activeFilter]);

  const listItemsIds = useMemo(
    () => (result.key === key && result.list ? result.list.items.map(item => item.id) : []),
    [result, key],
  );

  useEffect(() => {
    if (itemId || !permissions.read || warehouseId === undefined || listItemsIds.length === 0) {
      setStockMap({ status: "idle" });
      return;
    }
    const selectedWarehouse = warehouseId;
    const controller = new AbortController();
    async function readBalances() {
      setStockMap({ status: "loading" });
      try {
        const quantities = await getWarehouseBalancesForItems(selectedWarehouse, listItemsIds, controller.signal);
        if (!controller.signal.aborted) {
          setStockMap({ status: "ready", warehouseId: selectedWarehouse, quantities });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setStockMap({ status: "error", message: itemError(error) });
        }
      }
    }
    void readBalances();
    return () => controller.abort();
  }, [itemId, permissions.read, warehouseId, listItemsIds, stockAttempt]);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, [itemId, action]);

  useEffect(() => {
    if (document.activeElement === document.body && !heading.current?.closest("[hidden]")) {
      heading.current?.focus();
    }
  }, [session]);

  const title = creating
    ? "Nuevo artículo"
    : editing
      ? "Editar artículo"
      : itemId
        ? "Ficha del artículo"
        : "Catálogo de artículos";

  const refreshingSameItem =
    Boolean(itemId) &&
    !creating &&
    !editing &&
    result.baseKey === baseKey &&
    !result.error &&
    Boolean(result.item);

  const item = result.key === key ? result.item : refreshingSameItem ? result.item : undefined;

  function onSaved(saved: Item) {
    if (item && saved.id === item.id) {
      const nextBaseKey = JSON.stringify([session?.user.id, role, String(saved.id), undefined, page, rawQ.trim(), activeFilter]);
      const nextKey = JSON.stringify([nextBaseKey, attempt]);
      setResult({ baseKey: nextBaseKey, key: nextKey, item: saved });
    }
    navigate(`/items/${saved.id}`, { replace: true });
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = validateItemSearchQuery(searchInput);
    setSearchError(error);
    if (error) return;

    const next = new URLSearchParams();
    next.set("page", "1");
    const trimmed = searchInput.trim();
    if (trimmed) next.set("q", trimmed);
    if (activeFilter === true) next.set("isActive", "true");
    if (activeFilter === false) next.set("isActive", "false");
    setParams(next);
  }

  function applyStatusFilter(value: string) {
    const next = new URLSearchParams();
    next.set("page", "1");
    if (rawQ.trim()) next.set("q", rawQ.trim());
    if (value === "true" || value === "false") next.set("isActive", value);
    setParams(next);
  }

  function changePage(nextPage: number) {
    const next = new URLSearchParams();
    next.set("page", String(nextPage));
    if (rawQ.trim()) next.set("q", rawQ.trim());
    if (activeFilter === true) next.set("isActive", "true");
    if (activeFilter === false) next.set("isActive", "false");
    setParams(next);
  }

  function stockCell(row: Item) {
    if (warehouseId === undefined) return "Selecciona bodega";
    if (stockMap.status === "loading") return "Cargando…";
    if (stockMap.status === "error") return "No disponible";
    if (stockMap.status === "ready" && stockMap.warehouseId === warehouseId) {
      return `${stockMap.quantities.get(row.id) ?? "0.000"} ${row.unit}`;
    }
    return "—";
  }

  function alertCell(row: Item) {
    if (warehouseId === undefined) return "—";
    if (stockMap.status === "loading") return "Cargando…";
    if (stockMap.status === "error") return "No disponible";
    if (stockMap.status === "ready" && stockMap.warehouseId === warehouseId) {
      const quantity = stockMap.quantities.get(row.id) ?? "0.000";
      return <StockAlertBadge alert={evaluateStockAlert(quantity, row.minimumStock, row.criticalStock)} />;
    }
    return "—";
  }

  function content() {
    if (!permissions.read) {
      return <p role="alert">Tu perfil no tiene permiso para consultar el catálogo de artículos.</p>;
    }
    if (!valid) {
      return <p role="alert">La dirección o página no es válida. Vuelve al catálogo de artículos.</p>;
    }
    if (creating) {
      return permissions.manage
        ? <ItemForm onSaved={onSaved} />
        : <p role="alert">Tu perfil no tiene permiso para crear artículos.</p>;
    }
    if (editing && !permissions.manage) {
      return <p role="alert">Tu perfil no tiene permiso para editar artículos.</p>;
    }
    if (result.key !== key && !refreshingSameItem) {
      return (
        <CollectionFeedback
          state="loading"
          message={slowRead ? "Cargando artículos… La consulta está tardando más de lo habitual." : "Cargando artículos…"}
        />
      );
    }
    if (result.error) {
      return <CollectionFeedback state="error" message={itemError(result.error)} onRetry={() => setAttempt(n => n + 1)} />;
    }
    if (item) {
      return editing
        ? <ItemForm key={`${item.id}:${item.version}`} item={item} onSaved={onSaved} />
        : (
          <ItemDetail
            key={item.id}
            item={item}
            manage={permissions.manage}
            onUpdated={onSaved}
            onRefresh={() => setAttempt(n => n + 1)}
            refreshing={refreshingSameItem && result.key !== key}
            selectedWarehouseId={detailWarehouseId}
            onWarehouseChange={next => setDetailWarehouse({ itemId, warehouseId: next })}
          />
        );
    }

    const list = result.list;
    if (!list) return null;

    type Row = Omit<Item, "id"> & { id: string; rawId: number };
    const rows: Row[] = list.items.map(entry => ({ ...entry, id: String(entry.id), rawId: entry.id }));
    const columns: RecordTableColumns<Row> = [
      {
        id: "itemCode",
        label: "Código",
        render: row => (
          <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/items/${row.id}`}>
            {row.itemCode}
          </Link>
        ),
      },
      { id: "name", label: "Nombre", render: row => row.name },
      { id: "unit", label: "Unidad", render: row => row.unit },
      { id: "location", label: "Ubicación", render: row => row.location ?? "Sin especificar" },
      { id: "thresholds", label: "Mínimo / Crítico", render: row => `${row.minimumStock} / ${row.criticalStock}` },
      ...(permissions.manage
        ? [{ id: "price", label: "Precio lista", render: (row: Row) => row.currentListPrice ? `${row.currentListPrice} CLP` : "—" }]
        : []),
      {
        id: "stock",
        label: "Existencia",
        render: row => stockCell({ ...row, id: row.rawId }),
      },
      {
        id: "alert",
        label: "Alerta",
        render: row => alertCell({ ...row, id: row.rawId }),
      },
      { id: "status", label: "Estado", render: row => (row.isActive ? "Activo" : "Inactivo") },
    ];

    return (
      <>
        <form onSubmit={applySearch} className="grid gap-4 rounded-xl border border-separator p-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <LabeledField
            name="q"
            label="Buscar por código o nombre"
            value={searchInput}
            error={searchError}
            validationBehavior="aria"
            onChange={value => {
              setSearchInput(value);
              setSearchError(undefined);
            }}
            autoComplete="off"
          />
          <div className="grid gap-1">
            <label htmlFor="items-active-filter" className="text-sm font-medium">
              Estado
            </label>
            <select
              id="items-active-filter"
              value={activeFilter === true ? "true" : activeFilter === false ? "false" : "all"}
              onChange={event => applyStatusFilter(event.currentTarget.value)}
              className="min-h-11 rounded-lg border border-(--field-border) bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus"
            >
              <option value="all">Todos</option>
              <option value="true">Activos</option>
              <option value="false">Inactivos</option>
            </select>
          </div>
          <Button type="submit" variant="secondary" className="min-h-11">
            Buscar
          </Button>
        </form>

        <div className="space-y-2 rounded-xl border border-separator p-4">
          <WarehouseSelector selectedId={warehouseId} onChange={setWarehouseId} />
          {stockMap.status === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
              <span>{stockMap.message}</span>
              <Button variant="secondary" size="sm" className="min-h-11" onPress={() => setStockAttempt(n => n + 1)}>
                Reintentar existencias
              </Button>
            </div>
          )}
        </div>

        {rows.length > 0 ? (
          <RecordTable label="Catálogo de artículos" rows={rows} columns={columns} />
        ) : (
          <CollectionFeedback
            state="empty"
            title="Sin artículos en esta página"
            message={page > 1 ? "Vuelve a una página anterior." : "No hay artículos que coincidan con los filtros."}
          />
        )}

        <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Páginas de artículos">
          <Button variant="secondary" className="min-h-11" isDisabled={page === 1} onPress={() => changePage(page - 1)}>
            Anterior
          </Button>
          <span role="status">Página {page} · {list.total} artículos</span>
          <Button
            variant="secondary"
            className="min-h-11"
            isDisabled={page * pageSize >= list.total || page * pageSize > maxInteger}
            onPress={() => changePage(page + 1)}
          >
            Siguiente
          </Button>
        </nav>
      </>
    );
  }

  return (
    <>
      <title>{`${title} · Omega FYAG`}</title>
      <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
        <aside>{role && <WorkspaceNavigation role={role} basePath="/panel" />}</aside>
        <section className="min-w-0 space-y-5 rounded-2xl border border-separator bg-surface p-4 sm:p-6">
          <h1
            ref={heading}
            tabIndex={-1}
            className="rounded text-3xl font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus"
          >
            {title}
          </h1>
          {itemId || !valid ? (
            <Link className="inline-flex min-h-11 items-center text-accent underline" to="/items">
              Volver al catálogo
            </Link>
          ) : (
            permissions.read && (
              <Button
                variant="ghost"
                className="min-h-11"
                onPress={() => {
                  setAttempt(n => n + 1);
                  setStockAttempt(n => n + 1);
                }}
              >
                Actualizar listado
              </Button>
            )
          )}
          {!itemId && permissions.manage && (
            <Link
              className="ml-3 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground"
              to="/items/new"
            >
              Nuevo artículo
            </Link>
          )}
          {content()}
        </section>
      </div>
    </>
  );
}
