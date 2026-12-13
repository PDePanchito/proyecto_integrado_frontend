const sections = {
  clients: ["Clientes", "Consulta las fichas de clientes y sus contactos."],
  suppliers: ["Proveedores", "Consulta las fichas de proveedores y sus contactos."],
  summary: ["Resumen", "Revisa el avance operativo y financiero de las obras."],
  jobs: ["Obras", "Consulta las obras correspondientes a tu ámbito de trabajo."],
  corrections: ["Correcciones", "Revisa reversas de inventario y conteos físicos de bodega."],
  users: ["Usuarios", "Consulta los accesos que puedes administrar."],
  office: ["Oficina", "Gestiona presupuestos y cobros de clientes."],
  payables: ["Pagos a proveedores", "Revisa las cuentas por pagar y sus pagos."],
  collections: ["Cobros", "Revisa las cuentas por cobrar y sus pagos."],
  purchases: ["Órdenes de compra", "Consulta los pedidos a proveedores; Finanzas también los registra."],
  inventory: ["Inventario", "Consulta artículos y existencias en bodega."],
  movements: ["Movimientos", "Registra ingresos por compra, salidas a obra, devoluciones desde obra y mermas."],
  search: ["Búsqueda por QR", "Localiza un artículo por su código QR."],
  team: ["Mi equipo", "Consulta las asignaciones de tu equipo técnico."],
  sheets: ["Hojas de servicio", "Selecciona una obra para consultar sus hojas de servicio."],
  agenda: ["Agenda", "Consulta las obras asignadas y sus fechas planificadas."],
  day: ["Mi jornada", "Consulta las tareas asignadas para tu jornada."],
  assigned: ["Mis obras", "Consulta las obras que tienes asignadas."],
  service: ["Registrar servicio", "Selecciona una obra en proceso para crear un borrador en sus hojas de servicio."],
  register: ["Registro de obras", "Consulta el registro de obras de solo lectura."],
  records: ["Registros autorizados", "Consulta los registros disponibles para tu perfil de lectura."],
  audit: ["Auditoría", "Consulta quién realizó cada operación registrada, cuándo y sobre qué registro."],
} as const;

type Section = keyof typeof sections;
type Profile = { label: string; sections: readonly [Section, ...Section[]] };

export const profiles = {
  management: { label: "Gerencia", sections: ["summary", "clients", "suppliers", "purchases", "inventory", "search", "jobs", "agenda", "corrections", "users", "audit"] },
  finance: { label: "Administración y finanzas", sections: ["office", "clients", "suppliers", "purchases", "jobs", "collections", "payables", "users"] },
  warehouse: { label: "Bodega", sections: ["inventory", "movements", "corrections", "search", "suppliers", "purchases"] },
  supervisor: { label: "Supervisión", sections: ["team", "jobs", "agenda", "sheets"] },
  technician: { label: "Técnico", sections: ["day", "assigned", "sheets", "service"] },
  reader: { label: "Solo lectura", sections: ["records", "register"] },
} as const satisfies Record<string, Profile>;

export type NavigationRole = keyof typeof profiles;

export function isNavigationRole(value: string): value is NavigationRole {
  return Object.hasOwn(profiles, value);
}

const registerDestination = "/jobs?status=en_proceso";

const routeTargets: Partial<Record<Section, string>> = {
  clients: "/clients",
  suppliers: "/suppliers",
  inventory: "/items",
  search: "/search",
  agenda: "/agenda",
  day: "/agenda",
  jobs: registerDestination,
  assigned: registerDestination,
  register: registerDestination,
};

export function destinations(role: NavigationRole) {
  return profiles[role].sections.map(id => ({
    id, label: sections[id][0], description: sections[id][1], target: routeTargets[id],
  }));
}
