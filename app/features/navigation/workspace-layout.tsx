import { useContext, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import { estimateLongestWordEm } from "./heading-width";
import { WorkspaceSidebar } from "./workspace-sidebar";

type Screen = { label: string; description: string };
type HeadingStyle = CSSProperties & { "--longest-word-em": number };
const headingTypography = "hyphens-manual break-normal font-semibold tracking-tight";

export function WorkspaceLayout({ session, focusKey, focusHeading = true, screen, children }: {
  session: SessionView; focusKey: string | undefined; focusHeading?: boolean; screen: Screen | undefined; children?: ReactNode;
}) {
  const { id } = session.user;
  const heading = useRef<HTMLHeadingElement>(null);
  const sizingProbe = useRef<HTMLSpanElement>(null);
  const suspended = useContext(SessionReadContext)?.suspended;
  const canFocus = focusHeading && !suspended;
  const lastFocused = useRef<{ id: number; focusKey: string | undefined } | null>(null);
  useEffect(() => {
    if (!canFocus) return;
    const previous = lastFocused.current;
    heading.current?.focus({ preventScroll: previous?.id === id && previous.focusKey === focusKey });
    lastFocused.current = { id, focusKey };
  }, [canFocus, focusKey, id]);
  const title = screen?.label ?? "Acceso restringido";
  useLayoutEffect(() => {
    const probe = sizingProbe.current!;
    const h1 = heading.current!;
    function measure() {
      const width = probe.getBoundingClientRect().width;
      if (width > 0) {
        const fontSize = parseFloat(getComputedStyle(probe).fontSize);
        h1.style.setProperty("--longest-word-em", String(width / fontSize));
      }
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [title]);

  const headingStyle: HeadingStyle = { "--longest-word-em": estimateLongestWordEm(title) };
  return <div className="@container/workspace">
    <title>{`${title} · Omega FYAG`}</title>
    {/* Leave room for the card as well as the sidebar when the root font grows. */}
    <div className="grid gap-6 md:@min-[36rem]/workspace:grid-cols-[15rem_minmax(0,1fr)]">
      <WorkspaceSidebar user={session.user} showDesktopProfile />
      <section className="@container min-w-0 rounded-2xl border border-separator bg-surface px-[min(1.5rem,2.5vw)] py-6 sm:px-6 md:@min-[36rem]/workspace:p-10">
        {/* Min-content measures the widest unbreakable segment at full size. */}
        <div aria-hidden="true" className="invisible h-0 overflow-hidden">
          <span className={`${headingTypography} block w-min text-[length:1.875rem]`} ref={sizingProbe}>{title}</span>
        </div>
        <h1
          className={`${headingTypography} text-[length:min(1.875rem,calc(100cqi/var(--longest-word-em)))] leading-[1.2]`}
          style={headingStyle}
          ref={heading}
          tabIndex={-1}
        >{title}</h1>
        <p className="mt-3 break-words">{screen?.description ?? "Tu perfil no tiene permiso para realizar esta acción. Solicita acceso a la persona administradora."}</p>
        {!screen && <Link className="mt-3 inline-flex min-h-11 items-center text-accent underline" to="/">Volver al inicio</Link>}
        {children}
      </section>
    </div>
  </div>;
}
