"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Radio, RotateCcw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
}

type Status = "connecting" | "open" | "closed";

/** WebSocket endpoint of the load balancer (browser → LB → backend replica). */
function tickerUrl(): string {
  if (process.env.NEXT_PUBLIC_LB_WS_URL) return process.env.NEXT_PUBLIC_LB_WS_URL;
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.hostname}:9000/ws/ticker`;
}

/**
 * Live price ticker streamed over a WebSocket proxied by the load balancer.
 * Shows which backend replica holds the connection; ticks are produced by one
 * replica and fanned out to all of them through Redis.
 */
export function LiveTickerCard() {
  const [status, setStatus] = useState<Status>("connecting");
  const [replica, setReplica] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [seq, setSeq] = useState<number | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [attempt, setAttempt] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(tickerUrl());
    wsRef.current = ws;
    ws.onopen = () => setStatus("open");
    ws.onclose = () => setStatus("closed");
    ws.onerror = () => setStatus("closed");
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data));
      if (msg.type === "welcome") {
        setReplica(msg.server_id);
        if (msg.snapshot) {
          setQuotes(msg.snapshot.quotes);
          setSeq(msg.snapshot.seq);
          setSource(msg.snapshot.source);
        }
      } else if (msg.type === "tick") {
        setQuotes(msg.quotes);
        setSeq(msg.seq);
        setSource(msg.source);
      }
    };
    return () => ws.close();
  }, [attempt]);

  const reconnect = () => {
    wsRef.current?.close();
    setStatus("connecting");
    setReplica(null);
    setAttempt((a) => a + 1);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <Radio className="h-4 w-4" /> Live Ticker (WebSocket)
            </CardTitle>
            <CardDescription>
              Browser → load balancer → backend <span className="font-mono">/ws/ticker</span>. Reconnect to land on
              another replica.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={status === "open" ? "success" : status === "connecting" ? "warning" : "danger"}>
              {status === "open" ? "Connected" : status === "connecting" ? "Connecting" : "Disconnected"}
            </Badge>
            {replica && <Badge variant="outline">via {replica}</Badge>}
            <Button variant="outline" size="sm" onClick={reconnect}>
              <RotateCcw className="h-3.5 w-3.5" /> Reconnect
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {quotes.length === 0 ? (
          <p className="text-sm text-zinc-500">Waiting for ticks…</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {quotes.map((q) => {
                const up = q.change >= 0;
                return (
                  <div
                    key={q.symbol}
                    className="flex items-center justify-between rounded-lg border border-zinc-100 px-3 py-2 dark:border-zinc-900"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-200">{q.name}</p>
                      <p className="font-mono text-[11px] text-zinc-500">{q.symbol}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm font-semibold tabular-nums">${q.price.toFixed(2)}</p>
                      <p
                        className={`flex items-center justify-end gap-0.5 font-mono text-[11px] tabular-nums ${
                          up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                        {q.changePct.toFixed(2)}%
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-zinc-500">
              Tick #{seq} produced by <span className="font-mono">{source}</span> (ticker leader), delivered by{" "}
              <span className="font-mono">{replica}</span>.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
