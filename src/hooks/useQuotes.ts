import { useQuery } from '@tanstack/react-query';
import { fetchQuotes, isUsMarketDataActive, type Quote } from '@/lib/quote';
import { apiLimitConfigFromEnv, calculateRefreshInterval } from '@/lib/apiRateLimit';
import { normalizeSymbols } from '@/lib/symbols';
import { LOCAL_MODE } from '@/lib/localMode';
import { getLocalData } from '@/lib/localData';

const API_LIMIT_CONFIG = apiLimitConfigFromEnv(import.meta.env);

export function useQuotes(symbols: string[]) {
  const uniqSorted = normalizeSymbols(symbols);
  return useQuery<Quote[]>({
    queryKey: ['quotes', uniqSorted.join(',')],
    queryFn: () =>
      LOCAL_MODE
        ? getLocalData().localQuotes.filter((q) => uniqSorted.includes(q.ticker))
        : fetchQuotes(uniqSorted),
    enabled: uniqSorted.length > 0,
    refetchInterval: () => {
      if (!isUsMarketDataActive()) return false;
      if (typeof document !== 'undefined' && document.hidden) {
        return calculateRefreshInterval(uniqSorted.length, API_LIMIT_CONFIG) * API_LIMIT_CONFIG.hiddenRefreshMultiplier;
      }
      return calculateRefreshInterval(uniqSorted.length, API_LIMIT_CONFIG);
    },
    refetchOnWindowFocus: true,
    retry: 1,
    retryDelay: 3_000,
    staleTime: 30_000,
  });
}
