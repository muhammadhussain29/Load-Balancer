import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

// Enables `.openapi()` metadata on every schema so docs are generated from the
// same schemas that validate requests.
extendZodWithOpenApi(z);

export { z };

export const uuidParam = z.object({
  id: z.string().uuid().openapi({ description: "Resource id (UUID)" }),
});

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
