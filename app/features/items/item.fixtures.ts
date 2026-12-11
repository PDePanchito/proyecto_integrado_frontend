import type { Item, WarehouseBalance, WarehouseLookup } from "./item";

export const itemFixture: Item = {
  id: 101,
  itemCode: "ART-001",
  name: "Gas refrigerante R-410A, cilindro 11,3 kg",
  unit: "UN",
  location: "Pasillo A-01",
  description: "Cilindro de gas refrigerante ficticio para pruebas",
  minimumStock: "10.000",
  criticalStock: "5.000",
  currentListPrice: "85000.00",
  isActive: true,
  version: 1,
};

export const warehouseItemFixture: Item = {
  id: 101,
  itemCode: "ART-001",
  name: "Gas refrigerante R-410A, cilindro 11,3 kg",
  unit: "UN",
  location: "Pasillo A-01",
  description: "Cilindro de gas refrigerante ficticio para pruebas",
  minimumStock: "10.000",
  criticalStock: "5.000",
  isActive: true,
  version: 1,
};

export const warehouseFixture: WarehouseLookup = {
  id: 7,
  name: "Bodega Central Demo Chillán",
};

export const balanceFixture: WarehouseBalance = {
  itemId: 101,
  itemCode: "ART-001",
  name: "Gas refrigerante R-410A, cilindro 11,3 kg",
  unit: "UN",
  warehouseId: 7,
  quantity: "23.000",
  version: "3",
  currentListPrice: "85000.00",
};
