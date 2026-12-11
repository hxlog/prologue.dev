/**
 * Shared visual primitives for the route skeletons.
 *
 * The route shapes deliberately reuse the production surface tokens (.card,
 * .shadow-card, prose measure) instead of inventing a second design. Bars use
 * 1lh/1.15cap so they sit on the same line pitch as the text they replace; the
 * media/quote/code/table blocks mimic the real article's block anatomy.
 */

export function Line({ as: Tag = "div", lines = 1, widths = [100], className = "", block }) {
  const style = { "--skel-lines": String(lines) };
  for (let index = 0; index < Math.min(widths.length, 5); index += 1) {
    const value = typeof widths[index] === "number" ? widths[index] + "%" : widths[index];
    style["--skel-w" + (index + 1)] = String(value);
  }
  return (
    <Tag
      className={"skel-text " + className}
      style={style}
      data-skel-block={block}
      aria-hidden="true"
    />
  );
}

export function Block({ className = "" }) {
  return <div className={"skel-block " + className} aria-hidden="true" />;
}

export function CardSkeleton({ className = "" }) {
  return (
    <article
      className={"card skel-card p-5 " + className}
      data-skel-anchor="card"
      aria-hidden="true"
    >
      <Line className="text-xs" widths={[36]} />
      <Line className="mt-2.5 text-lg" lines={2} widths={[96, 58]} />
      <Line className="mt-2 text-sm" lines={3} widths={[100, 92, 64]} />
      <div className="mt-auto pt-4">
        <Block className="h-6 w-16 rounded-pill" />
      </div>
    </article>
  );
}

function ratioStyle(ratio) {
  const match = String(ratio || "16x9").match(/(\d+)\s*x\s*(\d+)/i);
  if (!match) return { aspectRatio: "16 / 9" };
  return { aspectRatio: match[1] + " / " + match[2] };
}

export function MediaSkeleton({ ratio = "16x9", className = "", hero = false }) {
  return (
    <div
      className={"skel-media img-skeleton " + className}
      style={ratioStyle(ratio)}
      data-skel-block="media"
      data-skel-hero={hero ? "true" : undefined}
      aria-hidden="true"
    />
  );
}

export function QuoteSkeleton({ lines = 2, className = "" }) {
  return (
    <div className={"skel-quote " + className} data-skel-block="quote" aria-hidden="true">
      <Line className="text-[1.0625rem]" lines={lines} widths={[100, 94, 68]} />
    </div>
  );
}

export function CodeSkeleton({ lines = 4, className = "" }) {
  return (
    <div className={"skel-code " + className} data-skel-block="code" aria-hidden="true">
      <Line className="font-mono text-sm" lines={lines} widths={[92, 78, 86, 62]} />
    </div>
  );
}

export function ListSkeleton({ items = 3, className = "" }) {
  return (
    <div className={"skel-list " + className} data-skel-block="list" aria-hidden="true">
      {Array.from({ length: items }, (_, index) => (
        <div key={index} className="skel-list-row">
          <span className="skel-list-dot" aria-hidden="true" />
          <Line className="flex-1 text-[1.0625rem]" widths={[86]} />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 3, className = "" }) {
  return (
    <div className={"skel-table " + className} data-skel-block="table" aria-hidden="true">
      <div className="skel-table-row skel-table-head">
        <Block className="h-3 w-full" />
        <Block className="h-3 w-full" />
        <Block className="h-3 w-2/3" />
      </div>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skel-table-row">
          <Block className="h-3 w-full" />
          <Block className="h-3 w-3/4" />
          <Block className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function AvatarSkeleton({ size = 100, className = "" }) {
  return (
    <div
      className={"skel-avatar " + className}
      style={{ width: size, height: size }}
      data-skel-block="avatar"
      aria-hidden="true"
    />
  );
}
