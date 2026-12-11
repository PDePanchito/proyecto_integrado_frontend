import { Button } from "@heroui/react";
import jsQR from "jsqr";
import { useCallback, useEffect, useRef, useState } from "react";

type BarcodeDetectorLike = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

type BarcodeDetectorConstructor = new (options: { formats: string[] }) => BarcodeDetectorLike;

function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException || (typeof error === "object" && error !== null && "name" in error)) {
    const name = String((error as { name: unknown }).name);
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      return "Permiso de cámara denegado. Puedes escribir el código del artículo manualmente abajo.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
      return "No se encontró una cámara disponible en este dispositivo. Usa el ingreso manual abajo.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "La cámara está siendo usada por otra aplicación. Cierra la otra app o usa el ingreso manual.";
    }
  }
  return "No pudimos acceder a la cámara. Puedes escribir el código del artículo manualmente abajo.";
}

function createQrDetector(): BarcodeDetectorLike | undefined {
  const globalDetector = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  if (!globalDetector) return undefined;
  try {
    return new globalDetector({ formats: ["qr_code"] });
  } catch {
    return undefined;
  }
}

export function QrScanner({
  onDetected,
  disabled = false,
  scopeKey,
}: {
  onDetected: (rawValue: string) => void;
  disabled?: boolean;
  scopeKey?: string | number;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const attemptRef = useRef(0);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();

  const stopCamera = useCallback(() => {
    attemptRef.current += 1;
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setActive(false);
      setStarting(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    stopCamera();
    setNotice(undefined);
  }, [scopeKey, stopCamera]);

  useEffect(() => {
    if (disabled) stopCamera();
  }, [disabled, stopCamera]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") stopCamera();
    }
    function handlePageHide() {
      stopCamera();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [stopCamera]);

  async function decodeVideoFrame(detector: BarcodeDetectorLike | undefined): Promise<string | undefined> {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return undefined;
    }
    if (detector) {
      try {
        const codes = await detector.detect(video);
        const match = codes.find(entry => typeof entry.rawValue === "string" && entry.rawValue.trim().length > 0);
        if (match?.rawValue) return match.rawValue;
      } catch {
        // Fall through to jsQR canvas decoding if native detection throws.
      }
    }
    if (!canvasRef.current) {
      canvasRef.current = document.createElement("canvas");
    }
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return undefined;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: "dontInvert" });
    return decoded?.data;
  }

  async function startCamera() {
    if (disabled || starting || active) return;
    setNotice(undefined);

    const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
      setNotice("La cámara no está disponible en este navegador o conexión. Usa el ingreso manual abajo.");
      return;
    }

    const attempt = ++attemptRef.current;
    setStarting(true);
    try {
      const stream = await mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!mountedRef.current || attempt !== attemptRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }

      streamRef.current = stream;
      setActive(true);
      setStarting(false);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        if (!mountedRef.current || attempt !== attemptRef.current) {
          stopCamera();
          return;
        }
      }

      const detector = createQrDetector();

      let scanning = false;
      timerRef.current = setInterval(() => {
        if (!mountedRef.current || attempt !== attemptRef.current || scanning) return;
        scanning = true;
        void decodeVideoFrame(detector)
          .then(value => {
            if (!mountedRef.current || attempt !== attemptRef.current) return;
            if (value) {
              stopCamera();
              onDetectedRef.current(value);
            }
          })
          .catch(() => {
            if (!mountedRef.current || attempt !== attemptRef.current) return;
            stopCamera();
            setNotice("No pudimos procesar la imagen de la cámara. Intenta nuevamente o usa el ingreso manual abajo.");
          })
          .finally(() => {
            scanning = false;
          });
      }, 250);
    } catch (error) {
      if (!mountedRef.current || attempt !== attemptRef.current) return;
      stopCamera();
      setNotice(cameraErrorMessage(error));
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-separator p-4" aria-label="Lector de código QR">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Escanear código QR</h2>
          <p className="text-sm text-muted">
            Apunta la cámara al QR del artículo. Si no tienes cámara o prefieres escribir, usa el campo de código.
          </p>
        </div>
        {active ? (
          <Button variant="secondary" className="min-h-11" onPress={stopCamera}>
            Detener cámara
          </Button>
        ) : (
          <Button variant="primary" className="min-h-11" isDisabled={disabled || starting} onPress={() => void startCamera()}>
            {starting ? "Iniciando cámara…" : "Activar cámara"}
          </Button>
        )}
      </div>

      {notice && (
        <p role="alert" className="rounded-lg border border-danger/50 bg-danger/10 p-3 text-sm text-danger">
          {notice}
        </p>
      )}

      <div className={active ? "overflow-hidden rounded-xl border border-separator bg-black/80" : "hidden"}>
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          aria-label="Vista previa de cámara para escanear QR"
          className="mx-auto max-h-72 w-full object-contain"
        />
      </div>
    </section>
  );
}
