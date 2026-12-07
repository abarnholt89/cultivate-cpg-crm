"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// Attachments on brand/retailer messages (brand_retailer_attachments), shown as clickable
// file links (no previews, so nothing extra loads). Files live in a private bucket; a
// short-lived signed URL is made only when someone clicks.

export type MessageAttachment = {
  id: string;
  message_id: string;
  bucket_name: string | null;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
};

const DEFAULT_BUCKET = "brand-message-attachments";
const isImage = (m: string | null) => !!m && m.toLowerCase().startsWith("image/");

function formatSize(n: number | null) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Loads attachment info (names only, no file downloads) for the given message ids. */
export function useMessageAttachments(messageIds: string[]) {
  const key = useMemo(() => [...new Set(messageIds)].sort().join(","), [messageIds]);
  const [byMessage, setByMessage] = useState<Record<string, MessageAttachment[]>>({});

  useEffect(() => {
    const ids = key ? key.split(",") : [];
    if (ids.length === 0) return;
    let cancelled = false;
    (async () => {
      const rows: MessageAttachment[] = [];
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await supabase
          .from("brand_retailer_attachments")
          .select("id,message_id,bucket_name,storage_path,file_name,mime_type,file_size")
          .in("message_id", ids.slice(i, i + 150));
        rows.push(...((data ?? []) as MessageAttachment[]));
      }
      const map: Record<string, MessageAttachment[]> = {};
      rows.forEach((a) => { (map[a.message_id] ??= []).push(a); });
      if (cancelled) return;
      setByMessage((prev) => ({ ...prev, ...map }));
    })();
    return () => { cancelled = true; };
  }, [key]);

  return { byMessage };
}

async function openFile(a: MessageAttachment) {
  const { data } = await supabase.storage.from(a.bucket_name || DEFAULT_BUCKET).createSignedUrl(a.storage_path, 60);
  if (data?.signedUrl) window.open(data.signedUrl, "_blank");
}

/** Clickable file links for one message (🖼 for images, 📎 otherwise). `dark` = on a dark bubble. */
export function AttachmentList({ items, dark = false }: { items: MessageAttachment[] | undefined; dark?: boolean }) {
  if (!items?.length) return null;
  return (
    <div className="mt-1.5 space-y-1">
      {items.map((a) => (
        <div key={a.id} className="flex items-center gap-2">
          <button type="button" onClick={() => openFile(a)} title="Open in a new tab" className="min-w-0 truncate text-left text-xs underline"
            style={{ color: dark ? "#78f5cd" : "#123b52" }}>
            {isImage(a.mime_type) ? "🖼" : "📎"} {a.file_name}{a.file_size ? ` (${formatSize(a.file_size)})` : ""}
          </button>
        </div>
      ))}
    </div>
  );
}

/** "[Attachment]" is a placeholder body for file-only messages; hide it when the file shows. */
export const hideAttachmentPlaceholder = (body: string, items: MessageAttachment[] | undefined) =>
  body === "[Attachment]" && !!items?.length;
