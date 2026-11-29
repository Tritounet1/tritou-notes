import { createElement, useEffect, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

/**
 * A lazily loaded component that can be preloaded, rendered without Suspense: until its chunk
 * is in, it shows `fallback` and re-renders as soon as it arrives. React 19 holds a Suspense
 * boundary's content for at least 300 ms after its fallback appeared, which every page load
 * paid with React.lazy.
 */
export const preloadable = <M, P extends object>(load: () => Promise<M>, pick: (module: M) => ComponentType<P>, fallback: ReactNode = null) => {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const listeners = new Set<() => void>();
  const preload = () => {
    pending ??= load().then(
      (module) => {
        loaded = pick(module);
        listeners.forEach((listener) => listener());
        return loaded;
      },
      (error) => {
        // A failed download (new deployment, network) can be tried again.
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const Component = (props: P) => {
    const component = useSyncExternalStore(subscribe, () => loaded);
    useEffect(() => {
      if (!loaded) preload().catch((error) => console.error("Chargement du module impossible", error));
    }, []);
    return component ? createElement(component, props) : fallback;
  };
  return Object.assign(Component, { preload });
};
