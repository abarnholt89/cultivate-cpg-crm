import type React from "react";

// Paste a screenshot or copied image straight into a message box.
// Returns the pasted image as a File (named "pasted-image-<date>-<time>.png"), or null
// if the clipboard has no image. Plain-text pastes are left alone.
export function imageFromPaste(e: React.ClipboardEvent): File | null {
  const items = Array.from(e.clipboardData?.items ?? []);
  const item = items.find((i) => i.kind === "file" && i.type.startsWith("image/"));
  const blob = item?.getAsFile();
  if (!blob) return null;
  // Don't also paste text when it's just an image (screenshots have no text).
  if (!e.clipboardData.getData("text/plain")) e.preventDefault();
  const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/\+.*$/, "");
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return new File([blob], `pasted-image-${stamp}.${ext}`, { type: blob.type });
}

// Storage path for a message attachment: "<brand>/<retailer>/<time>-<random>.<ext>".
export function messageAttachmentPath(brandId: string, retailerId: string, fileName: string): string {
  const ext = fileName.split(".").pop() || "file";
  return `${brandId}/${retailerId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
}
