import { requireRole, ForbiddenError } from '@/lib/auth/account';
export async function assistantAccount() {
  const ctx = await requireRole('agent');
  if (ctx.role === 'agent') {
    const { data, error } = await ctx.supabase
      .from('accounts')
      .select('agents_can_view_inbox_messages')
      .eq('id', ctx.accountId)
      .single();
    if (error) throw error;
    if (data.agents_can_view_inbox_messages === false)
      throw new ForbiddenError(
        'Seu perfil não tem acesso às conversas usadas pelo assistente. Solicite acesso ao administrador.'
      );
  }
  return ctx;
}
