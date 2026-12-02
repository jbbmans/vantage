import { useQuery } from '@tanstack/react-query';
import { withSudo } from '@/components/SudoDialog';

/** Platform data, behind a recent password confirmation like everything in the Vantage Administrator console. */
export function useAdmin<T = any>(key: string, fn: () => Promise<T>) { return useQuery<T>({ queryKey: ['admin', key], queryFn: () => withSudo(fn), retry: false }); }
