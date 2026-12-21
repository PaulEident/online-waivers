"use client";

import { useState, type ReactNode } from "react";

const tabs = [
  { key: "overview", label: "Overview" },
  { key: "edit", label: "Edit Event" },
  { key: "shifts", label: "Volunteer Shifts" },
  { key: "waiver", label: "Waiver Template" },
  { key: "managers", label: "Managers" },
  { key: "settings", label: "Settings" },
] as const;

type TabKey = (typeof tabs)[number]["key"];

function isTab(v: string | undefined): v is TabKey {
  return !!v && tabs.some((t) => t.key === v);
}

/** Tabs for the event admin page. The active tab lives in ?tab= so it survives refresh and can be linked. */
export default function EventAdminTabs({
  children,
  initialTab,
}: {
  children: Record<TabKey, ReactNode>;
  initialTab?: string;
}) {
  const [active, setActiveState] = useState<TabKey>(isTab(initialTab) ? initialTab : "overview");
  const setActive = (key: TabKey) => {
    setActiveState(key);
    const url = new URL(window.location.href);
    if (key === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", key);
    window.history.replaceState(null, "", url);
  };

  return (
    <div>
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-gray-200 mb-6">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            role="tab"
            aria-selected={active === tab.key}
            onClick={() => setActive(tab.key)}
            className={`px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
              active === tab.key
                ? "border-brand text-brand"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div>{children[active]}</div>
    </div>
  );
}
