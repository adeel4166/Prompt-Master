"use client";

import React, { useEffect, useState } from "react";
import { Skeleton } from "./primitives";

// Defers Recharts ResponsiveContainer mounting until after hydration so SSR never logs width(-1)/height(-1) warnings.
export function ChartFrame({
  className = "h-64 w-full",
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <Skeleton className={className} />;
  }

  return <div className={className}>{children}</div>;
}
