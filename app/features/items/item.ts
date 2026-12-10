export const itemUnits = ["UN", "M"] as const;
export type ItemUnit = (typeof itemUnits)[number];

export const itemUnitLabels: Record<ItemUnit, string> = {
  UN: "Unidades (UN)",
  M: "Metros (M)",
};

export type Item = {
  id: number;
  itemCode: string;
  name: string;
  unit: ItemUnit;
  location: string | null;
  description: string | null;
  minimumStock: string;
  criticalStock: string;
  // Omitted by the API for warehouse; present for management.
  currentListPrice?: string;
  isActive: boolean;
  version: number;
};

export type ItemPage = { items: Item[]; total: number; limit: number; offset: number };

export type ItemCreateInput = {
  itemCode: string;
  name: string;
  unit: ItemUnit;
  currentListPrice: string;
  minimumStock: string;
  criticalStock: string;
  location: string | null;
  description: string | null;
};

export type ItemUpdateInput = Omit<ItemCreateInput, "itemCode">;

export type ItemDraft = {
  itemCode: string;
  name: string;
  unit: ItemUnit | "";
  currentListPrice: string;
  minimumStock: string;
  criticalStock: string;
  location: string;
  description: string;
};

export type WarehouseLookup = { id: number; name: string };

export type WarehouseBalance = {
  itemId: number;
  itemCode: string;
  name: string;
  unit: ItemUnit;
  warehouseId: number;
  quantity: string;
  version: string;
  currentListPrice?: string;
};

export const pageSize = 20;
export const maxInteger = 2147483647;

export const itemPermissions = (role?: string) => ({
  read: role === "management" || role === "warehouse",
  manage: role === "management",
});

export function newItemDraft(): ItemDraft {
  return {
    itemCode: "",
    name: "",
    unit: "UN",
    currentListPrice: "",
    minimumStock: "0.000",
    criticalStock: "0.000",
    location: "",
    description: "",
  };
}

export function itemDraft(item: Item): ItemDraft {
  return {
    itemCode: item.itemCode,
    name: item.name,
    unit: item.unit,
    currentListPrice: item.currentListPrice ?? "",
    minimumStock: item.minimumStock,
    criticalStock: item.criticalStock,
    location: item.location ?? "",
    description: item.description ?? "",
  };
}
