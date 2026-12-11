import { Link } from "react-router";
import { registerHref } from "./job-register-query";

export const registerLinkStyle = "inline-flex min-h-11 items-center rounded-lg px-2 text-accent underline focus-visible:outline-2 focus-visible:outline-focus";

export function JobPagination({ params, page, total, limit, pastEnd, href = registerHref }: {
  params: URLSearchParams; page: number; total: number; limit: number; pastEnd: boolean; href?: typeof registerHref;
}) {
  const last = Math.ceil(total / limit);
  return <nav aria-label="Páginas de obras" className="flex flex-wrap items-center gap-x-3">
    <span role="status">Página {page} de {last} · Total de obras: {total}</span>
    {pastEnd
      ? <Link className={registerLinkStyle} to={href(params, last)}>Ir a la última página con obras</Link>
      : <>
        {page > 1 && <Link className={registerLinkStyle} to={href(params, page - 1)}>Anterior</Link>}
        {page < last &&
          <Link className={registerLinkStyle} to={href(params, page + 1)}>Siguiente</Link>}
      </>}
  </nav>;
}
