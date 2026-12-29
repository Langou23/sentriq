import type { AuthProfile } from "@/modules/auth";

export type QueryReply = { data: unknown; error: unknown };
export type QueryRecord = {
  table: string;
  operation: "select" | "insert" | "update";
  payload?: Record<string, unknown>;
  steps: { method: string; args: unknown[] }[];
};

export const agentId = "50000000-0000-4000-8000-000000000001";
export const otherAgentId = "50000000-0000-4000-8000-000000000002";
export const assignmentId = "50000000-0000-4000-8000-000000000101";
export const siteId = "50000000-0000-4000-8000-000000000201";
export const reportId = "50000000-0000-4000-8000-000000000301";
export const serverNow = "2026-11-15T12:00:00.000Z";

export function agentProfile(
  overrides: Partial<AuthProfile> = {},
): AuthProfile {
  return {
    id: agentId,
    badgeNumber: "000001",
    firstName: "Camille",
    lastName: "Tremblay",
    role: "agent",
    isActive: true,
    ...overrides,
  };
}

interface QueryChain extends PromiseLike<QueryReply> {
  select(columns: string): QueryChain;
  eq(column: string, value: unknown): QueryChain;
  is(column: string, value: unknown): QueryChain;
  not(column: string, operator: string, value: unknown): QueryChain;
  in(column: string, values: unknown[]): QueryChain;
  order(column: string, options: unknown): QueryChain;
  limit(count: number): QueryChain;
  insert(payload: Record<string, unknown>): QueryChain;
  update(payload: Record<string, unknown>): QueryChain;
  maybeSingle(): Promise<QueryReply>;
  single(): Promise<QueryReply>;
}

export function createForm(): FormData {
  const form = new FormData();
  form.set("assignmentId", assignmentId);
  form.set("title", "Patrol observation");
  form.set("category", "intrusion");
  form.set("severity", "modere");
  form.set("description", "An exterior door was open.");
  return form;
}

export function photoFile(): File {
  return new File(
    [
      new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0,
        1, 0, 0, 0, 1,
      ]),
    ],
    "camera.png",
    { type: "image/png" },
  );
}

export function reportRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: reportId,
    agent_id: agentId,
    site_id: siteId,
    work_session_id: null,
    title: "Patrol observation",
    description: "An exterior door was open.",
    category: "intrusion",
    severity: "modere",
    status: "ouvert",
    occurred_at: serverNow,
    created_at: serverNow,
    updated_at: serverNow,
    ...overrides,
  };
}

export function assignmentRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: assignmentId,
    site_id: siteId,
    site: {
      id: siteId,
      name: "Assigned test site",
      address: null,
      is_active: true,
    },
    ...overrides,
  };
}

export function pageRecord(overrides: Record<string, unknown> = {}) {
  return {
    ...reportRecord(),
    site_name: "Assigned test site",
    photos: [],
    ...overrides,
  };
}

export type UploadCall = {
  bucket: string;
  path: string;
  bytes: Uint8Array;
  options: Record<string, unknown>;
};

export function reply(data: unknown, error: unknown = null): QueryReply {
  return { data, error };
}

// Only the request-bound Supabase query transport is replaced, not the repository.
export function queryClient(
  plan:
    QueryReply[] | ((query: QueryRecord) => QueryReply | Promise<QueryReply>),
  options: { uploads?: QueryReply[] } = {},
) {
  const queries: QueryRecord[] = [];
  const uploads: UploadCall[] = [];
  const uploadReplies = options.uploads ? [...options.uploads] : null;
  const queued = Array.isArray(plan) ? [...plan] : [];
  const resolve = (query: QueryRecord) => {
    if (typeof plan === "function") return plan(query);
    const response = queued.shift();
    if (!response)
      throw new Error(`Unexpected ${query.operation} on ${query.table}`);
    return response;
  };

  const client = {
    async rpc(name: string, parameters: Record<string, unknown>) {
      const query: QueryRecord = {
        table: `rpc:${name}`,
        operation: "select",
        payload: parameters,
        steps: [],
      };
      queries.push(query);
      return resolve(query);
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(
            path: string,
            bytes: Uint8Array,
            uploadOptions: Record<string, unknown>,
          ) {
            uploads.push({ bucket, path, bytes, options: uploadOptions });
            if (!uploadReplies) return reply({ path });
            const next = uploadReplies.shift();
            if (!next) throw new Error("Unexpected Storage upload");
            return next;
          },
        };
      },
    },
    from(table: string): QueryChain {
      const query: QueryRecord = { table, operation: "select", steps: [] };
      queries.push(query);
      let response: Promise<QueryReply> | undefined;
      const finish = () => {
        response ??= Promise.resolve().then(() => resolve(query));
        return response;
      };
      const step = (method: string, args: unknown[]) => {
        query.steps.push({ method, args });
        return chain;
      };
      const chain: QueryChain = {
        select: (columns) => step("select", [columns]),
        eq: (column, value) => step("eq", [column, value]),
        is: (column, value) => step("is", [column, value]),
        not: (column, operator, value) =>
          step("not", [column, operator, value]),
        in: (column, values) => step("in", [column, values]),
        order: (column, options) => step("order", [column, options]),
        limit: (count) => step("limit", [count]),
        insert(payload) {
          query.operation = "insert";
          query.payload = payload;
          return step("insert", [payload]);
        },
        update(payload) {
          query.operation = "update";
          query.payload = payload;
          return step("update", [payload]);
        },
        maybeSingle() {
          step("maybeSingle", []);
          return finish();
        },
        single() {
          step("single", []);
          return finish();
        },
        then(onfulfilled, onrejected) {
          return finish().then(onfulfilled, onrejected);
        },
      };
      return chain;
    },
  };
  return { client, queries, uploads };
}
