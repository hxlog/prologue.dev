import Link from "next/link";

import { copy } from "../../data/copy.js";

export const metadata = {
  title: copy.notFound.title,
};

/**
 * The static 404 page (output: "export" writes it to out/404.html, which
 * wrangler.jsonc's not_found_handling = "404-page" serves). Copy lives in
 * data/copy.js so the wording is editable with the rest of the chrome.
 */
export default function NotFound() {
  return (
    <main className="shell flex min-h-[60vh] flex-col items-start justify-center py-16">
      <p className="eyebrow">404</p>
      <h1 className="mt-3 text-title font-semibold">{copy.notFound.title}</h1>
      <p className="mt-3 max-w-md text-muted">{copy.notFound.description}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className="btn btn-primary">
          {copy.notFound.home}
        </Link>
        <Link href="/blog" className="btn btn-ghost">
          {copy.notFound.archive}
        </Link>
      </div>
    </main>
  );
}
