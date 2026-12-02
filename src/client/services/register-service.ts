/** Host surface needed to publish a service; a real Cordis context matches. */
export interface ServiceHost {
  provide(name: string, value: unknown): unknown;
  effect(setup: () => () => void): unknown;
  get?(name: string, strict?: boolean): unknown;
}

/** A service instance the hosting Fiber owns. */
export interface DisposableService {
  dispose(): void;
}

/**
 * Publish `service.api` under `name` on the current Fiber.
 *
 * Cordis owns the service name and waits for dependent fibers to unload.
 * The effect invalidates stale API references when this fiber unloads.
 */
export function registerService(
  host: ServiceHost,
  name: string,
  service: DisposableService & { readonly api: unknown },
): void {
  const existing = host.get?.(name, false);
  if (existing !== undefined) {
    if (existing !== service.api) service.dispose();
    throw new Error(`Service "${name}" is already provided in this scope; refusing to register twice.`);
  }
  try {
    host.provide(name, service.api);
    host.effect(() => () => service.dispose());
  } catch (error) {
    service.dispose();
    throw error;
  }
}
