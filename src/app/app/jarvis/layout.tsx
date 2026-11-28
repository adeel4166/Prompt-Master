import React from "react";
import { JarvisSectionTabs } from "@/components/jarvis/jarvis-sections";

export default function JarvisLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <JarvisSectionTabs />
      {children}
    </div>
  );
}
