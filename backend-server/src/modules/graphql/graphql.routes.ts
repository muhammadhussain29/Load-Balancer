import { Router } from "express";
import { specifiedRules } from "graphql";
import { createHandler } from "graphql-http/lib/use/express";
import { verifyAccessToken } from "../../lib/tokens.js";
import { costLimit, depthLimit, rootValue, schema, type GraphQLContext } from "./schema.js";

export const graphqlRouter = Router();

const handler = createHandler({
  schema,
  rootValue,
  validationRules: [...specifiedRules, depthLimit(6), costLimit(2000)],
  context: (req) => {
    const value = req.raw.headers.authorization;
    const [scheme, token] = (value ?? "").split(" ");
    let ctx: GraphQLContext = { user: null };
    if (scheme?.toLowerCase() === "bearer" && token) {
      try {
        ctx = { user: verifyAccessToken(token) };
      } catch {
        /* anonymous */
      }
    }
    return { ...ctx };
  },
});

/** GraphQL over HTTP (GET for queries, POST with application/json). */
graphqlRouter.all("/graphql", handler);
