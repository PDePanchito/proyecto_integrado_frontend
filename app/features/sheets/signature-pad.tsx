import { ActionAlert } from "../../components/action-feedback";
import { Button } from "@heroui/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

type Point = { x: number; y: number };
type Stroke = Point[];
const width = 900, height = 300;
export function SignaturePad({ disabled, onPrepare, onDirty }: {
  disabled: boolean; onPrepare: (file: Blob) => void; onDirty: (dirty: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const active = useRef<{ id: number; points: Stroke } | undefined>(undefined);
  const epoch = useRef(0);
  const [dirty, setDirty] = useState(false), [encoding, setEncoding] = useState(false), [error, setError] = useState("");
  const description = useId();
  function paint() {
    const ctx = canvas.current?.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#10243a"; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const points of [...strokes.current, ...(active.current ? [active.current.points] : [])]) {
      ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
  }
  useLayoutEffect(paint, []);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    if (disabled) { epoch.current++; active.current = undefined; setEncoding(false); setDirty(strokes.current.length > 0); paint(); }
  }, [disabled]);
  useEffect(() => () => { epoch.current++; }, []);
  function point(event: PointerEvent<HTMLCanvasElement>): Point | undefined {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    return { x: Math.max(0, Math.min(width, (event.clientX - bounds.left) * width / bounds.width)),
      y: Math.max(0, Math.min(height, (event.clientY - bounds.top) * height / bounds.height)) };
  }
  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || encoding || active.current || event.button !== 0 || event.isPrimary === false) return;
    if (!canvas.current?.getContext("2d")) { setError("Este navegador no permite dibujar. Conserva la hoja como borrador."); return; }
    const first = point(event); if (!first) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = { id: event.pointerId, points: [first] }; setDirty(true); setError("");
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || encoding || active.current?.id !== event.pointerId) return;
    const next = point(event), last = active.current.points.at(-1)!;
    if (next && (next.x !== last.x || next.y !== last.y)) { active.current.points.push(next); paint(); }
  }
  function end(event: PointerEvent<HTMLCanvasElement>, cancelled = false) {
    if (active.current?.id !== event.pointerId) return;
    if (!cancelled) move(event);
    if (!cancelled && active.current.points.length > 1) strokes.current.push(active.current.points);
    active.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDirty(strokes.current.length > 0); paint();
  }
  function clear() { if (disabled || encoding) return; epoch.current++; active.current = undefined; strokes.current = []; setDirty(false); setError(""); paint(); }
  function prepare() {
    if (disabled || encoding || active.current || !strokes.current.length) return;
    const token = ++epoch.current; setEncoding(true); setError("");
    const fail = () => { if (epoch.current === token) { setEncoding(false); setError("No pudimos preparar la firma. Conserva el trazo y vuelve a intentarlo."); } };
    try {
      canvas.current!.toBlob(file => {
        if (token !== epoch.current) return;
        if (!file?.size || file.type !== "image/png") { fail(); return; }
        setEncoding(false); onPrepare(file);
      }, "image/png");
    } catch { fail(); }
  }
  return <section aria-label="Dibujar firma del cliente" className="grid min-w-0 gap-3">
    <p id={description} className="text-sm">Pide al cliente que firme con el dedo, un lápiz o el ratón. Puede limpiar y repetir el trazo antes de almacenarlo. No se admite reemplazarlo por un nombre escrito.</p>
    <canvas ref={canvas} width={width} height={height} aria-label="Área para dibujar la firma" aria-describedby={description}
      className="aspect-[3/1] w-full touch-none rounded-xl border-2 border-separator bg-white"
      onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event)}
      onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)}>
      Para capturar la firma necesitas un navegador con soporte de dibujo.
    </canvas>
    <div className="flex flex-wrap gap-2">
      <Button className="min-h-11" variant="secondary" isDisabled={disabled || encoding || !dirty} onPress={clear}>Limpiar firma</Button>
      <Button className="min-h-11" isDisabled={disabled || encoding || !dirty} onPress={prepare}>{encoding ? "Preparando firma…" : "Almacenar firma"}</Button>
    </div>
    {error && <ActionAlert status="danger">{error}</ActionAlert>}
    <p className="text-sm text-muted">El trazo permanece solo en esta pantalla hasta que pulses «Almacenar firma». Si no puedes dibujar, conserva la hoja como borrador.</p>
  </section>;
}
