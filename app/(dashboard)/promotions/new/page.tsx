import { redirect } from "next/navigation";

// The single-SKU form now lives in the Promotions page builder (Single SKU button).
export default function NewPromotionPage() {
  redirect("/promotions?add=single");
}
