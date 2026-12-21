import { cn } from "@/lib/utils";

export function Panel({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section className={cn("flex min-w-0 flex-col border-t border-border", className)} {...props} />
  );
}

export function PanelHeader({
  title, description, actions, className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 pt-5 pb-4", className)}>
      <div className="min-w-0">
        <h2 className="text-xl leading-[26px] font-semibold tracking-[-0.035em] text-foreground">{title}</h2>
        {description ? <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
