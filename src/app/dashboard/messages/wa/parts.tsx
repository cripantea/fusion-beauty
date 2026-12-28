"use client";

import { Menu } from "@base-ui/react/menu";
import { AlertCircle, Clock3, UserRound } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "@/lib/utils";

import { avatarColor, initials } from "./format";

/** Spunte di WhatsApp: una (inviato), due grigie (consegnato), due azzurre (letto). */
export function Ticks({ status, className }: { status: "RECEIVED" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "PENDING"; className?: string }) {
  if (status === "PENDING") return <Clock3 className={cn("size-3.5 text-[var(--wa-muted)]", className)} aria-label="In invio" />;
  if (status === "FAILED") return <AlertCircle className={cn("size-3.5 text-red-500", className)} aria-label="Non inviato" />;
  if (status === "RECEIVED") return null;
  const double = status !== "SENT";
  return (
    <svg
      viewBox="0 0 16 11"
      width="16"
      height="11"
      fill="currentColor"
      aria-label={status === "READ" ? "Letto" : status === "DELIVERED" ? "Consegnato" : "Inviato"}
      className={cn("shrink-0", status === "READ" ? "text-[var(--wa-tick-read)]" : "text-[var(--wa-muted)]", className)}
    >
      {double ? (
        <path d="M11.071.653a.75.75 0 0 1 .025 1.06l-6.5 7a.75.75 0 0 1-1.08.013L.97 6.09a.75.75 0 1 1 1.06-1.062l2.051 2.05 5.93-6.4a.75.75 0 0 1 1.06-.025zm3 0a.75.75 0 0 1 .025 1.06l-6.5 7a.75.75 0 0 1-1.085.003l-.725-.73a.75.75 0 1 1 1.062-1.06l.193.195 5.97-6.443a.75.75 0 0 1 1.06-.025z" />
      ) : (
        <path d="M11.071.653a.75.75 0 0 1 .025 1.06l-6.5 7a.75.75 0 0 1-1.08.013L.97 6.09a.75.75 0 1 1 1.06-1.062l2.051 2.05 5.93-6.4a.75.75 0 0 1 1.06-.025z" transform="translate(2 0)" />
      )}
    </svg>
  );
}

/** Codina della prima bolla di un gruppo, come su WhatsApp. */
export function BubbleTail({ side, color }: { side: "in" | "out"; color: string }) {
  return side === "out" ? (
    <svg viewBox="0 0 8 13" width="8" height="13" className="absolute top-0 -right-2" aria-hidden>
      <path fill={color} d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z" />
      <path fill="rgba(11,20,26,0.06)" d="M5.188 0H0v1h5.188c1.77 0 2.338 1.156 1.279 2.568L0 12.193v.807l6.467-9.432C7.526 2.156 6.958 0 5.188 0z" opacity=".5" />
    </svg>
  ) : (
    <svg viewBox="0 0 8 13" width="8" height="13" className="absolute top-0 -left-2" aria-hidden>
      <path fill={color} d="M2.812 1H8v11.193L1.533 3.568C.474 2.156 1.042 1 2.812 1z" />
    </svg>
  );
}

export function ChatAvatar({ name, seed, size = 49, className }: { name: string; seed: string; size?: number; className?: string }) {
  const text = initials(name);
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center rounded-full font-medium text-white select-none", className)}
      style={{ width: size, height: size, background: text ? avatarColor(seed) : "#dfe5e7", fontSize: Math.round(size * 0.36) }}
      aria-hidden
    >
      {text || <UserRound className="text-white" style={{ width: size * 0.62, height: size * 0.62 }} strokeWidth={1.25} fill="#fff" />}
    </span>
  );
}

export function IconButton({
  label,
  children,
  className,
  active,
  ...rest
}: Omit<ComponentProps<"button">, "aria-label"> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-black/5 disabled:opacity-40 data-[popup-open]:bg-black/10",
        active && "bg-black/10",
        className
      )}
    >
      {children}
    </button>
  );
}

export type MenuEntry = { label: string; onClick: () => void; danger?: boolean; hidden?: boolean };

/** Menu a tendina bianco come quelli di WhatsApp Web. */
export function WaMenu({
  trigger,
  items,
  align = "end",
}: {
  /** Elemento che apre il menu (es. un pulsante): riceve da solo i gestori del menu. */
  trigger: ReactElement;
  items: MenuEntry[];
  align?: "start" | "end";
}) {
  return (
    <Menu.Root>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner align={align} sideOffset={4} className="z-[60]">
          <Menu.Popup className="wa min-w-52 origin-(--transform-origin) rounded-md bg-white py-2 text-[14.5px] shadow-[0_2px_5px_0_rgba(11,20,26,.26),0_2px_10px_0_rgba(11,20,26,.16)] outline-none data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 transition-[opacity,transform] duration-100">
            {items
              .filter((item) => !item.hidden)
              .map((item) => (
                <Menu.Item
                  key={item.label}
                  onClick={item.onClick}
                  className={cn(
                    "flex cursor-pointer items-center px-6 py-2.5 outline-none data-[highlighted]:bg-[var(--wa-hover)]",
                    item.danger ? "text-red-600" : "text-[var(--wa-text)]"
                  )}
                >
                  {item.label}
                </Menu.Item>
              ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
