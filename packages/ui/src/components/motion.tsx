import { LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';

// The animation engine loads after the first paint, in its own chunk. Components use the light
// m.* elements; strict mode stops anyone importing the full motion.* by mistake.
const loadFeatures = () => import('./motion-features.ts').then((mod) => mod.default);

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      {children}
    </LazyMotion>
  );
}
