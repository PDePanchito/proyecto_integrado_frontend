import type { CreateJobInput, JobReadRole, JobStatus } from "../job";

export const OMEGA_D3_MOCK_ONLY_V1 = "OMEGA_D3_MOCK_ONLY_V1";

export type AccountRole = JobReadRole | "warehouse";
export type SeedAccount = { id: number; username: string; displayName: string; role: AccountRole; isActive: boolean };
export type SeedClient = { id: number; legalName: string; rut: string; deletedAt?: string | null };
export type SeedJob = Omit<CreateJobInput, "description" | "technicianIds"> & {
  id: number;
  description: string | null;
  technicianIds: number[];
  status: JobStatus;
  closedAt: string | null;
  hasOperationalReferences: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
};
export type JobMockSeed = { accounts: SeedAccount[]; clients: SeedClient[]; jobs: SeedJob[] };

export const accountIds = Object.freeze({
  "gerencia.demo": 1571,
  "gerencia2.demo": 1207,
  "finanzas.demo": 1831,
  "bodega.demo": 1609,
  "supervisor.demo": 1913,
  "supervisor2.demo": 1373,
  "tecnico.demo": 1721,
  "tecnico2.demo": 1187,
  "consulta.demo": 1489,
  "consulta2.demo": 1663,
  "tecnico.inactivo.demo": 1987,
});

export const clientIds = Object.freeze({ "CLI-01": 467, "CLI-02": 311, "CLI-03": 593 });
export const jobIds = Object.freeze({ "OBR-001": 823, "OBR-002": 739, "OBR-003": 911 });

function account(username: keyof typeof accountIds, displayName: string, role: AccountRole, isActive = true): SeedAccount {
  return { id: accountIds[username], username, displayName, role, isActive };
}

const baseTimestamp = "2026-11-23T12:00:00.000Z";

export function createV1Seed({ includeOBR001 = true }: { includeOBR001?: boolean } = {}): JobMockSeed {
  // V1 client aliases resolve through the linked parties' RUTs, not party IDs.
  const clients: SeedClient[] = [
    { id: clientIds["CLI-01"], rut: "77.777.777-7", legalName: "Agrícola Los Aromos Demo SpA" },
    { id: clientIds["CLI-02"], rut: "88.888.888-8", legalName: "Frutícola Valle Itata Demo Ltda." },
    { id: clientIds["CLI-03"], rut: "99.999.999-9", legalName: "Servicios Térmicos Demo SpA" },
  ];
  const accounts = [
    account("gerencia.demo", "Gerente Demo", "management"),
    account("gerencia2.demo", "Gerenta Suplente Demo", "management"),
    account("finanzas.demo", "Analista Finanzas Demo", "finance"),
    account("bodega.demo", "Encargado Bodega Demo", "warehouse"),
    account("supervisor.demo", "Supervisora Demo Uno", "supervisor"),
    account("supervisor2.demo", "Supervisor Demo Dos", "supervisor"),
    account("tecnico.demo", "Técnica de prueba", "technician"),
    account("tecnico2.demo", "Técnico Demo Dos", "technician"),
    account("consulta.demo", "Consulta Demo", "reader"),
    account("consulta2.demo", "Consulta Demo Desactivable", "reader"),
    account("tecnico.inactivo.demo", "Técnico Inactivo Demo", "technician", false),
  ];
  const common = { description: null, closedAt: null, createdAt: baseTimestamp, updatedAt: baseTimestamp, version: 1 };
  const jobs: SeedJob[] = [
    {
      ...common, id: jobIds["OBR-001"], jobCode: "OBR-001", clientId: clientIds["CLI-01"],
      name: "Mantención de cámara de frío N.° 1 (demo)", location: "Camino Demo km 3, Chillán",
      startDate: "2026-11-23", endDate: "2026-12-04", status: "en_proceso",
      supervisorId: accountIds["supervisor.demo"], technicianIds: [accountIds["tecnico.demo"]],
      hasOperationalReferences: true,
    },
    {
      ...common, id: jobIds["OBR-002"], jobCode: "OBR-002", clientId: clientIds["CLI-02"],
      name: "Instalación de equipo de frío (demo)", location: "Parcela Demo 12, San Carlos",
      startDate: "2026-11-24", endDate: "2026-12-11", status: "en_proceso",
      supervisorId: accountIds["supervisor2.demo"], technicianIds: [accountIds["tecnico2.demo"]],
      hasOperationalReferences: false,
    },
    {
      ...common, id: jobIds["OBR-003"], jobCode: "OBR-003", clientId: clientIds["CLI-01"],
      name: "Revisión de túnel de frío (demo, finalizada)", location: "Camino Demo km 3, Chillán",
      startDate: "2026-11-02", endDate: "2026-11-06", status: "finalizada",
      supervisorId: accountIds["supervisor.demo"], technicianIds: [accountIds["tecnico.demo"]],
      hasOperationalReferences: false,
    },
  ];
  return { accounts, clients, jobs: includeOBR001 ? jobs : jobs.slice(1) };
}
