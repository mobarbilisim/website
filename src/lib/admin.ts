/**
 * Yönetici hesabının e-postası. supabase-rls-policies.sql içindeki
 * app.admin_email ile aynı olmalıdır.
 */
const ADMIN_EMAIL = (
  process.env.NEXT_PUBLIC_ADMIN_EMAIL || "mobarbilisim@gmail.com"
).trim().toLowerCase();

/** Giriş yapmış olmak yetmez: yalnızca yönetici hesabı için true döner. */
export function isAdmin(user: { email?: string | null } | null | undefined): boolean {
  return user?.email?.trim().toLowerCase() === ADMIN_EMAIL;
}
