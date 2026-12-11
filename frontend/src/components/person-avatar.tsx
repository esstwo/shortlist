import { cn } from "@/lib/utils";
import { personStyle } from "@/lib/auth";

export function PersonAvatar({
  person,
  people,
  className,
}: {
  person: string;
  people: string[];
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
        personStyle(person, people),
        className,
      )}
    >
      {person.charAt(0).toUpperCase()}
    </span>
  );
}
