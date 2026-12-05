import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import * as api from '@/lib/api';

export function useAct() {
  const toast = useToast();
  return async <T,>(label: string, fn: () => Promise<T>, after?: () => void): Promise<T | null> => {
    try { const r = await withSudo(fn); toast.success(label); after?.(); return r; } catch (e) { toast.error(api.errorText(e)); return null; }
  };
}
