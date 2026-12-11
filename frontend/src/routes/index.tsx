import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

export const Route = createFileRoute("/")({ component: Home });

type Health = { status: string; database: "ok" | "not_configured" | "error" };

function Home() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<Health>("/health"),
    retry: false,
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center gap-3">
        <img src="/favicon.svg" alt="" className="size-10" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Shortlist</h1>
          <p className="text-sm text-muted-foreground">Everything we might buy for the house.</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">System check</CardTitle>
          <CardDescription>Scaffold is up. Login and items come next.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <StatusRow
            label="API"
            state={health.isPending ? "loading" : health.isError ? "bad" : "ok"}
          />
          <StatusRow
            label="Database"
            state={
              health.isPending
                ? "loading"
                : health.data?.database === "ok"
                  ? "ok"
                  : health.data?.database === "not_configured"
                    ? "pending"
                    : "bad"
            }
          />
        </CardContent>
      </Card>
    </main>
  );
}

function StatusRow({
  label,
  state,
}: {
  label: string;
  state: "loading" | "ok" | "bad" | "pending";
}) {
  return (
    <div className="flex items-center justify-between">
      <span>{label}</span>
      {state === "loading" && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      {state === "ok" && <CheckCircle2 className="size-4 text-green-600" />}
      {state === "pending" && <span className="text-muted-foreground">not configured yet</span>}
      {state === "bad" && <CircleAlert className="size-4 text-destructive" />}
    </div>
  );
}
