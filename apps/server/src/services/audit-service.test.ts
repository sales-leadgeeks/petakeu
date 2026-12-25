import { beforeEach, describe, expect, it, vi } from "vitest";

import { AUDIT_EXPORT_MAX_ROWS, buildAuditWhere, iterateAuditLogs, type AuditLogItem } from "./audit-service";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query }) }));

function dbRow(id: string, timestampUtc: string) {
  return {
    id,
    timestamp_utc: timestampUtc,
    event: "post.uploads",
    request_id: null,
    user_id: "admin-1",
    action: "post",
    resource: null,
    resource_id: null,
    endpoint: "/api/v1/uploads",
    method: "POST",
    status_code: 201,
    ip_address: "127.0.0.1",
    user_agent: "vitest",
    details: null,
  };
}

async function collect(gen: AsyncGenerator<AuditLogItem>): Promise<AuditLogItem[]> {
  const items: AuditLogItem[] = [];
  for await (const item of gen) items.push(item);
  return items;
}

beforeEach(() => {
  query.mockReset();
});

describe("buildAuditWhere", () => {
  it("returns an empty clause without filters", () => {
    expect(buildAuditWhere({})).toEqual({ clause: "", values: [] });
  });

  it("numbers placeholders in filter order with table-qualified columns", () => {
    const where = buildAuditWhere({ action: "post", from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T00:00:00.000Z" });
    expect(where.clause).toBe(
      "WHERE position(lower($1) in lower(audit_logs.action)) > 0 AND audit_logs.timestamp >= $2 AND audit_logs.timestamp <= $3"
    );
    expect(where.values).toEqual(["post", "2026-10-01T00:00:00.000Z", "2026-10-31T00:00:00.000Z"]);
  });
});

describe("iterateAuditLogs", () => {
  it("exports the cap constant", () => {
    expect(AUDIT_EXPORT_MAX_ROWS).toBe(50_000);
  });

  it("pages same-millisecond rows with an id-based keyset subselect", async () => {
    // Both rows share 03:00:00.000 at millisecond precision; in the database
    // they differ only in microseconds (.000456 vs .000123).
    const idNewer = "7fffffff-0000-4000-8000-000000000001";
    const idOlder = "00000000-0000-4000-8000-000000000002";
    query
      .mockResolvedValueOnce({ rows: [dbRow(idNewer, "2026-10-25T03:00:00.000Z")] })
      .mockResolvedValueOnce({ rows: [dbRow(idOlder, "2026-10-25T03:00:00.000Z")] })
      .mockResolvedValueOnce({ rows: [] });

    const items = await collect(iterateAuditLogs({ action: "post" }, { batchSize: 1, maxRows: 10 }));

    expect(items.map((item) => item.id)).toEqual([idNewer, idOlder]);
    expect(items[0].timestamp).toBe("2026-10-25T03:00:00.000Z");
    expect(items[0]).not.toHaveProperty("timestamp_utc");

    const [firstSql, firstParams] = query.mock.calls[0] as [string, unknown[]];
    expect(firstSql).toContain("AS timestamp_utc");
    expect(firstSql).toContain("AT TIME ZONE 'UTC'");
    expect(firstSql).toContain("ORDER BY audit_logs.timestamp DESC, audit_logs.id DESC");
    expect(firstSql).not.toContain("(SELECT a.timestamp FROM audit_logs a WHERE a.id =");
    expect(firstParams).toEqual(["post", 1]);

    const [secondSql, secondParams] = query.mock.calls[1] as [string, unknown[]];
    expect(secondSql).toContain("(SELECT a.timestamp FROM audit_logs a WHERE a.id =");
    expect(secondSql).toContain("WHERE position(lower($1) in lower(audit_logs.action)) > 0 AND (audit_logs.timestamp, audit_logs.id) <");
    expect(secondParams).toEqual(["post", idNewer, 1]);

    const [, thirdParams] = query.mock.calls[2] as [string, unknown[]];
    expect(thirdParams).toEqual(["post", idOlder, 1]);
  });

  it("stops after a short batch", async () => {
    query.mockResolvedValueOnce({
      rows: [dbRow("a0000000-0000-4000-8000-000000000001", "2026-10-25T03:00:00.000Z")],
    });

    const items = await collect(iterateAuditLogs({}, { batchSize: 5, maxRows: 100 }));

    expect(items).toHaveLength(1);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("respects maxRows and shrinks the last LIMIT", async () => {
    query
      .mockResolvedValueOnce({
        rows: [
          dbRow("a0000000-0000-4000-8000-000000000003", "2026-10-25T03:00:03.000Z"),
          dbRow("a0000000-0000-4000-8000-000000000002", "2026-10-25T03:00:02.000Z"),
        ],
      })
      .mockResolvedValueOnce({
        rows: [dbRow("a0000000-0000-4000-8000-000000000001", "2026-10-25T03:00:01.000Z")],
      });

    const items = await collect(iterateAuditLogs({}, { batchSize: 2, maxRows: 3 }));

    expect(items).toHaveLength(3);
    expect(query).toHaveBeenCalledTimes(2);
    const [, secondParams] = query.mock.calls[1] as [string, unknown[]];
    expect(secondParams).toEqual(["a0000000-0000-4000-8000-000000000002", 1]);
  });
});
