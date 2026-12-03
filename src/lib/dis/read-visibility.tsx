'use client';
import { createContext, useContext, type ReactNode } from 'react';
const Visibility = createContext(true);
export const useDisReadVisible = () => useContext(Visibility);
export function DisReadVisibility({ active, children }: { active: boolean; children?: ReactNode }) {
  const parent = useContext(Visibility);
  return <Visibility.Provider value={parent && active}>{children}</Visibility.Provider>;
}
