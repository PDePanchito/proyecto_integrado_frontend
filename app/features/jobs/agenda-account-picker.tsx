import { Button } from "@heroui/react";
import { useId, useRef, useState } from "react";
import type { AssignmentRole } from "./job";
import { JobPicker, type PickedRecord } from "./job-picker";

export function AgendaAccountPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AssignmentRole>("supervisor");
  const [picked, setPicked] = useState<PickedRecord>();
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const selected = picked && String(picked.id) === value ? picked : undefined;
  return <div className="grid min-w-0 gap-3">
    <Button ref={trigger} type="button" variant="secondary" className="min-h-11" aria-expanded={open} aria-controls={open ? id : undefined}
      onPress={() => setOpen(previous => !previous)}>{open ? "Cerrar búsqueda de persona" : "Buscar persona por nombre"}</Button>
    {selected && <p role="status" className="break-words">Persona elegida: {selected.label}. Pulsa Aplicar filtros para ver su agenda.</p>}
    {open && <section id={id} aria-label="Buscar persona para la agenda" className="grid min-w-0 gap-3">
      <p>Busca una cuenta activa de Supervisión o Técnico. La selección se aplica al pulsar Aplicar filtros.</p>
      <div role="group" aria-label="Perfil de la persona" className="flex flex-wrap gap-2">
        {(["supervisor", "technician"] as const).map(kind => <Button key={kind} type="button" className="min-h-11"
          variant={role === kind ? "primary" : "secondary"} aria-pressed={role === kind} onPress={() => setRole(kind)}>
          {kind === "supervisor" ? "Supervisión" : "Técnico"}
        </Button>)}
      </div>
      <JobPicker key={role} kind={role} label={role === "supervisor" ? "Supervisor" : "Técnico"} multiple={false}
        selected={[]} onChange={items => {
          const person = items[0];
          if (!person) return;
          setPicked(person); onChange(String(person.id)); setOpen(false); trigger.current?.focus();
        }} />
    </section>}
  </div>;
}
