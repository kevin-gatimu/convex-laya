import { describe, expectTypeOf, it } from "vitest";
import type {
  GenericMutationCtx,
  GenericQueryCtx,
  GenericDataModel,
} from "convex/server";
import {
  choice,
  defineQuestions,
  Laya,
  noul,
  score,
  type DecisionResponse,
  type MinConfidenceMap,
  type RunActionCtx,
} from "../../src/client/index.js";
import type { ComponentApi } from "../../src/component/_generated/component.js";

const ticketQuestions = defineQuestions({
  department: choice("Which team should handle this ticket?", {
    billing: "Invoices, charges, refunds",
    tech: "Bugs, outages, login problems",
    sales: "Pricing, upgrades, new purchases",
  }),
  urgency: score("How urgent is this ticket?", [
    "low",
    "medium",
    "high",
    "critical",
  ]),
  refund: noul("Is the customer explicitly asking for a refund?"),
});

describe("Question builder type inference", () => {
  it("narrows choice unions, score levels, and noul probabilities", () => {
    type TicketPrediction = DecisionResponse<typeof ticketQuestions>;
    expectTypeOf<
      TicketPrediction["answers"]["department"]["choice"]
    >().toEqualTypeOf<"billing" | "tech" | "sales">();
    expectTypeOf<
      TicketPrediction["answers"]["urgency"]["score"]
    >().toEqualTypeOf<number>();
    expectTypeOf<
      TicketPrediction["answers"]["urgency"]["level"]
    >().toEqualTypeOf<"low" | "medium" | "high" | "critical" | undefined>();
    expectTypeOf<
      TicketPrediction["answers"]["refund"]["noul"]
    >().toEqualTypeOf<number>();
    expectTypeOf<
      TicketPrediction["answers"]["refund"]["noul"]
    >().not.toEqualTypeOf<boolean>();
  });

  it("validates MinConfidenceMap bucket keys at compile time", () => {
    const validMap: MinConfidenceMap = {
      "choice:3-5": 0.85,
      "score:2-5": 0.7,
      noul: 0.75,
      default: 0.6,
    };
    expectTypeOf(validMap).toMatchTypeOf<MinConfidenceMap>();

    const invalidMap: MinConfidenceMap = {
      // @ts-expect-error invalid bucket key must fail typecheck
      "choice:bogus": 0.5,
    };
    void invalidMap;
  });

  it("restricts laya.decide() to ActionCtx and rejects QueryCtx and MutationCtx", () => {
    const laya = new Laya({} as ComponentApi);
    type QueryCtx = GenericQueryCtx<GenericDataModel>;
    type MutationCtx = GenericMutationCtx<GenericDataModel>;

    expectTypeOf<RunActionCtx>().not.toMatchTypeOf<QueryCtx>();
    expectTypeOf<QueryCtx>().not.toMatchTypeOf<RunActionCtx>();
    expectTypeOf<MutationCtx>().not.toMatchTypeOf<RunActionCtx>();

    async function _check(qCtx: QueryCtx, mCtx: MutationCtx) {
      // @ts-expect-error QueryCtx cannot run actions
      await laya.decide(qCtx, { state: "hi", questions: ticketQuestions });
      // @ts-expect-error MutationCtx cannot run actions
      await laya.decide(mCtx, { state: "hi", questions: ticketQuestions });
    }
    void _check;
  });
});
