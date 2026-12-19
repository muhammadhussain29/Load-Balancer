import { env } from "../config/env.js";
import { publish, subscribe } from "./bus.js";

export interface OrderEvent {
  type: "order.created" | "order.status_changed";
  orderId: string;
  userId: string;
  status: string;
  previousStatus?: string;
  total: number;
  itemCount: number;
  at: string;
  /** Replica that processed the change (clients may be connected elsewhere) */
  server_id: string;
}

export function publishOrderEvent(event: Omit<OrderEvent, "at" | "server_id">): void {
  publish("orders", { ...event, at: new Date().toISOString(), server_id: env.SERVER_ID });
}

export function onOrderEvent(handler: (event: OrderEvent) => void): () => void {
  return subscribe<OrderEvent>("orders", handler);
}
