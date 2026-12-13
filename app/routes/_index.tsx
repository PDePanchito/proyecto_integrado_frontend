import { Link, Navigate, useOutletContext, type MetaFunction } from "react-router";
import type { SessionView } from "../features/auth/session";
import { destinations, profiles } from "../features/navigation/role-navigation";

export const meta: MetaFunction = () => [{ title: "Inicio · Omega FYAG" }];

export default function Index() {
  const session = useOutletContext<SessionView | undefined>();
  if (session) {
    const landing = destinations(session.user.role)[0];
    return <Navigate replace to={landing.target ?? `/panel/${landing.id}`} />;
  }
  if (!import.meta.env.DEV) {
    return (
      <section>
        <h1 className="text-3xl font-semibold">Frío y Agroindustria</h1>
        <p className="mt-3 text-muted">El acceso a la plataforma estará disponible cuando se habilite el inicio de sesión.</p>
      </section>
    );
  }

  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">Perfiles de ejemplo</h1>
      <p className="mt-3 text-muted">Elige un perfil para probar su navegación sin iniciar sesión.</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {Object.entries(profiles).map(([role, profile]) => (
          <li key={role}>
            <Link to={`/vista-previa/${role}/${profile.sections[0]}`}
              className="flex min-h-16 items-center justify-between rounded-xl border border-separator bg-surface px-5 py-3 font-semibold hover:border-accent focus-visible:outline-2 focus-visible:outline-focus">
              {profile.label}<span aria-hidden="true">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
