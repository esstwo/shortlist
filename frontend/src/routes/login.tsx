import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PersonAvatar } from "@/components/person-avatar";
import { ApiError } from "@/lib/api";
import { choosePerson, login, meQuery, type Me } from "@/lib/auth";

export const Route = createFileRoute("/login")({
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery).catch(() => null);
    if (me?.person) throw redirect({ to: "/" });
    return { me };
  },
  component: LoginPage,
});

function LoginPage() {
  const { me } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [people, setPeople] = useState<string[] | null>(me ? me.people : null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-accent/60 to-background p-6">
      <div className="w-full max-w-sm space-y-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <img src="/favicon.svg" alt="" className="size-14 drop-shadow-sm" />
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Shortlist</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Everything we might buy for the house.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          {people === null ? (
            <PasswordStep
              notice={notice}
              onSuccess={(data) => {
                queryClient.setQueryData(meQuery.queryKey, data);
                setNotice(null);
                setPeople(data.people);
              }}
            />
          ) : (
            <WhoStep
              people={people}
              onExpired={() => {
                queryClient.removeQueries({ queryKey: meQuery.queryKey });
                setNotice("Your session expired. Enter the password again.");
                setPeople(null);
              }}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function PasswordStep({
  notice,
  onSuccess,
}: {
  notice: string | null;
  onSuccess: (me: Me) => void;
}) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const mutation = useMutation({ mutationFn: login, onSuccess });

  const error =
    mutation.error instanceof ApiError
      ? mutation.error.message
      : mutation.error
        ? "Couldn't reach the server. Try again in a moment."
        : notice;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (password) mutation.mutate(password);
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input
            id="password"
            type={show ? "text" : "password"}
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (mutation.isError) mutation.reset();
            }}
            aria-invalid={!!error}
            aria-describedby={error ? "password-error" : undefined}
            className="h-11 pr-11 text-base"
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
            aria-label={show ? "Hide password" : "Show password"}
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
        {error && (
          <p id="password-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <Button
        type="submit"
        className="h-11 w-full text-base"
        disabled={!password || mutation.isPending}
      >
        {mutation.isPending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <>
            Continue <ArrowRight className="size-4" />
          </>
        )}
      </Button>
    </form>
  );
}

function WhoStep({ people, onExpired }: { people: string[]; onExpired: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const mutation = useMutation({
    mutationFn: choosePerson,
    onSuccess: (data) => {
      queryClient.setQueryData(meQuery.queryKey, data);
      navigate({ to: "/" });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) onExpired();
    },
  });

  return (
    <div className="space-y-4">
      <div className="text-center">
        <h2 className="text-lg font-semibold">Who's this?</h2>
        <p className="text-sm text-muted-foreground">So we know who added what.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {people.map((person) => (
          <button
            key={person}
            type="button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(person)}
            className="flex flex-col items-center gap-3 rounded-xl border bg-background p-5 transition hover:border-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {mutation.isPending && mutation.variables === person ? (
              <Loader2 className="size-12 animate-spin text-muted-foreground" />
            ) : (
              <PersonAvatar person={person} people={people} className="size-12 text-xl" />
            )}
            <span className="font-medium">{person}</span>
          </button>
        ))}
      </div>
      {mutation.isError &&
        !(mutation.error instanceof ApiError && mutation.error.status === 401) && (
          <p role="alert" className="text-center text-sm text-destructive">
            Something went wrong. Try again.
          </p>
        )}
    </div>
  );
}
