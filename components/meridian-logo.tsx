import type { HTMLAttributes, SVGProps } from "react";
import { cn } from "@/lib/utils";

/** Mountain mark shared by account entry and navigation. */
export function MeridianMark({
  className,
  accentClassName = "fill-brand",
  ...props
}: SVGProps<SVGSVGElement> & { accentClassName?: string }) {
  return (
    <svg
      viewBox="0 0 40 34"
      fill="none"
      role="img"
      aria-label="Meridian"
      className={cn("h-8 w-8", className)}
      {...props}
    >
      <path d="M0 30 15 3 20 12 10 30ZM14 30 28 5 40 30H30L27 22 23 30Z" className={accentClassName} />
    </svg>
  );
}

export function MeridianWordmark({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "font-[Georgia,serif] text-[32px] leading-none font-normal tracking-[-0.06em] text-foreground",
        className,
      )}
      {...props}
    >
      Meridian
    </span>
  );
}

type MeridianLogoProps = {
  variant?: "lockup" | "mark";
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
};

export function MeridianLogo({
  variant = "lockup",
  className,
  markClassName,
  wordmarkClassName,
}: MeridianLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-foreground", className)}>
      <MeridianMark className={cn("h-8 w-8", markClassName)} />
      {variant === "lockup" && <MeridianWordmark className={wordmarkClassName} />}
    </span>
  );
}

export function MeridianAppIcon({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex aspect-square h-16 w-16 items-center justify-center rounded-[22%] bg-brand text-brand-foreground shadow-sm",
        className,
      )}
      {...props}
    >
      <MeridianMark className="h-3/5 w-3/5" accentClassName="fill-current" />
    </div>
  );
}
