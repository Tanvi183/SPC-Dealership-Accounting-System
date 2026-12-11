"use client";

import type { Root } from "react-dom/client";

export type ConfirmTone = "danger" | "warning" | "info";
export interface ConfirmOptions {
  title: string;
  /** Body text; may be JSX (it is rendered with React, so user-typed names are escaped). */
  text?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  tone?: ConfirmTone;
  /**
   * Work to run while the dialog stays open (the confirm button shows a spinner). Return an error
   * message to keep the dialog open and show it; return nothing (or null) when done.
   */
  onConfirm?: () => Promise<string | null | void>;
}

const TONES: Record<ConfirmTone, { icon: "warning" | "question"; color: string }> = {
  danger: { icon: "warning", color: "#dc2626" },
  warning: { icon: "warning", color: "#d97706" },
  info: { icon: "question", color: "#4f46e5" },
};

/**
 * Every "Are you sure?" in the app (SweetAlert2). Resolves true only when the user confirms (and,
 * with `onConfirm`, once that work succeeded). The library loads on first use.
 */
export async function askConfirm(o: ConfirmOptions): Promise<boolean> {
  const [{ default: Swal }, { createRoot }] = await Promise.all([import("sweetalert2"), import("react-dom/client")]);
  const dark = document.documentElement.classList.contains("dark");
  const tone = TONES[o.tone ?? "warning"];
  let root: Root | null = null;

  const res = await Swal.fire({
    title: o.title,
    html: o.text ? '<div data-confirm-body style="font-size:15px;line-height:1.5"></div>' : undefined,
    icon: tone.icon,
    showCancelButton: true,
    confirmButtonText: o.confirmText ?? "Yes, continue",
    cancelButtonText: o.cancelText ?? "Cancel",
    reverseButtons: true,
    // A risky action starts on Cancel, so Enter never confirms it by accident.
    focusCancel: (o.tone ?? "warning") !== "info",
    confirmButtonColor: tone.color,
    cancelButtonColor: dark ? "#334155" : "#64748b",
    background: dark ? "#0f172a" : "#ffffff",
    color: dark ? "#e2e8f0" : "#0f172a",
    showLoaderOnConfirm: Boolean(o.onConfirm),
    allowOutsideClick: () => !Swal.isLoading(),
    allowEscapeKey: () => !Swal.isLoading(),
    didOpen: (popup) => {
      const el = popup.querySelector("[data-confirm-body]");
      if (el && o.text) {
        root = createRoot(el);
        root.render(<>{o.text}</>);
      }
    },
    didDestroy: () => {
      const r = root;
      root = null;
      // Unmount after SweetAlert has finished with the node.
      if (r) setTimeout(() => r.unmount(), 0);
    },
    preConfirm: o.onConfirm
      ? async () => {
          try {
            const error = await o.onConfirm!();
            if (error) {
              Swal.showValidationMessage(error);
              return false;
            }
            return true;
          } catch {
            Swal.showValidationMessage("Something went wrong. Please try again.");
            return false;
          }
        }
      : undefined,
  });
  return res.isConfirmed;
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;

/** Kept so existing layouts keep working; SweetAlert needs no provider. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** `const confirm = useConfirm(); if (!(await confirm({...}))) return;` */
export function useConfirm(): Ask {
  return askConfirm;
}
