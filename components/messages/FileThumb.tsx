"use client";

import { useEffect, useState } from "react";

// Small preview of a file waiting to be sent: a thumbnail for images, nothing otherwise.
export default function FileThumb({ file, size = 36 }: { file: File | null | undefined; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) return;
    const u = URL.createObjectURL(file);
    // Deferred so the effect doesn't set state synchronously.
    const t = setTimeout(() => setUrl(u), 0);
    return () => { clearTimeout(t); URL.revokeObjectURL(u); setUrl(null); };
  }, [file]);
  if (!url) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={file?.name ?? "Pasted image"} className="shrink-0 rounded object-cover"
      style={{ width: size, height: size, border: "1px solid var(--border)" }} />
  );
}
