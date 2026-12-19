import {
  buildSchema,
  getNamedType,
  getNullableType,
  GraphQLError,
  isInterfaceType,
  isListType,
  isObjectType,
  Kind,
  type GraphQLField,
  type GraphQLNamedType,
  type ASTVisitor,
  type FieldNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
} from "graphql";
import type { Prisma } from "../../generated/prisma/client.js";
import { centsToAmount } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";
import type { AuthUser } from "../../middleware/auth.js";

/**
 * Read-only GraphQL API over the catalogue (public) and users/orders (RBAC: self or admin).
 * Resolvers are plain objects whose fields may be functions; graphql's default resolver
 * calls them with (args, context), which keeps nested lookups lazy: a field is only
 * queried from the database when the client selects it.
 */
export const typeDefs = /* GraphQL */ `
  enum ProductSort { NEWEST PRICE_ASC PRICE_DESC RATING NAME }

  type Query {
    "Active products, filtered and paginated (first ≤ 50)"
    products(search: String, category: String, sort: ProductSort = NEWEST, first: Int = 20, offset: Int = 0): ProductConnection!
    product(id: ID, slug: String): Product
    categories: [Category!]!
    "The authenticated user (null without a Bearer token)"
    me: User
    "Admins: any user; customers: only themselves"
    user(id: ID!): User
  }

  type ProductConnection { totalCount: Int!, nodes: [Product!]! }

  type Product {
    id: ID!
    sku: String!
    slug: String!
    name: String!
    description: String!
    price: Float!
    currency: String!
    stock: Int!
    imageUrl: String
    rating: Float!
    ratingCount: Int!
    category: Category!
    reviews(first: Int = 5): [Review!]!
  }

  type Category {
    id: ID!
    slug: String!
    name: String!
    description: String
    productCount: Int!
    products(first: Int = 10): [Product!]!
  }

  type Review { id: ID!, rating: Int!, comment: String, author: String!, createdAt: String! }

  type User {
    id: ID!
    email: String!
    name: String!
    role: String!
    createdAt: String!
    orders(first: Int = 5): [Order!]!
  }

  type Order { id: ID!, status: String!, total: Float!, itemCount: Int!, createdAt: String! }
`;

export const schema = buildSchema(typeDefs);

export type GraphQLContext = { user: AuthUser | null };

const clamp = (n: number | undefined, max: number) => Math.min(Math.max(n ?? max, 0), max);

type ProductRow = Prisma.ProductGetPayload<object>;
type CategoryRow = Prisma.CategoryGetPayload<object>;

function product(p: ProductRow) {
  return {
    id: p.id,
    sku: p.sku,
    slug: p.slug,
    name: p.name,
    description: p.description,
    price: centsToAmount(p.priceCents),
    currency: "USD",
    stock: p.stock,
    imageUrl: p.imageUrl,
    rating: Number(p.ratingAvg.toFixed(2)),
    ratingCount: p.ratingCount,
    category: async () => category(await db().category.findUniqueOrThrow({ where: { id: p.categoryId } })),
    reviews: async ({ first }: { first?: number }) => {
      const reviews = await db().review.findMany({
        where: { productId: p.id },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: clamp(first, 50),
      });
      return reviews.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        author: r.user.name,
        createdAt: r.createdAt.toISOString(),
      }));
    },
  };
}

function category(c: CategoryRow) {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    description: c.description,
    productCount: () => db().product.count({ where: { categoryId: c.id, isActive: true } }),
    products: async ({ first }: { first?: number }) =>
      (
        await db().product.findMany({
          where: { categoryId: c.id, isActive: true },
          orderBy: { name: "asc" },
          take: clamp(first, 50),
        })
      ).map(product),
  };
}

function user(u: Prisma.UserGetPayload<object>) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    createdAt: u.createdAt.toISOString(),
    orders: async ({ first }: { first?: number }) => {
      const orders = await db().order.findMany({
        where: { userId: u.id },
        include: { items: true },
        orderBy: { createdAt: "desc" },
        take: clamp(first, 50),
      });
      return orders.map((o) => ({
        id: o.id,
        status: o.status,
        total: centsToAmount(o.totalCents),
        itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
        createdAt: o.createdAt.toISOString(),
      }));
    },
  };
}

const SORTS: Record<string, Prisma.ProductOrderByWithRelationInput> = {
  NEWEST: { createdAt: "desc" },
  PRICE_ASC: { priceCents: "asc" },
  PRICE_DESC: { priceCents: "desc" },
  RATING: { ratingAvg: "desc" },
  NAME: { name: "asc" },
};

export const rootValue = {
  products: async (args: { search?: string; category?: string; sort?: string; first?: number; offset?: number }) => {
    const where: Prisma.ProductWhereInput = {
      isActive: true,
      ...(args.search ? { name: { contains: args.search, mode: "insensitive" } } : {}),
      ...(args.category ? { category: { slug: args.category } } : {}),
    };
    const [totalCount, rows] = await Promise.all([
      db().product.count({ where }),
      db().product.findMany({
        where,
        orderBy: SORTS[args.sort ?? "NEWEST"] ?? SORTS.NEWEST,
        take: clamp(args.first, 50),
        skip: Math.max(args.offset ?? 0, 0),
      }),
    ]);
    return { totalCount, nodes: rows.map(product) };
  },
  product: async (args: { id?: string; slug?: string }) => {
    if (!args.id && !args.slug) throw new GraphQLError("Provide id or slug", { extensions: { code: "BAD_USER_INPUT" } });
    const uuid = /^[0-9a-f-]{36}$/i;
    if (args.id && !uuid.test(args.id)) return null;
    const p = await db().product.findFirst({
      where: { isActive: true, ...(args.id ? { id: args.id } : { slug: args.slug }) },
    });
    return p ? product(p) : null;
  },
  categories: async () => (await db().category.findMany({ orderBy: { name: "asc" } })).map(category),
  me: async (_args: unknown, ctx: GraphQLContext) => {
    if (!ctx.user) return null;
    const u = await db().user.findUnique({ where: { id: ctx.user.id } });
    return u ? user(u) : null;
  },
  user: async (args: { id: string }, ctx: GraphQLContext) => {
    if (!ctx.user) throw new GraphQLError("Authentication required", { extensions: { code: "UNAUTHENTICATED" } });
    if (ctx.user.role !== "ADMIN" && ctx.user.id !== args.id) {
      throw new GraphQLError("You may only read your own user", { extensions: { code: "FORBIDDEN" } });
    }
    if (!/^[0-9a-f-]{36}$/i.test(args.id)) return null;
    const u = await db().user.findUnique({ where: { id: args.id } });
    return u ? user(u) : null;
  },
};

/**
 * Rejects queries whose estimated cost exceeds `maxCost`. Depth alone doesn't bound work:
 * aliases and wide list fan-out (`categories → products(first: 50) → reviews(first: 50)`)
 * multiply database queries without nesting deeper. Each selected field costs its
 * multiplier, the product of the list sizes above it: a field's `first` argument (literal,
 * or the cap of 50 for variables), its schema default, or `defaultListSize` for plain
 * list fields. `nodes` of a connection inherits the connection's `first`.
 */
export function costLimit(maxCost: number, defaultListSize = 20, maxPageSize = 50) {
  return (context: ValidationContext): ASTVisitor => {
    const schema = context.getSchema();
    const fragments = new Map<string, FragmentDefinitionNode>();
    for (const def of context.getDocument().definitions) {
      if (def.kind === Kind.FRAGMENT_DEFINITION) fragments.set(def.name.value, def);
    }
    const pageSize = (field: FieldNode, def: GraphQLField<unknown, unknown>): number | undefined => {
      const arg = field.arguments?.find((a) => a.name.value === "first");
      if (arg) return arg.value.kind === Kind.INT ? Math.min(Number(arg.value.value), maxPageSize) : maxPageSize;
      const fallback = def.args.find((a) => a.name === "first")?.defaultValue;
      return typeof fallback === "number" ? fallback : undefined;
    };
    const costOf = (
      set: SelectionSetNode | undefined,
      parent: GraphQLNamedType | undefined,
      multiplier: number,
      seen: Set<string>,
    ): number => {
      if (!set || !(isObjectType(parent) || isInterfaceType(parent))) return 0;
      let total = 0;
      for (const sel of set.selections) {
        if (sel.kind === Kind.FIELD) {
          if (sel.name.value.startsWith("__")) continue;
          const def = parent.getFields()[sel.name.value];
          if (!def) continue;
          const size = pageSize(sel, def);
          let m = multiplier;
          if (size !== undefined) m *= Math.max(size, 1);
          else if (isListType(getNullableType(def.type)) && sel.name.value !== "nodes") m *= defaultListSize;
          total += m + costOf(sel.selectionSet, getNamedType(def.type), m, seen);
        } else if (sel.kind === Kind.INLINE_FRAGMENT) {
          const type = sel.typeCondition ? schema.getType(sel.typeCondition.name.value) : parent;
          total += costOf(sel.selectionSet, type ?? undefined, multiplier, seen);
        } else if (sel.kind === Kind.FRAGMENT_SPREAD && !seen.has(sel.name.value)) {
          const frag = fragments.get(sel.name.value);
          const type = frag ? schema.getType(frag.typeCondition.name.value) : undefined;
          total += costOf(frag?.selectionSet, type ?? undefined, multiplier, new Set([...seen, sel.name.value]));
        }
      }
      return total;
    };
    return {
      OperationDefinition(node) {
        const root = node.operation === "query" ? schema.getQueryType() : undefined;
        const cost = costOf(node.selectionSet, root ?? undefined, 1, new Set());
        if (cost > maxCost) {
          context.reportError(
            new GraphQLError(`Query cost ${cost} exceeds the maximum of ${maxCost}`, {
              extensions: { code: "QUERY_TOO_EXPENSIVE", cost, maxCost },
            }),
          );
        }
      },
    };
  };
}

/** Rejects queries nested deeper than `maxDepth` (protects against expensive nesting). */
export function depthLimit(maxDepth: number) {
  return (context: ValidationContext): ASTVisitor => {
    const fragments = new Map<string, FragmentDefinitionNode>();
    for (const def of context.getDocument().definitions) {
      if (def.kind === Kind.FRAGMENT_DEFINITION) fragments.set(def.name.value, def);
    }
    const depthOf = (set: SelectionSetNode | undefined, depth: number, seen: Set<string>): number => {
      if (!set) return depth;
      let max = depth;
      for (const sel of set.selections) {
        if (sel.kind === Kind.FIELD) {
          const field = sel as FieldNode;
          if (field.name.value.startsWith("__")) continue;
          max = Math.max(max, depthOf(field.selectionSet, depth + 1, seen));
        } else if (sel.kind === Kind.INLINE_FRAGMENT) {
          max = Math.max(max, depthOf(sel.selectionSet, depth, seen));
        } else if (sel.kind === Kind.FRAGMENT_SPREAD && !seen.has(sel.name.value)) {
          const frag = fragments.get(sel.name.value);
          max = Math.max(max, depthOf(frag?.selectionSet, depth, new Set([...seen, sel.name.value])));
        }
      }
      return max;
    };
    return {
      OperationDefinition(node) {
        const depth = depthOf(node.selectionSet, 0, new Set());
        if (depth > maxDepth) {
          context.reportError(new GraphQLError(`Query depth ${depth} exceeds the maximum of ${maxDepth}`));
        }
      },
    };
  };
}
