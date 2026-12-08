import { describe, expectTypeOf, it } from "vitest";
import type {
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
  PaginationOptions,
} from "convex/server";
import type { GenericId } from "convex/values";
import {
  choice,
  Laya,
  noul,
  score,
  type DecisionResult,
  type RunQueryCtx,
} from "../../src/client/index.js";
import type { ComponentApi } from "../../src/component/_generated/component.js";

const laya = new Laya({} as ComponentApi);

const tickets = laya.index("tickets", {
  state: (doc: Record<string, unknown>) => doc,
  questions: {
    department: choice("Which team?", {
      billing: "Invoices and refunds",
      tech: "Bugs and outages",
      sales: "Pricing and plans",
    }),
    urgency: score("How urgent?", ["low", "medium", "high", "critical"]),
    refund: noul("Asking for a refund?"),
  },
});

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type MutationCtx = GenericMutationCtx<GenericDataModel>;
type TicketId = GenericId<"tickets">;

describe("Typed LayaIndex query and context enforcement", () => {
  it("enforces choice literals on list() and top() while rejecting invalid labels or missing label", () => {
    const opts: PaginationOptions = { numItems: 10, cursor: null };

    async function _checkFilters(ctx: QueryCtx) {
      await tickets.list(ctx, "department", { label: "billing" }, opts);
      await tickets.list(
        ctx,
        "department",
        { label: "tech", min: 0.7, max: 1, order: "desc" },
        opts,
      );
      await tickets.top(ctx, "department", { label: "sales", limit: 10 });

      // @ts-expect-error invalid choice label must fail to compile
      await tickets.list(ctx, "department", { label: "invalid" }, opts);

      // @ts-expect-error choice filter without label must fail to compile
      await tickets.list(ctx, "department", { min: 0.5 }, opts);

      // @ts-expect-error invalid choice label on top() must fail to compile
      await tickets.top(ctx, "department", { label: "bogus" });

      // @ts-expect-error choice top() without label must fail to compile
      await tickets.top(ctx, "department", { min: 0.5 });

      await tickets.list(ctx, "urgency", { min: 2.0 }, opts);
      await tickets.top(ctx, "urgency", { min: 1.5, max: 3, limit: 5 });

      // @ts-expect-error score question does not accept label filter
      await tickets.list(ctx, "urgency", { label: "high" }, opts);

      // @ts-expect-error score top() does not accept label filter
      await tickets.top(ctx, "urgency", { label: "high" });

      await tickets.list(ctx, "refund", { min: 0.8 }, opts);
      await tickets.top(ctx, "refund", { max: 0.2 });

      // @ts-expect-error noul question does not accept label filter
      await tickets.list(ctx, "refund", { label: "yes" }, opts);

      // @ts-expect-error noul top() does not accept label filter
      await tickets.top(ctx, "refund", { label: "yes" });
    }
    void _checkFilters;

    expectTypeOf<QueryCtx>().toMatchTypeOf<RunQueryCtx>();
  });

  it("enforces QueryCtx vs MutationCtx boundaries and narrows DecisionResult answers", () => {
    const opts: PaginationOptions = { numItems: 10, cursor: null };
    const docId = "doc_1" as TicketId;

    async function _checkCtx(qCtx: QueryCtx, mCtx: MutationCtx) {
      const res = await tickets.get(qCtx, { docId });
      expectTypeOf(res).toMatchTypeOf<
        DecisionResult<typeof tickets.config.questions>
      >();
      expectTypeOf(res.answers?.department.choice).toEqualTypeOf<
        "billing" | "tech" | "sales" | undefined
      >();
      expectTypeOf(res.answers?.urgency.level).toEqualTypeOf<
        "low" | "medium" | "high" | "critical" | undefined
      >();
      expectTypeOf(res.answers?.refund.noul).toEqualTypeOf<
        number | undefined
      >();

      // @ts-expect-error MutationCtx cannot be passed to get()
      await tickets.get(mCtx, { docId });

      // @ts-expect-error MutationCtx cannot be passed to getMany()
      await tickets.getMany(mCtx, { docIds: [docId] });

      // @ts-expect-error MutationCtx cannot be passed to list()
      await tickets.list(mCtx, "department", { label: "billing" }, opts);

      // @ts-expect-error MutationCtx cannot be passed to top()
      await tickets.top(mCtx, "department", { label: "billing" });

      // @ts-expect-error MutationCtx cannot be passed to needsReview()
      await tickets.needsReview(mCtx, { paginationOpts: opts });

      // @ts-expect-error QueryCtx cannot be passed to enqueue()
      await tickets.enqueue(qCtx, { docId, doc: {} });

      // @ts-expect-error QueryCtx cannot be passed to remove()
      await tickets.remove(qCtx, { docId });

      // @ts-expect-error QueryCtx cannot be passed to retry()
      await tickets.retry(qCtx, { docId, doc: {} });

      // @ts-expect-error QueryCtx cannot be passed to pruneStaleRevisions()
      await tickets.pruneStaleRevisions(qCtx);

      await tickets.pruneStaleRevisions(mCtx, { limit: 100 });
    }
    void _checkCtx;
  });
});
