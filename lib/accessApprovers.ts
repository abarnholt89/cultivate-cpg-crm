// Who approves Request Access submissions: they get the emails, see the Sales Ops
// "Access Requests" section and can approve or decline. Keep in sync with the RLS policy in
// supabase/migrations/20261216_brand_access_requests.sql.
export const ACCESS_APPROVERS = ["zyrah@cultivatecpg.com", "siobhan@cultivatecpg.com"];

export function isAccessApprover(email: string | null | undefined): boolean {
  return !!email && ACCESS_APPROVERS.includes(email.trim().toLowerCase());
}
