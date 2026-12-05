import type { Lang } from './format';
import { useQuery } from '@tanstack/react-query';
import { fetchMeta } from '../../lib/api/meta';

type Labelled = {
  code?: string;
  id?: string;
  name?: string;
  label?: Record<string, string>;
};

export interface MetaLists {
  cantons: { code: string; name: string }[];
  conditions: { code: string; label: Record<string, string> }[];
  vaccines: { id: string; label: Record<string, string> }[];
  cantonName: (code: string) => string;
  conditionLabel: (code: string, lang: Lang) => string;
  vaccineLabel: (id: string, lang: Lang) => string;
}

/** Lists from GET /api/meta (cantons, conditions, vaccines with their labels), loaded once. */
export function useMeta(): MetaLists | undefined {
  const q = useQuery({
    queryKey: ['meta'],
    queryFn: ({ signal }) => fetchMeta(signal),
    staleTime: Infinity,
    retry: 1,
  });
  if (!q.data) return undefined;
  const cantons = ((q.data.cantons ?? []) as Labelled[]).map((c) => ({
    code: c.code ?? '',
    name: c.name ?? c.code ?? '',
  }));
  const conditions = ((q.data.conditions ?? []) as Labelled[]).map((c) => ({
    code: c.code ?? '',
    label: c.label ?? {},
  }));
  const vaccines = ((q.data.vaccines ?? []) as Labelled[]).map((v) => ({
    id: v.id ?? '',
    label: v.label ?? {},
  }));
  const byCanton = new Map(cantons.map((c) => [c.code, c.name]));
  const byCond = new Map(conditions.map((c) => [c.code, c.label]));
  const byVx = new Map(vaccines.map((v) => [v.id, v.label]));
  return {
    cantons,
    conditions,
    vaccines,
    cantonName: (code) => byCanton.get(code) ?? code,
    conditionLabel: (code, lang) => byCond.get(code)?.[lang] ?? code,
    vaccineLabel: (id, lang) => byVx.get(id)?.[lang] ?? id,
  };
}
