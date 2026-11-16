import { useLayoutEffect, useRef } from "react";
import { Link, redirect, useLoaderData, type LoaderFunctionArgs, type MetaFunction } from "react-router";
import { destinations, isNavigationRole, profiles } from "./role-navigation";
import { WorkspaceNavigation } from "./workspace-navigation";

export function loader({ params }: LoaderFunctionArgs) {
  const { role = "", section } = params;
  if (!isNavigationRole(role)) throw new Response(null, { status: 404 });
  const items = destinations(role);
  if (!section) throw redirect(`/vista-previa/${role}/${items[0].id}`);
  const current = items.find(item => item.id === section);
  if (!current) throw new Response(null, { status: 404 });
  return { role, current };
}

export const meta: MetaFunction<typeof loader> = ({ loaderData: data }) => [
  { title: data ? `${data.current.label} · ${profiles[data.role].label} · Omega` : "Página no disponible · Omega" },
];

export default function NavigationPreview() {
  const { role, current } = useLoaderData<typeof loader>();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, [role, current.id]);

  return (
    <>
      <Link className="inline-flex min-h-11 items-center text-accent underline" to="/">Cambiar perfil de ejemplo</Link>
      <div className="mt-4 grid gap-6 md:grid-cols-[15rem_1fr]">
        <aside className="space-y-4">
          <p className="text-sm font-semibold text-muted">Perfil de ejemplo · {profiles[role].label}</p>
          <WorkspaceNavigation role={role} basePath={`/vista-previa/${role}`} />
        </aside>
        <section className="min-w-0 rounded-2xl border border-separator bg-surface p-6 md:p-10">
          <h1 className="text-3xl font-semibold tracking-tight" ref={heading} tabIndex={-1}>{current.label}</h1>
          <p className="mt-3 text-muted">{current.description}</p>
        </section>
      </div>
    </>
  );
}
