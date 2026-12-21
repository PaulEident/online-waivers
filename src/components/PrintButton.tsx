"use client";

export default function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button onClick={() => window.print()} className="no-print px-4 py-2 bg-brand text-white rounded-lg text-sm font-medium hover:bg-brand-hover">
      {label}
    </button>
  );
}
