"use client";
import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Screen } from "./screens";
import { SlidingIndicator } from "./sliding-indicator";
export function Data({
  page,
  compact = false,
  dashboard = false,
}: {
  page: Screen;
  compact?: boolean;
  dashboard?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const [sort, setSort] = useState({ index: -1, dir: 1 });
  const body = useRef<HTMLTableSectionElement>(null);
  const previousStatus = useRef(status);
  useLayoutEffect(() => {
    const changed = previousStatus.current !== status;
    previousStatus.current = status;
    if (
      !changed ||
      !body.current ||
      body.current.closest(".model") ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const animation = body.current.animate(
      [
        { opacity: 0.6, transform: "translateY(5px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 200, easing: "cubic-bezier(.2,.75,.25,1)" },
    );
    return () => animation.cancel();
  }, [status]);
  const { rows = [], columns = [], targets = [], title } = page;
  const options = columns.includes("Status")
    ? dashboard && title === "Projects" && !rows.length
      ? ["Active", "Completed"]
      : [...new Set(rows.map((r) => r[columns.indexOf("Status")]))]
    : [];
  const results = rows
    .map((row, i) => ({ row, target: targets[i] }))
    .filter(
      ({ row }) =>
        (status === "All" || row[columns.indexOf("Status")] === status) &&
        row.join(" ").toLowerCase().includes(query.toLowerCase()),
    );
  if (sort.index >= 0)
    results.sort(
      (a, b) =>
        sort.dir *
        a.row[sort.index]
          .replaceAll(",", "")
          .localeCompare(b.row[sort.index].replaceAll(",", ""), "en", {
            numeric: true,
          }),
    );
  return (
    <section className="panel records">
      <div className="record-head">
        <div>
          <h2>{compact ? title : "Records"}</h2>
          {compact && <p>{page.subtitle}</p>}
        </div>
        {!compact && (
          <input
            type="search"
            aria-label={"Filter " + title}
            placeholder="Filter records…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {compact && !dashboard && title === "Change Orders" ? (
          <Link href="orders" className="action">
            View all <ArrowRight />
          </Link>
        ) : (
          options.length > 0 && (
            <div className="segments">
              {["All", ...options].map((s) => (
                <button
                  key={s}
                  aria-pressed={status === s}
                  onClick={() => setStatus(s)}
                >
                  {s}{" "}
                  <span>
                    {s === "All"
                      ? rows.length
                      : rows.filter((r) => r[columns.indexOf("Status")] === s)
                          .length}
                  </span>
                </button>
              ))}
              <SlidingIndicator active={status} underline />
            </div>
          )
        )}
      </div>
      {!results.length && !dashboard ? (
        <p role="status" className="p-5">
          No matching records.{" "}
          <button
            className="underline"
            onClick={() => {
              setQuery("");
              setStatus("All");
            }}
          >
            Reset filters
          </button>
        </p>
      ) : (
        <table>
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th
                  className={
                    /[$₹]/.test(rows[0]?.[i] ?? "") ? "text-right" : ""
                  }
                  scope="col"
                  key={c}
                  aria-sort={
                    sort.index === i
                      ? sort.dir === 1
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    onClick={() =>
                      setSort({
                        index: i,
                        dir: sort.index === i ? -sort.dir : 1,
                      })
                    }
                  >
                    {c}
                    {sort.index === i ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={body}>
            {!results.length && (
              <tr>
                <td colSpan={columns.length} className="empty-row">
                  {rows.length ? (
                    <button onClick={() => setStatus("All")}>
                      Clear filter
                    </button>
                  ) : title === "Projects" ? (
                    "No projects available yet."
                  ) : (
                    "No change orders available yet."
                  )}
                </td>
              </tr>
            )}
            {results.map(({ row, target }) => (
              <tr key={row.join()}>
                {row.map((v, i) => (
                  <td
                    key={i}
                    data-col={columns[i]}
                    className={/[$₹]/.test(v) ? "cash" : ""}
                  >
                    {!i && target ? (
                      <Link href={target}>{v}</Link>
                    ) : columns[i] === "Accepted" && v.includes("/") ? (
                      <>
                        {v}
                        <progress
                          aria-label="Accepted deliverables"
                          value={v.split("/")[0]}
                          max={v.split("/")[1]}
                        />
                      </>
                    ) : ["Status", "Approval", "State"].includes(columns[i]) ? (
                      <span className="state" data-status={v}>
                        {v}
                      </span>
                    ) : columns[i] === "Client" ? (
                      <>
                        <i>{v[0]}</i>
                        {v}
                      </>
                    ) : (
                      v
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
