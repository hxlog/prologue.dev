import Link from "next/link";

export const metadata = {
  title: "页面不存在",
};

/**
 * The static 404 page (output: "export" writes it to out/404.html, which
 * wrangler.jsonc's not_found_handling = "404-page" serves). Copy lives in
 * inline so the wording stays next to the page that renders it.
 */
export default function NotFound() {
  return (
    <main className="shell flex min-h-[60vh] flex-col items-start justify-center py-16">
      <p className="eyebrow">404</p>
      <h1 className="mt-3 text-title font-semibold">{"页面不存在"}</h1>
      <p className="mt-3 max-w-md text-muted">{"这个地址没有对应的内容，可能已经改名、被移动或从未存在过。"}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className="btn btn-primary">
          {"返回首页"}
        </Link>
        <Link href="/blog" className="btn btn-ghost">
          {"查看归档"}
        </Link>
      </div>
    </main>
  );
}
