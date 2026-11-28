"use client";

import React, { useEffect } from "react";
import { useWorkspaceStore } from "@/lib/store";
import { ToastHost } from "@/components/ui/toast-host";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useWorkspaceStore((s) => s.theme);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme]);

  return (
    <>
      {children}
      <ToastHost />
    </>
  );
}
