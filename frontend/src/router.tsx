import { MutationCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  // Any change the server has confirmed (a heart, a note, a status, an edit) may make a saved
  // take out of date, so re-check it (cheap: the server compares fingerprints, no Claude call).
  mutationCache: new MutationCache({
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["take"] }),
  }),
});

export const createAppRouter = () =>
  createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });
