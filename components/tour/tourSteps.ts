import type { TourStep } from "./HubTour";

// Quick tours for reps and admins. Each `target` matches a data-tour="…" attribute.
// Edit the wording here — nothing else needs to change.

export type TourKey = "basics" | "brand" | "retailer" | "client";

export const TOUR_SECTIONS: { key: TourKey; title: string; blurb: string; minutes: string }[] = [
  { key: "basics", title: "Getting around", blurb: "The top menu, your Inbox, the Board and where everything lives.", minutes: "1 min" },
  { key: "brand", title: "Brand overview", blurb: "A brand's card, summary tiles, tabs and activity boxes.", minutes: "1 min" },
  { key: "retailer", title: "Retailer cards", blurb: "Every part of a retailer card: status, notes, worked stamp, messages, tasks and reviews.", minutes: "2 min" },
];

export function repAdminTourSteps(isAdmin: boolean): TourStep[] {
  return [
    {
      title: "Welcome to The Hub 👋",
      body: "A one-minute look at where things are. Use Next / Back (or your arrow keys), and Skip any time.",
    },
    {
      target: "nav-inbox",
      title: "Inbox — start your day here",
      body: "Your to-do list: unread client messages, tasks, upcoming reviews, submissions and accounts that need attention. The number is your unread client messages.",
    },
    {
      target: "inbox-pulse",
      title: "It's already filtered to you",
      body: isAdmin
        ? "Everything on the Inbox is automatically narrowed to your accounts — the retailers you own and the tasks assigned to you — so you only see what's yours. Use Choose view above to switch to a rep's inbox."
        : "Everything on the Inbox is automatically narrowed to your accounts — the retailers you own and the tasks assigned to you — so you only see what's yours. No need to set a filter.",
    },
    {
      target: "inbox-pulse",
      title: "Your Performance Pulse",
      body: "Your name is at the top, so you always know whose inbox you're looking at. Below it, a quick read on your book: follow-ups due, stalled accounts, review activity, open tasks and this month's submissions.",
    },
    {
      target: "inbox-tabs",
      title: "Inbox tabs",
      body: "Switch between Client Messages, Tasks, Review Activity, Submissions, Aging Accounts and your own Brand Board.",
    },
    {
      target: "inbox-messages-tools",
      title: "Clearing client messages",
      body: "Unread shows only what still needs you. Click the tick-box icon to select messages (or Select all) and mark them read. The funnel filters by brand, retailer or words.",
    },
    {
      target: "nav-brands",
      title: "Brands",
      body: "Every brand you work. Open one, then its Retailers tab to see each retailer card: account status, category review dates, notes and messages with the client.",
    },
    {
      target: "nav-board",
      title: "Board",
      body: "Every brand at a glance. The time next to a brand (e.g. “1w ago”) is the last time ANY rep worked on that brand, at any retailer. To see the time for one retailer, click the brand, then the retailer. Green is recent, red needs attention. The Cost of Business button next to the title lets you write a retailer's notes once for every brand.",
    },
    {
      target: "nav-promotions",
      title: "Promotions",
      body: "Plan and edit promotions by retailer, month and SKU. You can export them too.",
    },
    {
      target: "nav-products",
      title: "Products",
      body: "Product details, the APL (who's authorized for what) and DC Assortment. Brands use the Request an Update button at the top of a brand's Products tab to tell us their Price Spec Sheet changed, and it emails us right away.",
    },
    {
      target: "nav-reviews",
      title: "Reviews Universe",
      body: "Every retailer's category review calendar in one place, so you can plan submissions ahead. Use the filter boxes above the table (Retailer, Review Name, Department, Category, Review and Reset Date) with any date view; it opens on the 90-Day View. Export downloads exactly what the table shows.",
    },
    ...(isAdmin
      ? [
          {
            target: "nav-salesops",
            title: "Sales Ops (admins)",
            body: "Onboarding progress for new brands, tasks and updates across the team.",
          },
          {
            target: "inbox-choose-view",
            title: "See a rep's view (admins)",
            body: "On the Inbox, pick a rep in Choose view to see their inbox — or use “Open as …” to see the whole Hub exactly as they do.",
          },
        ]
      : []),
    {
      target: "nav-tour",
      title: "That's it!",
      body: "Open Quick tour up here any time to replay this or take the Brand overview and Retailer cards tours.",
    },
  ];
}

export function brandTourSteps(brandId: string | null = null): TourStep[] {
  const at = (sub = "") => (brandId ? `/brands/${brandId}${sub}` : undefined);
  return [
    {
      path: at(),
      title: "Brand overview",
      body: "This is a brand's home page. Everything about the brand starts here.",
    },
    {
      path: at(),
      target: "brand-card",
      title: "The brand card",
      body: "The brand name, its Google Drive folder and its reach (active SKUs, how many retailers, KeHE and UNFI DCs). Below that: its categories, the Cultivate lead and tier.",
    },
    {
      path: at(),
      target: "brand-request-access",
      title: "Need access for someone?",
      body: "Click Request Access, add each person's name and email, and send. Zyrah and Siobhan approve it from Sales Ops, and the logins are created automatically. You'll get an email when it's done.",
    },
    {
      path: at(),
      target: "brand-summary",
      title: "Brand Summary",
      body: "Quick counts you can click: Upcoming Reviews, Awaiting Submission, In Process, Submitted Accounts and Recent Updates. Each one opens the matching list. Monthly Reports opens the sales folder when there is one.",
    },
    {
      path: at(),
      target: "brand-tabs",
      title: "Brand tabs",
      body: "Activity (this page), Retailers (every retailer card for this brand), Products, Category Review (this brand's review calendar) and Promotions.",
    },
    {
      path: at(),
      target: "brand-activity",
      title: "Activity boxes",
      body: "What's Happening Now, Upcoming Reviews, Submitted Accounts, Authorized Accounts and Upcoming Promotions. The number is how many; click a box to open the full list in a side panel.",
    },
    {
      path: at("/category-review"),
      target: "catrev-export",
      title: "⭐ Export Category Reviews",
      body: "On the Category Review tab, Export downloads this brand's Active reviews (dismissed ones are left out) as a branded Excel file with the Cultivate logo. It follows the search and date filter you have set, so pick Next 90 Days for a quick planning sheet to share with the brand.",
    },
    {
      path: at(),
      target: "brand-tabs",
      title: "Next: retailer cards",
      body: "Most day-to-day work happens on the Retailers tab. Take the Retailer cards tour from Quick tour to see how a card works.",
    },
  ];
}

export function retailerTourSteps(): TourStep[] {
  return [
    {
      title: "Retailer cards",
      body: "Each retailer this brand sells to (or is working on) has a card. Here's what every part does.",
    },
    {
      target: "rc-choose",
      title: "Your retailers first",
      body: "The retailers you own for this brand. Pick one here and its card shows on the right. Every other retailer is listed further down, with filters.",
    },
    {
      target: "rc-card",
      title: "A retailer card",
      body: "Left side: the account — status, worked stamp and notes. Right side: everything that's happened — messages, tasks, reviews and submissions. The coloured left edge matches the account status.",
    },
    {
      target: "rc-header",
      title: "Name, distributor and owner",
      body: "The retailer's name with its distributor (⚓ e.g. UNFI-ROCKLIN) and the rep who owns it. On the right: how many SKUs are authorized (click to see them) and any email replies waiting for review.",
    },
    {
      target: "rc-worked",
      title: "Last worked — for this retailer",
      body: "This is the stamp for this one retailer (the Board shows the latest across the whole brand). Click Mark Worked Today after you work the account; the colour goes from green (recent) to red (needs attention).",
    },
    {
      target: "rc-status",
      title: "Account Status",
      body: "One box per category: pick where the account stands (e.g. Awaiting Submission, In Process, Under Review, Active), add a submitted date and notes, then click that box's Save.",
    },
    {
      target: "rc-cob",
      title: "Cost of Business",
      body: "Beside Account Status, the same for every brand at this retailer. General COB is the retailer's main notes. Specialized COB is for a category whose cost of business is different: open the panel and click + next to Retailer Category Specific to pick the category (Retailer Review Name, Department, Universal Category) — only when you need it. Specialized COB only shows on the cards of brands that carry that category, and is hidden when there are none. Save once for both; clients can read but not edit. You can also write them from the Cost of Business button on the All Brands Board.",
    },
    {
      target: "rc-save",
      title: "Save all changes",
      body: "Turns mint and shows a number when something on this card isn't saved yet — click it to save every box at once. Grey “✓ All changes saved” means you're done.",
    },
    {
      target: "rc-actions",
      title: "Add things",
      body: "Message, Task, Category Timing and Submission. The “All Activity” label is a filter: click it to show only messages, tasks, timing or submissions.",
    },
    {
      target: "rc-actions",
      title: "Client-visible vs Internal",
      body: "Messages have two tabs. Client-visible: the brand can read and reply. Internal: only the Cultivate team sees it. Check the tab before you send. Drag a file onto the box or paste a screenshot (⌘V) to attach it.",
    },
    {
      target: "rc-actions",
      title: "Category Timing",
      body: "Review and reset dates for each category. Dates come from the shared calendar; change them for this brand only, add a brand-only review, or Dismiss one (restore it any time from Dismissed).",
    },
    {
      target: "rc-right",
      title: "All Activity",
      body: "Everything on this account in date order: messages, tasks, upcoming reviews and submissions — so you can see the whole story before you reach out.",
    },
    {
      title: "That's the retailer card!",
      body: "Open Quick tour in the top menu any time to replay this or the other tours.",
    },
  ];
}

// Clients (brand users): their brand page, a real retailer card, then Products and Promotions exports.
export function clientTourSteps(brandId: string | null): TourStep[] {
  const at = (sub = "") => (brandId ? `/brands/${brandId}${sub}` : undefined);
  return [
    {
      path: at(),
      title: "Welcome to The Hub 👋",
      body: "This is where you follow how your brand is doing at every retailer, kept up to date by your Cultivate team. Here's a quick look around.",
    },
    {
      path: at(),
      target: "brand-card",
      title: "Your brand",
      body: "Your brand name, your shared Google Drive folder and your reach: active SKUs, how many retailers carry you, and KeHE / UNFI DCs. If you have more than one brand, switch between them here.",
    },
    {
      path: at(),
      target: "brand-request-access",
      title: "Need access for someone?",
      body: "Want a teammate to see The HUB too? Click Request Access, add their name and email, and hit Send Request. Your Cultivate team will approve it, and you'll get an email as soon as they have access.",
    },
    {
      path: at(),
      target: "brand-summary",
      title: "Brand Summary",
      body: "Your numbers at a glance: Upcoming Reviews, Awaiting Submission, In Process, Submitted Accounts and Recent Updates. Click any tile to see the list behind it. Monthly Reports opens your sales folder.",
    },
    {
      path: at(),
      target: "brand-activity",
      title: "What's happening",
      body: "What's Happening Now shows the latest at each retailer. You'll also find Upcoming Reviews, Submitted and Authorized Accounts, and Upcoming Promotions. Click a box to see everything in it.",
    },
    {
      path: at(),
      target: "brand-tabs",
      title: "Your brand's tabs",
      body: "Activity (this page), Retailers, Products, Category Review and Promotions. Let's open Retailers.",
    },
    {
      path: at("/retailers"),
      target: "rc-card",
      title: "A retailer card",
      body: "Every retailer has a card like this. The name and distributor are at the top, and the coloured left edge shows how the account is doing overall.",
    },
    {
      path: at("/retailers"),
      target: "rc-status",
      title: "Where each category stands",
      body: "One line per category: for example Awaiting Submission, In Process, Under Review or Active, with the date it was submitted. Your Cultivate team keeps this up to date.",
    },
    {
      path: at("/retailers"),
      target: "rc-right",
      title: "Message your Cultivate team",
      body: "Each card has its own message thread about that retailer. Type here to ask a question or share an update. Attach files with 📎, drag a file onto the box, or paste a screenshot (⌘V). Your team replies right on the card.",
    },
    {
      path: at("/products"),
      target: "products-request-update",
      title: "⭐ Keep your products up to date",
      body: "Important: whenever your Price Spec Sheet changes (new costs, SRPs, items or pack sizes), click Request an Update. A message is already written for you, so just hit Send and your Cultivate team is emailed right away. We'll make the changes in The HUB so everything stays accurate and in sync.",
    },
    {
      path: at("/products"),
      target: "products-export",
      title: "Export your products",
      body: "This button downloads one Excel file with your active SKUs, the APL (which retailers are authorized for which items) and DC Assortment (which KeHE / UNFI warehouses carry each item). Handy for sales meetings, distributor paperwork or checking listings.",
    },
    {
      path: at("/promotions"),
      target: "promos-export",
      title: "Export your promotions",
      body: "Download your promotion calendar to Excel (laid out like the shared Promo Matrix) or CSV — for planning, budgeting and sharing with your team or broker.",
    },
    {
      path: at("/category-review"),
      target: "catrev-export",
      title: "⭐ Export your Category Reviews",
      body: "Your Category Review tab lists every upcoming review at your retailers. Click Export to download them as an Excel file. It follows your search and date filter, so choose Next 90 Days for a ready-to-share planning sheet.",
    },
    {
      target: "nav-reviews",
      title: "Category Review",
      body: "Upcoming category reviews at your retailers, so you can plan samples, pricing and new items ahead of time.",
    },
    {
      target: "nav-tour",
      title: "That's it!",
      body: "Replay this tour any time from Quick tour up here.",
    },
  ];
}
