import { useEffect, useState } from 'react';

/** true, если медиа-запрос совпадает; следит за поворотом/ресайзом. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Телефон: уже брейкпоинта Tailwind `sm` (640 px). */
export const useIsPhone = () => useMedia('(max-width: 639px)');
