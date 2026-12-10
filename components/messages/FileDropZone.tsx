"use client";

import { useRef, useState } from "react";

// Wraps a message box so a file dragged onto it gets attached.
// While dragging over, it shows a mint outline and "Drop file to attach".
export default function FileDropZone({
  onFile,
  children,
  className,
  style,
}: {
  onFile: (file: File) => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [over, setOver] = useState(false);
  const depth = useRef(0); // dragenter/leave fire for child elements too
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

  return (
    <div
      className={`relative ${className ?? ""}`}
      style={style}
      onDragEnter={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current += 1; setOver(true); }}
      onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setOver(false); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onFile(file);
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] text-xs font-semibold"
          style={{ background: "rgba(120,245,205,0.25)", border: "2px dashed #123b52", color: "#123b52" }}>
          Drop file to attach
        </div>
      )}
    </div>
  );
}
